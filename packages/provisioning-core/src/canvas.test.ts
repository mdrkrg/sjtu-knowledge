import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasApiError, exchangeCanvasCode, refreshCanvasToken } from "./canvas.js";

const BASE = "https://canvas.test";

function mockFetch(body: unknown, status = 200): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
}

function capturedRequest(): Request {
  const [input, init] = vi.mocked(globalThis.fetch).mock.calls[0] as [
    string | URL,
    RequestInit | undefined,
  ];
  return new Request(input, init);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("exchangeCanvasCode", () => {
  it("posts the authorization_code grant and maps the token response", async () => {
    mockFetch({ access_token: "code-access", refresh_token: "code-refresh", expires_in: 3600 });
    const token = await exchangeCanvasCode({
      baseUrl: BASE,
      clientId: "client-id",
      clientSecret: "client-secret",
      code: "auth-code",
      redirectUri: "urn:ietf:wg:oauth:2.0:oob",
    });

    expect(token).toEqual({
      accessToken: "code-access",
      refreshToken: "code-refresh",
      expiresInSeconds: 3600,
    });
    const request = capturedRequest();
    expect(request.url).toBe(`${BASE}/login/oauth2/token`);
    expect(request.method).toBe("POST");
    const body = new URLSearchParams(await request.text());
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("client_id")).toBe("client-id");
    expect(body.get("client_secret")).toBe("client-secret");
    expect(body.get("code")).toBe("auth-code");
    expect(body.get("redirect_uri")).toBe("urn:ietf:wg:oauth:2.0:oob");
  });

  it("rejects a failed exchange with the response status", async () => {
    mockFetch({ error: "invalid_grant" }, 400);
    await expect(
      exchangeCanvasCode({
        baseUrl: BASE,
        clientId: "client-id",
        clientSecret: "client-secret",
        code: "bad",
        redirectUri: "oob",
      }),
    ).rejects.toMatchObject({ name: "CanvasApiError", status: 400 });
  });

  it("rejects a response without an access token", async () => {
    mockFetch({ refresh_token: "only-refresh" });
    await expect(
      exchangeCanvasCode({
        baseUrl: BASE,
        clientId: "client-id",
        clientSecret: "client-secret",
        code: "code",
        redirectUri: "oob",
      }),
    ).rejects.toBeInstanceOf(CanvasApiError);
  });
});

describe("refreshCanvasToken", () => {
  it("posts the refresh_token grant and omits an absent refresh token", async () => {
    mockFetch({ access_token: "fresh-access" });
    const token = await refreshCanvasToken({
      baseUrl: BASE,
      clientId: "client-id",
      clientSecret: "client-secret",
      refreshToken: "stored-refresh",
    });

    expect(token).toEqual({ accessToken: "fresh-access" });
    const body = new URLSearchParams(await capturedRequest().text());
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("stored-refresh");
  });

  it.each([
    { status: 400, body: { error: "invalid_grant" }, oauthCode: "invalid_grant" },
    { status: 401, body: { error: "invalid_client" }, oauthCode: "invalid_client" },
    { status: 400, body: { error: "unsupported_grant_type" }, oauthCode: null },
    { status: 401, body: { error: "unexpected" }, oauthCode: null },
  ])("reports the response status $status and recognized OAuth code $oauthCode", async ({
    status,
    body,
    oauthCode,
  }) => {
    mockFetch({ ...body, error_description: "should not appear in errors" }, status);
    await expect(
      refreshCanvasToken({
        baseUrl: BASE,
        clientId: "client-id",
        clientSecret: "client-secret",
        refreshToken: "bad",
      }),
    ).rejects.toMatchObject({
      name: "CanvasApiError",
      message: `token refresh rejected with ${status}`,
      status,
      oauthCode,
    });
  });

  it("preserves a base-url path in the token endpoint", async () => {
    mockFetch({ access_token: "fresh-access" });
    await refreshCanvasToken({
      baseUrl: "https://canvas.test/tenant",
      clientId: "client-id",
      clientSecret: "client-secret",
      refreshToken: "stored-refresh",
    });

    expect(capturedRequest().url).toBe("https://canvas.test/tenant/login/oauth2/token");
  });
});
