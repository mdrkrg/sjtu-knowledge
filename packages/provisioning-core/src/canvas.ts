/** Raised for a failed Canvas API call; status carries the HTTP code. */
export class CanvasApiError extends Error {
  readonly status: number;

  constructor(
    message: string,
    status: number,
    /** Undefined for API calls; null for an unrecognized token endpoint error. */
    readonly oauthCode?: "invalid_grant" | "invalid_client" | null,
  ) {
    super(message);
    this.name = "CanvasApiError";
    this.status = status;
  }
}

export interface CanvasTokenResponse {
  accessToken: string;
  /** Confidential clients do not rotate the refresh token and omit it. */
  refreshToken?: string;
  /** Access-token lifetime in seconds, when Canvas reports expires_in. */
  expiresInSeconds?: number;
}

interface CanvasTokenRequest {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  /** Prefix for the CanvasApiError raised on a non-OK response. */
  failureMessage: string;
  grant: Record<string, string>;
  signal?: AbortSignal;
}

/**
 * Resolve the token endpoint against the base URL without discarding a path
 * prefix, so a Canvas instance mounted under a subpath still works.
 */
function tokenEndpointUrl(baseUrl: string): URL {
  return new URL("login/oauth2/token", baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
}

/**
 * POST the OAuth token endpoint with the shared client credentials. The
 * portal and the daemon exchange the same developer key, so the request and
 * response shape live here once.
 */
async function requestCanvasToken(request: CanvasTokenRequest): Promise<CanvasTokenResponse> {
  const { baseUrl, clientId, clientSecret, failureMessage, grant, signal } = request;
  const response = await fetch(tokenEndpointUrl(baseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    ...(signal !== undefined ? { signal } : {}),
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...grant }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
    const code = payload?.error;
    throw new CanvasApiError(
      `${failureMessage} ${response.status}`,
      response.status,
      code === "invalid_grant" || code === "invalid_client" ? code : null,
    );
  }
  const payload = (await response.json()) as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
  };
  if (typeof payload.access_token !== "string" || payload.access_token === "") {
    throw new CanvasApiError("canvas token response is missing access_token", response.status);
  }
  const token: CanvasTokenResponse = { accessToken: payload.access_token };
  if (typeof payload.refresh_token === "string" && payload.refresh_token !== "") {
    token.refreshToken = payload.refresh_token;
  }
  if (
    typeof payload.expires_in === "number" &&
    Number.isFinite(payload.expires_in) &&
    payload.expires_in > 0
  ) {
    token.expiresInSeconds = payload.expires_in;
  }
  return token;
}

export interface ExchangeCanvasCodeParams {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  signal?: AbortSignal;
}

/** Swap an OAuth authorization code for a token pair at the token endpoint. */
export function exchangeCanvasCode(params: ExchangeCanvasCodeParams): Promise<CanvasTokenResponse> {
  const { baseUrl, clientId, clientSecret, code, redirectUri, signal } = params;
  return requestCanvasToken({
    baseUrl,
    clientId,
    clientSecret,
    failureMessage: "code exchange rejected with",
    grant: { grant_type: "authorization_code", code, redirect_uri: redirectUri },
    ...(signal !== undefined ? { signal } : {}),
  });
}

export interface RefreshCanvasTokenParams {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  signal?: AbortSignal;
}

/** Refresh an access token at the token endpoint. */
export function refreshCanvasToken(params: RefreshCanvasTokenParams): Promise<CanvasTokenResponse> {
  const { baseUrl, clientId, clientSecret, refreshToken, signal } = params;
  return requestCanvasToken({
    baseUrl,
    clientId,
    clientSecret,
    failureMessage: "token refresh rejected with",
    grant: { grant_type: "refresh_token", refresh_token: refreshToken },
    ...(signal !== undefined ? { signal } : {}),
  });
}
