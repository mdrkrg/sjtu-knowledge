import { afterEach, describe, expect, it, vi } from "vitest";

const loginResponse = {
  success: true,
  memberships: [],
  token: "access-1",
  refresh_token: "refresh-1",
};

const configure = (): void => {
  process.env.WEKNORA_BASE_URL = "https://weknora.test";
  process.env.WEKNORA_EMAIL = "alice@example.com";
  process.env.WEKNORA_PASSWORD = "pw";
};

const json = (data: unknown, init?: ResponseInit): Response =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  delete process.env.WEKNORA_BASE_URL;
  delete process.env.WEKNORA_EMAIL;
  delete process.env.WEKNORA_PASSWORD;
});

describe("getConfiguredWeKnoraService", () => {
  it("logs in once for concurrent callers and uses its bearer token", async () => {
    configure();
    const requests: Request[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request.clone());
      if (request.url.endsWith("/auth/login")) return json(loginResponse);
      return json({ success: true, data: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getConfiguredWeKnoraService } = await import("./client");

    const [first, second] = await Promise.all([
      getConfiguredWeKnoraService(),
      getConfiguredWeKnoraService(),
    ]);
    await first.client.knowledgeBases.list();

    expect(first).toBe(second);
    const loginRequests = requests.filter(
      (request) => request.url === "https://weknora.test/api/v1/auth/login",
    );
    expect(loginRequests).toHaveLength(1);
    await expect(loginRequests[0]?.json()).resolves.toEqual({
      email: "alice@example.com",
      password: "pw",
    });
    expect(requests[1]?.headers.get("Authorization")).toBe("Bearer access-1");
  });

  it("allows a later getter to retry after login fails", async () => {
    configure();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ success: false, error: "unauthorized" }, { status: 401 }))
      .mockResolvedValueOnce(json(loginResponse));
    vi.stubGlobal("fetch", fetchMock);
    const { getConfiguredWeKnoraService } = await import("./client");

    await expect(getConfiguredWeKnoraService()).rejects.toThrow();
    await expect(getConfiguredWeKnoraService()).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("requires every configured credential", async () => {
    const { getConfiguredWeKnoraService } = await import("./client");

    await expect(getConfiguredWeKnoraService()).rejects.toThrow(
      "WEKNORA_BASE_URL, WEKNORA_EMAIL, and WEKNORA_PASSWORD must be configured",
    );
  });
  it("keeps concurrent workspace clients bound to their own tenant header", async () => {
    configure();
    const requests: Request[] = [];
    let memberships = [1, 2].map((tenantId) => ({
      tenant_id: tenantId,
      tenant_name: `Workspace ${tenantId}`,
      role: "member",
    }));
    const currentUser = (tenantId: number | null) => ({
      success: true,
      data: {
        user: {
          id: "user-1",
          username: "alice",
          email: "alice@example.com",
          tenant_id: tenantId ?? 1,
          is_active: true,
          can_access_all_tenants: false,
          is_system_admin: false,
          avatar: "",
          preferences: {},
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
        tenant:
          tenantId === null
            ? null
            : {
                id: tenantId,
                name: `Workspace ${tenantId}`,
                description: "",
                status: "active",
                business: "",
                storage_quota: 0,
                storage_used: 0,
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:00:00Z",
              },
        memberships,
        tenant_required: false,
        capabilities: { can_create_tenant: false },
      },
    });
    let loginCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request.clone());
      const tenantHeader = request.headers.get("X-Tenant-ID");
      if (request.url.endsWith("/auth/login")) {
        loginCount += 1;
        return json({
          ...loginResponse,
          memberships,
          token: `access-${loginCount}`,
          refresh_token: `refresh-${loginCount}`,
        });
      }
      if (request.url.endsWith("/auth/me"))
        return json(currentUser(tenantHeader === null ? null : Number(tenantHeader)));
      if (request.url.endsWith("/auth/switch-tenant"))
        return json({
          ...loginResponse,
          memberships,
          token: "switched",
          refresh_token: "switched",
        });
      if (request.url.endsWith("/knowledge-bases")) return json({ success: true, data: [] });
      throw new Error(`Unexpected request: ${request.url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { getWorkspaceService } = await import("./client");

    const [workspace1, workspace2] = await Promise.all([
      getWorkspaceService(1),
      getWorkspaceService(2),
    ]);
    await Promise.all([
      workspace1.client.knowledgeBases.list(),
      workspace2.client.knowledgeBases.list(),
    ]);

    const businessRequests = requests.filter((request) => request.url.endsWith("/knowledge-bases"));
    expect(businessRequests.map((request) => request.headers.get("X-Tenant-ID"))).toEqual([
      "1",
      "2",
    ]);

    memberships = [];
    await expect(getWorkspaceService(1)).rejects.toThrow("Workspace not found: 1");
  });
});
