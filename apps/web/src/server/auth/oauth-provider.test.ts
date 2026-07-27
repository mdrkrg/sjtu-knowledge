import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authenticateOAuthPayload,
  createOAuthAuthorization,
  getOAuthProviderConfig,
  OAuthProviderResponseError,
  relayOAuthCallback,
} from "./oauth-provider";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.WEKNORA_BASE_URL;
  delete process.env.NODE_ENV;
});

describe("OAuth provider relay", () => {
  it("captures the upstream nonce while returning the SDK authorization result", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    const fetch = vi.fn().mockResolvedValue(
      Response.json(
        {
          success: true,
          provider_display_name: "Campus SSO",
          authorization_url: "https://idp.test/authorize?state=signed-state",
          state: "signed-state",
        },
        { headers: { "Set-Cookie": "weknora_oidc_nonce=nonce-1; Path=/; HttpOnly" } },
      ),
    );
    vi.stubGlobal("fetch", fetch);

    await expect(
      createOAuthAuthorization("https://app.test/api/auth/oauth/callback"),
    ).resolves.toEqual({
      authorizationUrl: "https://idp.test/authorize?state=signed-state",
      state: "signed-state",
      nonce: "nonce-1",
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rejects authorization state mismatch", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json(
          {
            success: true,
            authorization_url: "https://idp.test/authorize?state=other-state",
            state: "signed-state",
          },
          { headers: { "Set-Cookie": "weknora_oidc_nonce=nonce-1; HttpOnly" } },
        ),
      ),
    );
    await expect(
      createOAuthAuthorization("https://app.test/api/auth/oauth/callback"),
    ).rejects.toThrow("Invalid OIDC authorization state");
  });

  it("defaults an omitted existing-user flag in a successful callback payload", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    const payload = Buffer.from(
      JSON.stringify({
        success: true,
        token: "access-secret",
        refresh_token: "refresh-secret",
      }),
    ).toString("base64url");
    const fetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { Location: `https://weknora.test/#oidc_result=${payload}` },
      }),
    );
    vi.stubGlobal("fetch", fetch);

    await expect(relayOAuthCallback("code-1", "state-1", "nonce-1")).resolves.toEqual({
      kind: "success",
      payload: {
        success: true,
        token: "access-secret",
        refresh_token: "refresh-secret",
        is_new_user: false,
      },
    });
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        href: "https://weknora.test/api/v1/auth/oidc/callback?code=code-1&state=state-1",
      }),
      expect.objectContaining({
        redirect: "manual",
        headers: { Cookie: "weknora_oidc_nonce=nonce-1" },
      }),
    );
  });

  it("rejects cross-origin and malformed callback redirects", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { Location: "https://evil.test/#oidc_error=login_failed" },
        }),
      ),
    );
    await expect(relayOAuthCallback("code", "state", "nonce")).rejects.toBeInstanceOf(
      OAuthProviderResponseError,
    );
  });

  it("rejects missing configuration and non-HTTP provider URLs", async () => {
    await expect(getOAuthProviderConfig()).rejects.toThrow("WEKNORA_BASE_URL must be configured");
    process.env.WEKNORA_BASE_URL = "file:///tmp/provider";
    await expect(getOAuthProviderConfig()).rejects.toThrow("must use HTTP or HTTPS");
  });

  it("rejects malformed callback input and non-redirect responses", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    await expect(relayOAuthCallback("", "state", "nonce")).rejects.toBeInstanceOf(
      OAuthProviderResponseError,
    );
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
    await expect(relayOAuthCallback("code", "state", "nonce")).rejects.toThrow(
      "Invalid OIDC callback response",
    );
  });

  it("accepts a provider cancellation and rejects unknown callback fields", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    fetch.mockResolvedValueOnce(
      new Response(null, {
        status: 303,
        headers: { Location: "https://weknora.test/#oidc_error=access_denied" },
      }),
    );
    await expect(relayOAuthCallback("code", "state", "nonce")).resolves.toEqual({
      kind: "error",
    });
    fetch.mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "https://weknora.test/#unexpected=value" },
      }),
    );
    await expect(relayOAuthCallback("code", "state", "nonce")).rejects.toThrow(
      "Invalid OIDC callback fragment",
    );
  });

  it("rejects malformed encoded callback payloads", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { Location: "https://weknora.test/#oidc_result=not-json" },
        }),
      ),
    );
    await expect(relayOAuthCallback("code", "state", "nonce")).rejects.toThrow(
      "Invalid OIDC callback payload",
    );
  });

  it("authenticates a callback payload and exposes a mutable token provider", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (request.url.endsWith("/auth/me"))
        return Response.json({
          success: true,
          data: {
            user: { id: "user-1" },
            tenant: null,
            memberships: [],
            tenant_required: false,
            capabilities: { can_create_tenant: false },
          },
        });
      throw new Error(`Unexpected request: ${request.url}`);
    });
    vi.stubGlobal("fetch", fetch);

    const identity = await authenticateOAuthPayload({
      success: true,
      token: "access",
      refresh_token: "refresh",
      is_new_user: false,
    });
    expect(identity.currentUser.user.id).toBe("user-1");
    await expect(identity.tokenProvider.getAccessToken()).resolves.toBe("access");
    await identity.tokenProvider.setTokens("new-access", "new-refresh");
    await expect(identity.tokenProvider.getRefreshToken?.()).resolves.toBe("new-refresh");
    await identity.tokenProvider.clear();
    await expect(identity.tokenProvider.getAccessToken()).resolves.toBeNull();
  });
});
