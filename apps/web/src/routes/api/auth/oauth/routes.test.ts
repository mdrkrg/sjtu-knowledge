import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  getConfig: vi.fn(),
  createAuthorization: vi.fn(),
  relay: vi.fn(),
  authenticate: vi.fn(),
  createTransaction: vi.fn(),
  consumeTransaction: vi.fn(),
  transactionCookie: vi.fn(() => "sjtu_oauth_tx=opaque; HttpOnly"),
  clearTransactionCookie: vi.fn(() => "sjtu_oauth_tx=; Max-Age=0; HttpOnly"),
  establishAppSession: vi.fn(),
  clearCookies: vi.fn(() => [
    "sjtu_session=; Max-Age=0; HttpOnly",
    "sjtu_session=; Partitioned; Max-Age=0; HttpOnly",
  ]),
  getWorkspaceDirectory: vi.fn(),
}));

vi.mock("@/server/auth/oauth-provider", () => ({
  getOAuthProviderConfig: fixture.getConfig,
  createOAuthAuthorization: fixture.createAuthorization,
  relayOAuthCallback: fixture.relay,
  OAuthProviderResponseError: class OAuthProviderResponseError extends Error {},
  authenticateOAuthPayload: fixture.authenticate,
}));
vi.mock("@/server/auth/oauth-transaction", () => ({
  OAuthTransactionError: class OAuthTransactionError extends Error {
    constructor(readonly reason: string) {
      super(reason);
    }
  },
  createOAuthTransaction: fixture.createTransaction,
  consumeOAuthTransaction: fixture.consumeTransaction,
  oauthTransactionCookie: fixture.transactionCookie,
  clearOAuthTransactionCookie: fixture.clearTransactionCookie,
}));
vi.mock("@/server/auth/session", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/auth/session")>();
  return {
    ...original,
    establishAppSession: fixture.establishAppSession,
    clearAppSessionCookies: fixture.clearCookies,
  };
});
vi.mock("@/server/weknora/client", () => ({
  createRequestWeKnoraManager: () => ({ getWorkspaceDirectory: fixture.getWorkspaceDirectory }),
}));

import { GET as callback } from "./callback";
import { GET as config } from "./config";
import { POST as start } from "./start";

const callbackRequest = (query: string) =>
  new Request(`http://localhost:3000/api/auth/oauth/callback?${query}`, {
    headers: { cookie: "sjtu_oauth_tx=opaque" },
  });

