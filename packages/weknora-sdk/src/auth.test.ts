import { describe, expect, it } from "vitest";
import {
  type TokenProvider,
  WeKnoraApiError,
  WeKnoraAuthError,
  WeKnoraClient,
  WeKnoraSession,
  WeKnoraWorkspaceMismatchError,
} from "./index.js";

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

interface MockTokenStore extends TokenProvider {
  access: string;
  refresh: string;
  cleared: boolean;
}

function mockSession(responder: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return responder(request);
  };
  const tokenStore: MockTokenStore = {
    access: "access-1",
    refresh: "refresh-1",
    cleared: false,
    async getAccessToken() {
      return this.access;
    },
    async getRefreshToken() {
      return this.refresh;
    },
    async setTokens(accessToken: string, refreshToken: string) {
      this.access = accessToken;
      this.refresh = refreshToken;
      this.cleared = false;
    },
    async clear() {
      this.access = "";
      this.refresh = "";
      this.cleared = true;
    },
  };
  const session = new WeKnoraSession({
    baseUrl: "https://weknora.test/",
    tokenStore,
    fetch,
  });
  return { requests, session, tokenStore };
}

const LOGIN_RESPONSE = {
  success: true,
  message: "Login successful",
  user: {
    id: "usr-1",
    username: "alice",
    email: "alice@example.com",
    tenant_id: 1,
    is_active: true,
    can_access_all_tenants: false,
    is_system_admin: false,
    avatar: "",
    preferences: { enable_memory: true, last_active_tenant_id: 1 },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  active_tenant: {
    id: 1,
    name: "alice's workspace",
    description: "",
    status: "active",
    business: "",
    storage_quota: 0,
    storage_used: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  },
  memberships: [{ tenant_id: 1, tenant_name: "alice's workspace", role: "owner" }],
  token: "access-2",
  refresh_token: "refresh-2",
};

describe("WeKnoraSession + AuthApi", () => {
  // All scenarios below are defined in docs/auth-spec.md section 8 (test table).
  describe("AuthApi surface", () => {
    // Scenario 1 (section 8) - auth.login sends correct body + updates tokenStore.
    // Response shape per section 3.1; AuthApi.login per section 4.
    it("session.login sends email/password body and updates tokenStore", async () => {
      const { requests, session, tokenStore } = mockSession(() => json(LOGIN_RESPONSE));

      const result = await session.login({ email: "alice@example.com", password: "pw" });

      expect(result.success).toBe(true);
      expect(result.token).toBe("access-2");
      expect(result.refresh_token).toBe("refresh-2");
      expect(result.active_tenant?.id).toBe(1);
      expect(result.memberships).toHaveLength(1);
      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/auth/login");
      expect(requests[0]?.method).toBe("POST");
      await expect(requests[0]?.json()).resolves.toMatchObject({
        email: "alice@example.com",
        password: "pw",
      });
      expect(tokenStore.access).toBe("access-2");
      expect(tokenStore.refresh).toBe("refresh-2");
    });

    // Scenario 2 (section 8) - auth.refresh sends refreshToken field (camelCase).
    // Response shape per section 3.2 (access_token/refresh_token, NOT token/refresh_token).
    it("auth.refresh sends refreshToken in body and returns RefreshResult", async () => {
      const { requests, session } = mockSession(() =>
        json({
          success: true,
          message: "Token refreshed successfully",
          access_token: "access-2",
          refresh_token: "refresh-2",
        }),
      );

      const result = await session.client.auth.refresh("refresh-1");

      expect(result.success).toBe(true);
      expect(result.access_token).toBe("access-2");
      expect(result.refresh_token).toBe("refresh-2");
      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/auth/refresh");
      expect(requests[0]?.method).toBe("POST");
      await expect(requests[0]?.json()).resolves.toMatchObject({ refreshToken: "refresh-1" });
    });

    // Scenario 3 (section 8) - auth.me unwraps envelope.
    // Response shape per section 3.3 (envelope with data wrapper); AuthApi.me per section 4.
    it("auth.me unwraps the envelope and returns CurrentUserData", async () => {
      const { requests, session } = mockSession(() =>
        json({
          success: true,
          data: {
            user: { ...LOGIN_RESPONSE.user },
            tenant: { ...LOGIN_RESPONSE.active_tenant },
            memberships: LOGIN_RESPONSE.memberships,
            tenant_required: false,
            capabilities: { can_create_tenant: true },
          },
        }),
      );

      const result = await session.client.auth.me();

      expect(result.tenant_required).toBe(false);
      expect(result.capabilities.can_create_tenant).toBe(true);
      expect(result.user.id).toBe("usr-1");
      expect(result.tenant?.id).toBe(1);
      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/auth/me");
      expect(requests[0]?.method).toBe("GET");
    });

    // Scenario 4 (section 8) - auth.logout carries Bearer header.
    // Response shape per section 3.4; AuthApi.logout per section 4.
    it("auth.logout carries Authorization Bearer header", async () => {
      const { requests, session } = mockSession(() =>
        json({ success: true, message: "Logout successful" }),
      );

      await session.client.auth.logout();

      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/auth/logout");
      expect(requests[0]?.method).toBe("POST");
      expect(requests[0]?.headers.get("Authorization")).toBe("Bearer access-1");
    });

    // Backend wire field remains tenant_id even though the SDK context is Workspace.
    it("auth.switchWorkspace sends tenant_id in body", async () => {
      const { requests, session } = mockSession(() => json(LOGIN_RESPONSE));

      const result = await session.client.auth.switchWorkspace(5, "refresh-1");

      expect(result.success).toBe(true);
      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/auth/switch-tenant");
      expect(requests[0]?.method).toBe("POST");
      await expect(requests[0]?.json()).resolves.toMatchObject({ tenant_id: 5 });
    });

    // Scenario 15 (section 8) - OIDC config + authorization URL.
    // Response shapes per sections 3.7 and 3.8; AuthApi methods per section 4.
    it("getOIDCConfig and getOIDCAuthorizationURL hit public endpoints", async () => {
      const { requests, session } = mockSession((req) => {
        if (req.url.includes("/auth/oidc/config"))
          return json({ success: true, enabled: true, provider_display_name: "WeKnora SSO" });
        return json({
          success: true,
          provider_display_name: "WeKnora SSO",
          authorization_url: "https://idp.example/authorize",
          state: "state-1",
        });
      });

      const config = await session.client.auth.getOIDCConfig();
      const authUrl = await session.client.auth.getOIDCAuthorizationURL("https://app/callback");

      expect(config.enabled).toBe(true);
      expect(config.provider_display_name).toBe("WeKnora SSO");
      expect(authUrl.authorization_url).toBe("https://idp.example/authorize");
      expect(authUrl.state).toBe("state-1");
      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/auth/oidc/config");
      expect(requests[0]?.method).toBe("GET");
      expect(requests[1]?.url).toBe(
        "https://weknora.test/api/v1/auth/oidc/url?redirect_uri=https%3A%2F%2Fapp%2Fcallback",
      );
      expect(requests[1]?.method).toBe("GET");
    });
  });

  describe("WeKnoraSession 401 refresh", () => {
    // Scenario 6 (section 8) - business 401 triggers one refresh + one replay.
    // Core behaviors per section 6 (1: first 401, 2: single-flight, 3: atomic update, 4: one retry).
    it("refreshes once and replays the original request on 401", async () => {
      const { requests, session, tokenStore } = mockSession((req) => {
        if (req.url.endsWith("/auth/refresh"))
          return json({ success: true, access_token: "access-2", refresh_token: "refresh-2" });
        return json(
          { success: true, data: [] },
          req.headers.get("Authorization") === "Bearer access-1" ? { status: 401 } : {},
        );
      });

      const result = await session.client.knowledgeBases.list();

      expect(result).toEqual([]);
      const refreshes = requests.filter((r) => r.url.endsWith("/auth/refresh"));
      expect(refreshes).toHaveLength(1);
      const replay = requests[requests.length - 1];
      expect(replay?.headers.get("Authorization")).toBe("Bearer access-2");
      expect(tokenStore.access).toBe("access-2");
    });

    it("refreshes once and replays auth.me with the refreshed token", async () => {
      const { requests, session, tokenStore } = mockSession((req) => {
        if (req.url.endsWith("/auth/refresh"))
          return json({ success: true, access_token: "access-2", refresh_token: "refresh-2" });
        return json(
          {
            success: true,
            data: {
              user: { ...LOGIN_RESPONSE.user },
              tenant: { ...LOGIN_RESPONSE.active_tenant },
              memberships: LOGIN_RESPONSE.memberships,
              tenant_required: false,
              capabilities: { can_create_tenant: true },
            },
          },
          req.headers.get("Authorization") === "Bearer access-1" ? { status: 401 } : {},
        );
      });

      const result = await session.client.auth.me();

      expect(result.user.id).toBe("usr-1");
      const refreshes = requests.filter((request) => request.url.endsWith("/auth/refresh"));
      const meRequests = requests.filter((request) => request.url.endsWith("/auth/me"));
      expect(refreshes).toHaveLength(1);
      expect(meRequests).toHaveLength(2);
      expect(meRequests[0]?.headers.get("Authorization")).toBe("Bearer access-1");
      expect(meRequests[1]?.headers.get("Authorization")).toBe("Bearer access-2");
      expect(tokenStore.access).toBe("access-2");
    });

    // Scenario 7 (section 8) - two concurrent 401s share one refresh.
    // Single-flight requirement per section 6 (behavior 2).
    it("shares a single refresh across two concurrent 401s", async () => {
      const { requests, session } = mockSession((req) => {
        if (req.url.endsWith("/auth/refresh"))
          return json({ success: true, access_token: "access-2", refresh_token: "refresh-2" });
        return json(
          { success: true, data: [] },
          req.headers.get("Authorization") === "Bearer access-1" ? { status: 401 } : {},
        );
      });

      await Promise.all([
        session.client.knowledgeBases.list(),
        session.client.search.hybrid("kb-1", { query_text: "q" }),
      ]);

      const refreshes = requests.filter((r) => r.url.endsWith("/auth/refresh"));
      expect(refreshes).toHaveLength(1);
    });

    // Scenario 8 (section 8) - refresh failure clears tokens + throws WeKnoraAuthError.
    // Failure cleanup per section 6 (behavior 5); WeKnoraAuthError per section 6.
    it("clears tokens and throws WeKnoraAuthError when refresh fails", async () => {
      const { requests, session, tokenStore } = mockSession((req) => {
        if (req.url.endsWith("/auth/refresh"))
          return json({ success: false, message: "invalid" }, { status: 401 });
        return json({ success: true, data: [] }, { status: 401 });
      });

      await expect(session.client.knowledgeBases.list()).rejects.toBeInstanceOf(WeKnoraAuthError);
      expect(tokenStore.cleared).toBe(true);
      expect(requests.filter((r) => r.url.endsWith("/auth/refresh"))).toHaveLength(1);
    });

    // Scenario 8 (continued) - refresh returns success:false at 200 also triggers cleanup.
    // Spec section 6 behavior 5 covers BOTH "returns success:false" OR throws.
    it("clears tokens and throws WeKnoraAuthError when refresh returns success:false", async () => {
      const { requests, session, tokenStore } = mockSession((req) => {
        if (req.url.endsWith("/auth/refresh")) return json({ success: false, message: "revoked" });
        return json({ success: true, data: [] }, { status: 401 });
      });

      await expect(session.client.knowledgeBases.list()).rejects.toBeInstanceOf(WeKnoraAuthError);
      expect(tokenStore.cleared).toBe(true);
      expect(requests.filter((r) => r.url.endsWith("/auth/refresh"))).toHaveLength(1);
    });

    // Scenario 9 (section 8) - /auth/login and /auth/refresh 401 do not trigger refresh.
    // Skip-list per section 6.1 (substring match on request.url).
    it("does not refresh on /auth/login 401", async () => {
      const { requests, session } = mockSession(() =>
        json({ success: false, message: "bad creds" }, { status: 401 }),
      );

      await expect(session.login({ email: "a@b.c", password: "pw" })).rejects.toBeInstanceOf(
        WeKnoraApiError,
      );
      expect(requests.filter((r) => r.url.endsWith("/auth/refresh"))).toHaveLength(0);
      expect(requests.some((r) => r.url.endsWith("/auth/login"))).toBe(true);
    });

    // Scenario 9 (continued) - /auth/refresh itself is in the section 6.1 skip-list.
    it("does not trigger recursive refresh on /auth/refresh 401", async () => {
      const { requests, session } = mockSession(() =>
        json({ success: false, message: "invalid" }, { status: 401 }),
      );

      await expect(session.client.auth.refresh("refresh-1")).rejects.toBeInstanceOf(
        WeKnoraApiError,
      );
      // Exactly one /auth/refresh request (the original); no recursive refresh per section 6.1.
      expect(requests.filter((r) => r.url.endsWith("/auth/refresh"))).toHaveLength(1);
    });

    // Scenario 10 (section 8) - API Key client does not trigger refresh.
    // API Key exclusion per section 6 (behavior 6: tokenProvider unconfigured => no refresh).
    it("API Key client does not refresh on 401", async () => {
      const requests: Request[] = [];
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        return json({ success: true, data: [] }, { status: 401 });
      };
      const client = new WeKnoraClient({
        baseUrl: "https://weknora.test/",
        apiKey: "key-1",
        fetch,
      });

      await expect(client.knowledgeBases.list()).rejects.toBeInstanceOf(WeKnoraApiError);
      expect(requests.filter((r) => r.url.endsWith("/auth/refresh"))).toHaveLength(0);
    });

    // Scenario 11 (section 8) - replay preserves original request body.
    // Body preservation per section 6 (behavior 7: rebuild from init.body, not request.clone()).
    it("preserves the original JSON body on replay", async () => {
      const { requests, session } = mockSession((req) => {
        if (req.url.endsWith("/auth/refresh"))
          return json({ success: true, access_token: "access-2", refresh_token: "refresh-2" });
        return json(
          { success: true, data: [] },
          req.headers.get("Authorization") === "Bearer access-1" ? { status: 401 } : {},
        );
      });

      await session.client.search.hybrid("kb-1", { query_text: "admission", match_count: 5 });

      // requests[0] = original (401), requests[1] = /auth/refresh, requests[2] = replay (200)
      const original = await requests[0]?.json();
      const replay = await requests[2]?.json();
      expect(replay).toEqual(original);
    });
  });

  describe("WeKnoraSession Workspace context", () => {
    it("switches to a distinct verified client with immutable workspace context", async () => {
      const { requests, session, tokenStore } = mockSession((request) => {
        if (request.url.endsWith("/auth/switch-tenant")) return json(LOGIN_RESPONSE);
        if (request.url.endsWith("/auth/me"))
          return json({
            success: true,
            data: { tenant: { id: 7 }, memberships: [{ tenant_id: 7, role: "owner" }] },
          });
        return json({ success: true, data: [] });
      });

      const scoped = await session.switchWorkspace(7, "refresh-1");
      await scoped.knowledgeBases.list();

      expect(scoped).not.toBe(session.client);
      expect(tokenStore.access).toBe("access-2");
      expect(tokenStore.refresh).toBe("refresh-2");
      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/auth/switch-tenant");
      expect(requests[2]?.headers.get("X-Tenant-ID")).toBe("7");
    });

    it("clears tokens when switch response lacks tokens or identity verification fails", async () => {
      const missingTokens = mockSession((request) =>
        request.url.endsWith("/auth/switch-tenant")
          ? json({ success: true })
          : json({ success: true }),
      );
      await expect(missingTokens.session.switchWorkspace(7)).rejects.toEqual(
        new WeKnoraAuthError("Workspace switch did not return tokens"),
      );
      expect(missingTokens.tokenStore.cleared).toBe(true);

      const mismatch = mockSession((request) => {
        if (request.url.endsWith("/auth/switch-tenant")) return json(LOGIN_RESPONSE);
        return json({
          success: true,
          data: { tenant: { id: 8 }, memberships: [{ tenant_id: 8 }] },
        });
      });
      await expect(mismatch.session.switchWorkspace(7)).rejects.toEqual(
        new WeKnoraWorkspaceMismatchError("Workspace switch verification failed: 7"),
      );
      expect(mismatch.tokenStore.cleared).toBe(true);
    });
  });
});
