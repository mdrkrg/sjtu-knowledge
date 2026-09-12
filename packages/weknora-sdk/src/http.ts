import ky, { type AfterResponseHook, type KyInstance, type Options } from "ky";
import type { TokenProvider } from "./auth.js";

/** Exactly one supported WeKnora credential, or no credential for public endpoints. */
export type WeKnoraAuth =
  | { apiKey: string; token?: never; tokenProvider?: never }
  | { apiKey?: never; token: string; tokenProvider?: never }
  | { apiKey?: never; token?: never; tokenProvider: TokenProvider }
  | { apiKey?: undefined; token?: undefined; tokenProvider?: undefined };

interface WeKnoraClientBaseConfig {
  baseUrl: string;
  /** Optional Organization-backed Shared Space selection; independent from authenticated Workspace. */
  sharedSpaceId?: string;
  /** Immutable Workspace request context for business API calls. */
  workspaceId?: number;
  apiPrefix?: string;
  headers?: HeadersInit;
  fetch?: typeof globalThis.fetch;
  timeout?: number | false;
  retry?: Options["retry"];
  /** @internal After-response hooks; used by WeKnoraSession for 401 single-flight refresh. */
  afterResponse?: AfterResponseHook[];
}

/** SDK transport, authentication, and optional Shared Space selection settings. */
export type WeKnoraClientConfig = WeKnoraClientBaseConfig & WeKnoraAuth;

/** Per-request cancellation, header, and timeout overrides. */
export interface RequestOptions {
  signal?: AbortSignal;
  headers?: HeadersInit;
  timeout?: number | false;
}

interface ApiErrorPayload {
  code?: string | number;
  message?: string;
  details?: unknown;
}

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string | ApiErrorPayload;
  code?: string | number;
}

function isEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (Object.hasOwn(value, "data") || Object.hasOwn(value, "success"))
  );
}

function isApiErrorPayload(value: unknown): value is ApiErrorPayload {
  return typeof value === "object" && value !== null;
}

/** Error returned for a failed HTTP response or a WeKnora `success: false` envelope. */
export class WeKnoraApiError extends Error {
  readonly status: number;
  readonly code?: string | number;
  readonly details?: unknown;

  constructor(message: string, status: number, code?: string | number, details?: unknown) {
    super(message);
    this.name = "WeKnoraApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Non-empty string value of a candidate message field, if any. */
function stringField(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function createApiError(
  envelope: ApiEnvelope<unknown>,
  response: Response,
  body: unknown,
): WeKnoraApiError {
  const structuredError = isApiErrorPayload(envelope.error) ? envelope.error : undefined;
  // Some fork routes sit outside the ErrorHandler envelope and answer bare
  // `{error}` / `{message}` bodies (e.g. system/admin/users/create failures),
  // so fall back to the raw body before the status text.
  const bare =
    typeof body === "object" && body !== null ? (body as Record<string, unknown>) : undefined;
  const message =
    structuredError?.message ??
    stringField(envelope.error) ??
    stringField(bare?.error) ??
    stringField(bare?.message) ??
    envelope.message ??
    response.statusText;
  return new WeKnoraApiError(
    message || "WeKnora request failed",
    response.status,
    structuredError?.code ?? envelope.code,
    structuredError ? structuredError.details : body,
  );
}

function createPrefixUrl(baseUrl: string, apiPrefix: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${apiPrefix.replace(/^\/+|\/+$/g, "")}/`;
}

function createHeaders(config: WeKnoraClientConfig): Headers {
  const headers = new Headers(config.headers);
  if (config.apiKey) headers.set("X-API-Key", config.apiKey);
  if (config.token) headers.set("Authorization", `Bearer ${config.token}`);
  return headers;
}

/**
 * Low-level JSON envelope and binary-response transport used by resource modules.
 *
 * @see https://github.com/Tencent/WeKnora/tree/main/docs/api
 */
export class HttpClient {
  /** Unprefixed origin; used by modules that call outside the api/v1 prefix. */
  readonly baseUrl: string;
  private readonly ky: KyInstance;
  private readonly tokenProvider?: TokenProvider;
  private readonly workspaceId?: number;

  constructor(config: WeKnoraClientConfig) {
    if (
      config.workspaceId !== undefined &&
      (!Number.isSafeInteger(config.workspaceId) || config.workspaceId <= 0)
    )
      throw new Error("workspaceId must be a positive safe integer");
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.tokenProvider = config.tokenProvider;
    this.workspaceId = config.workspaceId;
    this.ky = ky.create({
      baseUrl: createPrefixUrl(config.baseUrl, config.apiPrefix ?? "api/v1"),
      headers: createHeaders(config),
      fetch: config.fetch,
      timeout: config.timeout ?? 30_000,
      retry: config.retry ?? 0,
      throwHttpErrors: false,
      hooks: {
        beforeRequest: [
          async ({ request }) => {
            if (this.tokenProvider) {
              const token = await this.tokenProvider.getAccessToken();
              if (token) request.headers.set("Authorization", `Bearer ${token}`);
            }
            if (this.workspaceId !== undefined)
              request.headers.set("X-Tenant-ID", String(this.workspaceId));
          },
        ],
        afterResponse: config.afterResponse ?? [],
      },
    });
  }

  /** Send a request and return its unwrapped `data` field. */
  async data<T>(path: string, options: Options = {}): Promise<T> {
    const envelope = await this.envelope<T>(path, options);
    return envelope.data as T;
  }

  /** Return an envelope when pagination fields are siblings of `data`. */
  async page<T extends ApiEnvelope<unknown>>(path: string, options: Options = {}): Promise<T> {
    return (await this.envelope<unknown>(path, options)) as T;
  }

  /** Validate a response envelope for an operation with no return data. */
  async void(path: string, options: Options = {}): Promise<void> {
    await this.envelope(path, options);
  }

  /** Return an unparsed successful response for downloads and previews. */
  async response(path: string, options: Options = {}): Promise<Response> {
    const response = await this.ky(path, options);
    if (!response.ok) await this.throwResponseError(response);
    return response;
  }

  private async envelope<T>(path: string, options: Options): Promise<ApiEnvelope<T>> {
    if (options.signal?.aborted) throw new DOMException("The operation was aborted", "AbortError");
    const response = await this.ky(path, options);
    const body = await this.parseBody(response);
    if (!response.ok || (isEnvelope(body) && body.success === false)) {
      const envelope: ApiEnvelope<unknown> = isEnvelope(body) ? body : { success: false };
      throw createApiError(envelope, response, body);
    }
    if (isEnvelope(body)) return body as ApiEnvelope<T>;
    return { success: true, data: body as T };
  }

  private async throwResponseError(response: Response): Promise<never> {
    const body = await this.parseBody(response);
    const envelope: ApiEnvelope<unknown> = isEnvelope(body) ? body : { success: false };
    throw createApiError(envelope, response, body);
  }

  private async parseBody(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) return { success: response.ok };
    try {
      return JSON.parse(text) as ApiEnvelope<unknown>;
    } catch {
      throw new WeKnoraApiError(
        "WeKnora returned an invalid JSON response",
        response.status,
        undefined,
        text,
      );
    }
  }
}

/** Encode one dynamic API path segment. */
export function encodePath(value: string | number): string {
  return encodeURIComponent(String(value));
}

/** Build query parameters while repeating array values and omitting empty values. */
export function searchParams(values: Record<string, unknown>): URLSearchParams {
  const result = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      for (const item of value) result.append(key, String(item));
    } else {
      result.set(key, String(value));
    }
  }
  return result;
}