describe("OAuth auth routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("BASE_URL", "/");
    process.env.APP_PUBLIC_ORIGIN = "http://localhost:3000";
    process.env.NODE_ENV = "test";
    fixture.getConfig.mockResolvedValue({ enabled: true, provider_display_name: "Campus SSO" });
    fixture.createAuthorization.mockResolvedValue({
      authorizationUrl: "https://idp.test/authorize?state=signed-state",
      state: "signed-state",
      nonce: "nonce",
    });
    fixture.createTransaction.mockReturnValue({ token: "opaque" });
    fixture.consumeTransaction.mockReturnValue({
      id: "transaction-1",
      state: "signed-state",
      nonce: "nonce",
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("publishes sanitized provider configuration", async () => {
    await expect((await config()).json()).resolves.toEqual({
      success: true,
      data: { enabled: true, providerDisplayName: "Campus SSO" },
    });
  });

  it("falls back when the provider name is blank or too long", async () => {
    fixture.getConfig.mockResolvedValueOnce({ enabled: false, provider_display_name: "   " });
    const blankName = await config();
    await expect(blankName.json()).resolves.toEqual({
      success: true,
      data: { enabled: false, providerDisplayName: "统一认证" },
    });
    expect(blankName.headers.get("cache-control")).toBe("no-store");

    fixture.getConfig.mockResolvedValueOnce({
      enabled: true,
      provider_display_name: "a".repeat(81),
    });
    await expect((await config()).json()).resolves.toMatchObject({
      data: { providerDisplayName: "统一认证" },
    });
  });

  it("returns a retryable provider error when configuration cannot be loaded", async () => {
    fixture.getConfig.mockRejectedValueOnce(new Error("provider unavailable"));
    const response = await config();
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: {
        code: "AUTH_PROVIDER_ERROR",
        message: "Authentication provider unavailable",
        retryable: true,
      },
    });
  });

  it("starts from a trusted origin with the fixed callback URI", async () => {
    const response = await start({
      request: new Request("http://localhost:3000/api/auth/oauth/start", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://idp.test/authorize?state=signed-state");
    expect(fixture.createAuthorization).toHaveBeenCalledWith(
      "http://localhost:3000/api/auth/oauth/callback",
    );
    expect(fixture.createTransaction).toHaveBeenCalledWith("signed-state", "nonce");
  });

  it("uses the application base for callback and completion URLs", async () => {
    vi.stubEnv("BASE_URL", "/web/");

    await start({
      request: new Request("http://localhost:3000/web/api/auth/oauth/start", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    });
    const response = await callback({ request: callbackRequest("state=signed-state") });

    expect(fixture.createAuthorization).toHaveBeenCalledWith(
      "http://localhost:3000/web/api/auth/oauth/callback",
    );
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/web/?oauth_error=oauth_invalid_response",
    );
  });

  it("rejects OAuth start when the provider is disabled", async () => {
    fixture.getConfig.mockResolvedValueOnce({ enabled: false });
    const response = await start({
      request: new Request("http://localhost:3000/api/auth/oauth/start", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    });
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fixture.createAuthorization).not.toHaveBeenCalled();
  });

  it("maps provider startup failures to a retryable gateway error", async () => {
    fixture.createAuthorization.mockRejectedValueOnce(new Error("provider unavailable"));
    const response = await start({
      request: new Request("http://localhost:3000/api/auth/oauth/start", {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
      }),
    });
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "AUTH_PROVIDER_ERROR", retryable: true },
    });
  });

  it("rejects an untrusted start before contacting the provider", async () => {
    const response = await start({
      request: new Request("http://localhost:3000/api/auth/oauth/start", {
        method: "POST",
        headers: { origin: "https://evil.test" },
      }),
    });
    expect(response.status).toBe(403);
    expect(fixture.getConfig).not.toHaveBeenCalled();
  });

  it("relays a valid callback and replaces any previous app session", async () => {
    const tokenProvider = { getAccessToken: vi.fn(), clear: vi.fn(), setTokens: vi.fn() };
    fixture.relay.mockResolvedValue({
      kind: "success",
      payload: {
        success: true,
        token: "access-secret",
        refresh_token: "refresh-secret",
        is_new_user: false,
      },
    });
    fixture.authenticate.mockResolvedValue({
      accessToken: "access-secret",
      refreshToken: "refresh-secret",
      currentUser: { user: { id: "user-1" } },
      tokenProvider,
    });
    fixture.getWorkspaceDirectory.mockResolvedValue({ user: { id: "user-1" }, workspaces: [] });
    fixture.establishAppSession.mockResolvedValue({
      created: { token: "session", session: {} },
      cookies: [...fixture.clearCookies(), "sjtu_session=session; HttpOnly"],
    });

    const request = callbackRequest("code=code-1&state=signed-state");
    const response = await callback({ request });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
    expect(fixture.relay).toHaveBeenCalledWith("code-1", "signed-state", "nonce");
    expect(fixture.establishAppSession).toHaveBeenCalledWith(request, {
      userId: "user-1",
      accessToken: "access-secret",
      refreshToken: "refresh-secret",
      authMethod: "oauth",
    });
    expect(response.headers.getSetCookie()).toEqual([
      "sjtu_oauth_tx=; Max-Age=0; HttpOnly",
      ...fixture.clearCookies(),
      "sjtu_session=session; HttpOnly",
    ]);
  });

  it("consumes cancellation without contacting the provider", async () => {
    const response = await callback({
      request: callbackRequest("error=access_denied&state=signed-state"),
    });
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/?oauth_error=oauth_cancelled",
    );
    expect(fixture.relay).not.toHaveBeenCalled();
  });

  it("rejects malformed callbacks after consuming the transaction", async () => {
    const response = await callback({ request: callbackRequest("state=signed-state") });
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/?oauth_error=oauth_invalid_response",
    );
    expect(fixture.consumeTransaction).toHaveBeenCalledOnce();
    expect(fixture.relay).not.toHaveBeenCalled();
  });
});
