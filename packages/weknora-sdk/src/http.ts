import ky, { type AfterResponseHook, type KyInstance, type Options } from "ky";
import type { TokenProvider, WorkspaceProvider } from "./auth.js";

/** Exactly one supported WeKnora credential, or no credential for public endpoints. */
export type WeKnoraAuth =
  | { apiKey: string; token?: never; tokenProvider?: never; workspaceProvider?: never }
  | { apiKey?: never; token: string; tokenProvider?: never; workspaceProvider?: never }
  | {
      apiKey?: never;
      token?: never;
      tokenProvider: TokenProvider;
      workspaceProvider?: WorkspaceProvider;
    }
  | {
      apiKey?: undefined;
      token?: undefined;
      tokenProvider?: undefined;
      workspaceProvider?: undefined;
    };

interface WeKnoraClientBaseConfig {
  baseUrl: string;
  /** Optional Organization-backed Shared Space selection; independent from authenticated Workspace. */
  sharedSpaceId?: string;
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

/** Per-request cancellation and header overrides. */
export interface RequestOptions {
  signal?: AbortSignal;
  headers?: HeadersInit;
}

interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
  code?: string;
}

function isEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (Object.hasOwn(value, "data") || Object.hasOwn(value, "success"))
  );
}

/** Error returned for a failed HTTP response or a WeKnora `success: false` envelope. */
export class WeKnoraApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = "WeKnoraApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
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
  private readonly ky: KyInstance;
  private readonly tokenProvider?: TokenProvider;
  private readonly workspaceProvider?: WorkspaceProvider;

  constructor(config: WeKnoraClientConfig) {
    this.tokenProvider = config.tokenProvider;
    this.workspaceProvider = config.workspaceProvider;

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
            if (this.workspaceProvider) {
              const workspaceId = await this.workspaceProvider.getWorkspaceId();
              if (workspaceId !== null) request.headers.set("X-Tenant-ID", String(workspaceId));
            }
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
    const response = await this.ky(path, options);
    const body = await this.parseBody(response);
    if (!response.ok || (isEnvelope(body) && body.success === false)) {
      const envelope: ApiEnvelope<unknown> = isEnvelope(body) ? body : { success: false };
      throw new WeKnoraApiError(
        envelope.error ?? envelope.message ?? response.statusText ?? "WeKnora request failed",
        response.status,
        envelope.code,
        body,
      );
    }
    if (isEnvelope(body)) return body as ApiEnvelope<T>;
    return { success: true, data: body as T };
  }

  private async throwResponseError(response: Response): Promise<never> {
    const body = await this.parseBody(response);
    const envelope: ApiEnvelope<unknown> = isEnvelope(body) ? body : { success: false };
    throw new WeKnoraApiError(
      envelope.error ?? envelope.message ?? response.statusText ?? "WeKnora request failed",
      response.status,
      envelope.code,
      body,
    );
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
