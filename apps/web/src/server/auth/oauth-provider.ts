import {
  type CurrentUserData,
  type OIDCConfig,
  type TokenProvider,
  WeKnoraClient,
  WeKnoraSession,
} from "@sjtu-knowledge/weknora-sdk";
import { z } from "zod";

const NONCE_COOKIE_NAME = "weknora_oidc_nonce";
const callbackPayloadSchema = z.object({
  success: z.literal(true),
  message: z.string().optional(),
  token: z.string().min(1),
  refresh_token: z.string().min(1),
  is_new_user: z.boolean().default(false),
  tenant: z.object({ id: z.number(), name: z.string() }).optional(),
});

export type OIDCCallbackPayload = z.infer<typeof callbackPayloadSchema>;

export type OAuthProviderResult =
  | { kind: "success"; payload: OIDCCallbackPayload }
  | { kind: "error" };

export interface OAuthAuthorization {
  authorizationUrl: string;
  state: string;
  nonce: string;
}

export interface OAuthAuthenticatedIdentity {
  accessToken: string;
  refreshToken: string;
  currentUser: CurrentUserData;
  tokenProvider: TokenProvider;
}

export class OAuthProviderResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OAuthProviderResponseError";
  }
}

class OAuthTokenStore implements TokenProvider {
  constructor(
    private accessToken: string | null,
    private refreshToken: string | null,
  ) {}

  async getAccessToken(): Promise<string | null> {
    return this.accessToken;
  }

  async getRefreshToken(): Promise<string | null> {
    return this.refreshToken;
  }

  async setTokens(accessToken: string, refreshToken: string): Promise<void> {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
  }

  async clear(): Promise<void> {
    this.accessToken = null;
    this.refreshToken = null;
  }
}

function weKnoraBaseUrl(): URL {
  const value = process.env.WEKNORA_BASE_URL;
  if (!value) throw new Error("WEKNORA_BASE_URL must be configured");
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error("WEKNORA_BASE_URL must use HTTP or HTTPS");
  return url;
}

function setCookieValues(headers: Headers): string[] {
  const extended = headers as Headers & { getSetCookie?: () => string[] };
  const values = extended.getSetCookie?.() ?? [];
  if (values.length > 0) return values;
  const combined = headers.get("set-cookie");
  return combined ? [combined] : [];
}

function extractNonce(headers: Headers): string {
  const matches: string[] = [];
  for (const header of setCookieValues(headers)) {
    const pair = header.split(";", 1)[0];
    if (!pair) continue;
    const separator = pair.indexOf("=");
    if (separator < 0 || pair.slice(0, separator).trim() !== NONCE_COOKIE_NAME) continue;
    const value = pair.slice(separator + 1).trim();
    if (value) matches.push(value);
  }
  if (matches.length !== 1 || !/^[A-Za-z0-9_-]+$/.test(matches[0] ?? ""))
    throw new Error("Invalid OIDC nonce response");
  return matches[0] as string;
}

function validateAuthorizationUrl(rawUrl: string, state: string): string {
  const url = new URL(rawUrl);
  if (
    url.protocol !== "https:" &&
    !(process.env.NODE_ENV !== "production" && url.protocol === "http:")
  )
    throw new Error("Invalid OIDC authorization URL");
  const states = url.searchParams.getAll("state");
  if (states.length !== 1 || states[0] !== state)
    throw new Error("Invalid OIDC authorization state");
  return url.href;
}

export async function getOAuthProviderConfig(): Promise<OIDCConfig> {
  return new WeKnoraClient({ baseUrl: weKnoraBaseUrl().href }).auth.getOIDCConfig();
}

export async function createOAuthAuthorization(redirectUri: string): Promise<OAuthAuthorization> {
  let responseHeaders: Headers | undefined;
  const transport: typeof globalThis.fetch = async (input, init) => {
    const response = await globalThis.fetch(input, init);
    responseHeaders = response.headers;
    return response;
  };
  const result = await new WeKnoraClient({
    baseUrl: weKnoraBaseUrl().href,
    fetch: transport,
  }).auth.getOIDCAuthorizationURL(redirectUri);
  if (!result.state || !result.authorization_url || !responseHeaders)
    throw new Error("Invalid OIDC authorization response");
  return {
    authorizationUrl: validateAuthorizationUrl(result.authorization_url, result.state),
    state: result.state,
    nonce: extractNonce(responseHeaders),
  };
}

export async function relayOAuthCallback(
  code: string,
  state: string,
  nonce: string,
): Promise<OAuthProviderResult> {
  if (!code || !state || !/^[A-Za-z0-9_-]+$/.test(nonce))
    throw new OAuthProviderResponseError("Invalid OIDC callback input");
  const baseUrl = weKnoraBaseUrl();
  const callbackUrl = new URL("api/v1/auth/oidc/callback", `${baseUrl.href.replace(/\/+$/, "")}/`);
  callbackUrl.searchParams.set("code", code);
  callbackUrl.searchParams.set("state", state);
  const response = await globalThis.fetch(callbackUrl, {
    headers: { Cookie: `${NONCE_COOKIE_NAME}=${nonce}` },
    redirect: "manual",
  });
  if (response.status !== 302 && response.status !== 303)
    throw new OAuthProviderResponseError("Invalid OIDC callback response");
  const location = response.headers.get("location");
  if (!location) throw new OAuthProviderResponseError("Invalid OIDC callback redirect");
  const redirect = new URL(location, callbackUrl);
  if (redirect.origin !== baseUrl.origin)
    throw new OAuthProviderResponseError("Invalid OIDC callback origin");

  const fragment = new URLSearchParams(redirect.hash.slice(1));
  const results = fragment.getAll("oidc_result");
  const errors = fragment.getAll("oidc_error");
  const descriptions = fragment.getAll("oidc_error_description");
  const knownFieldCount = results.length + errors.length + descriptions.length;
  const totalFieldCount = [...fragment.keys()].length;
  if (totalFieldCount !== knownFieldCount)
    throw new OAuthProviderResponseError("Invalid OIDC callback fragment");
  if (errors.length === 1 && results.length === 0 && descriptions.length <= 1)
    return { kind: "error" };
  if (results.length !== 1 || errors.length > 0 || descriptions.length > 0)
    throw new OAuthProviderResponseError("Invalid OIDC callback fragment");

  if (!/^[A-Za-z0-9_-]+$/.test(results[0] as string))
    throw new OAuthProviderResponseError("Invalid OIDC callback payload");
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(results[0] as string, "base64url").toString("utf8"));
  } catch {
    throw new OAuthProviderResponseError("Invalid OIDC callback payload");
  }
  const parsed = callbackPayloadSchema.safeParse(decoded);
  if (!parsed.success) throw new OAuthProviderResponseError("Invalid OIDC callback payload");
  return { kind: "success", payload: parsed.data };
}

export async function authenticateOAuthPayload(
  payload: OIDCCallbackPayload,
): Promise<OAuthAuthenticatedIdentity> {
  const tokenProvider = new OAuthTokenStore(payload.token, payload.refresh_token);
  const session = new WeKnoraSession({ baseUrl: weKnoraBaseUrl().href, tokenStore: tokenProvider });
  const currentUser = await session.client.auth.me();
  if (!currentUser.user?.id) throw new Error("Invalid authenticated OIDC user");
  return {
    accessToken: payload.token,
    refreshToken: payload.refresh_token,
    currentUser,
    tokenProvider,
  };
}
