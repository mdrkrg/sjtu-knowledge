import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createOAuthAuthorization,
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

  it("manually intercepts and validates a successful callback payload", async () => {
    process.env.WEKNORA_BASE_URL = "https://weknora.test";
    const payload = Buffer.from(
      JSON.stringify({
        success: true,
        token: "access-secret",
        refresh_token: "refresh-secret",
        is_new_user: false,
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
});
