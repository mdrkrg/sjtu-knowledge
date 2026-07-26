import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createService,
  getWorkspaceDirectoryForPrincipal,
  getWorkspaceServiceForPrincipal,
} from "./client";

const configure = (): void => {
  process.env.WEKNORA_BASE_URL = "https://weknora.test";
};

const principal = () => {
  let accessToken = "access-1";
  let refreshToken = "refresh-1";
  return {
    userId: "user-1",
    sessionId: "app-session-1",
    tokenProvider: {
      getAccessToken: async () => accessToken,
      getRefreshToken: async () => refreshToken,
      setTokens: async (access: string, refresh: string) => {
        accessToken = access;
        refreshToken = refresh;
      },
      clear: async () => {
        accessToken = "";
        refreshToken = "";
      },
    },
  };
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
});

describe("request-scoped workspace service", () => {
  it("requires the base URL without falling back to global credentials", async () => {
    await expect(getWorkspaceServiceForPrincipal(principal(), 1)).rejects.toThrow(
      "WEKNORA_BASE_URL must be configured",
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
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      requests.push(request.clone());
      const tenantHeader = request.headers.get("X-Tenant-ID");
      if (request.url.endsWith("/auth/me"))
        return json(currentUser(tenantHeader === null ? null : Number(tenantHeader)));
      if (request.url.endsWith("/auth/switch-tenant"))
        return json({
          success: true,
          memberships,
          token: `access-${tenantHeader}`,
          refresh_token: `refresh-${tenantHeader}`,
        });
      if (request.url.endsWith("/knowledge-bases")) return json({ success: true, data: [] });
      throw new Error(`Unexpected request: ${request.url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const [workspace1, workspace2] = await Promise.all([
      getWorkspaceServiceForPrincipal(principal(), 1),
      getWorkspaceServiceForPrincipal(principal(), 2),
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
    await expect(getWorkspaceServiceForPrincipal(principal(), 1)).rejects.toThrow(
      "Workspace not found: 1",
    );
  });
});
describe("workspace directory", () => {
  it("hydrates every membership when the unscoped tenant endpoint returns only the active tenant", async () => {
    configure();
    const requests: Request[] = [];
    const memberships = [1, 2, 3].map((tenantId) => ({
      tenant_id: tenantId,
      tenant_name: `Workspace ${tenantId}`,
      role: tenantId === 1 ? "owner" : "viewer",
    }));
    const workspace = (id: number) => ({
      id,
      name: `Workspace ${id}`,
      description: "",
      status: "active",
      business: "",
      storage_quota: 0,
      storage_used: 0,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init);
        requests.push(request.clone());
        const path = new URL(request.url).pathname;
        if (path.endsWith("/auth/me"))
          return json({
            success: true,
            data: {
              user: {
                id: "user-1",
                username: "alice",
                email: "alice@example.com",
                tenant_id: 1,
                is_active: true,
                can_access_all_tenants: false,
                is_system_admin: false,
                avatar: "",
                preferences: {},
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:00:00Z",
              },
              tenant: workspace(1),
              memberships,
              tenant_required: false,
              capabilities: { can_create_tenant: false },
            },
          });
        if (path.endsWith("/tenants"))
          return json({ success: true, data: { items: [workspace(1)] } });
        const workspaceId = Number(path.split("/").at(-1));
        if (path.includes("/tenants/") && Number.isSafeInteger(workspaceId))
          return json({ success: true, data: workspace(workspaceId) });
        throw new Error(`Unexpected request: ${request.url}`);
      }),
    );

    const directory = await getWorkspaceDirectoryForPrincipal(principal());

    expect(directory.workspaces.map(({ id }) => id)).toEqual(["1", "2", "3"]);
    expect(
      requests
        .filter((request) => new URL(request.url).pathname.includes("/tenants/"))
        .map((request) => [new URL(request.url).pathname, request.headers.get("X-Tenant-ID")]),
    ).toEqual([
      ["/api/v1/tenants/1", "1"],
      ["/api/v1/tenants/2", "2"],
      ["/api/v1/tenants/3", "3"],
    ]);
  });
});

describe("knowledge-file status service", () => {
  const knowledge = {
    id: "doc-a",
    tenant_id: 1,
    knowledge_base_id: "kb-a",
    type: "file",
    title: "document",
    file_name: "document.txt",
    file_type: "Text",
    file_size: 1,
    parse_status: "processing" as const,
    enable_status: "enabled",
    error_message: "",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    processed_at: null,
  };

  it("checks ownership before requesting spans and tolerates spans failures", async () => {
    const getSpans = vi.fn(async () => {
      throw new Error("upstream spans unavailable");
    });
    const service = createService(
      {
        knowledgeBases: { get: vi.fn(async () => ({ id: "kb-a", tenant_id: 1 })) },
        knowledge: {
          get: vi.fn(async () => ({ ...knowledge, tenant_id: 2 })),
          getSpans,
        },
      } as never,
      1,
      async () => ({}) as never,
    );

    await expect(service.getKnowledgeFileStatus("kb-a", "doc-a")).rejects.toThrow(
      "Document not found",
    );
    expect(getSpans).not.toHaveBeenCalled();
  });

  it("returns camel-case spans metadata and nested children", async () => {
    const service = createService(
      {
        knowledgeBases: { get: vi.fn(async () => ({ id: "kb-a", tenant_id: 1 })) },
        knowledge: {
          get: vi.fn(async () => knowledge),
          getSpans: vi.fn(async () => ({
            current_attempt: 1,
            current_stage: "embedding",
            knowledge_id: "doc-a",
            parse_status: "processing",
            trace: {
              knowledge_id: "doc-a",
              attempt: 1,
              span_id: "root",
              name: "parse",
              kind: "root",
              status: "running",
              children: [
                {
                  knowledge_id: "doc-a",
                  attempt: 1,
                  span_id: "embedding",
                  parent_span_id: "root",
                  name: "embedding",
                  kind: "stage",
                  status: "running",
                  started_at: "2026-01-01T00:00:01Z",
                  finished_at: "2026-01-01T00:00:02Z",
                  duration_ms: 1000,
                  created_at: "2026-01-01T00:00:01Z",
                  updated_at: "2026-01-01T00:00:02Z",
                },
              ],
            },
          })),
        },
      } as never,
      1,
      async () => ({}) as never,
    );

    await expect(service.getKnowledgeFileStatus("kb-a", "doc-a")).resolves.toMatchObject({
      currentAttempt: 1,
      currentStage: "embedding",
      trace: {
        children: [
          {
            parentSpanId: "root",
            spanId: "embedding",
            finishedAt: "2026-01-01T00:00:02Z",
            durationMs: 1000,
            children: [],
          },
        ],
      },
    });
  });
});

describe("knowledge-file upload authorization", () => {
  const file = new File(["notes"], "notes.txt", { type: "text/plain" });
  const knowledge = {
    id: "doc-a",
    tenant_id: 1,
    knowledge_base_id: "kb-a",
    type: "file" as const,
    title: "document",
    file_name: "notes.txt",
    file_type: "Text",
    file_size: 5,
    parse_status: "processing" as const,
    enable_status: "enabled",
    error_message: "",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    processed_at: null,
  };

  it.each(["owner", "admin", "contributor"] as const)("allows %s to upload", async (role) => {
    const getKnowledgeBase = vi.fn(async () => ({ id: "kb-a", tenant_id: 1 }));
    const upload = vi.fn(async () => knowledge);
    const service = createService(
      {
        knowledgeBases: { get: getKnowledgeBase },
        knowledge: { upload },
      } as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role }] }) as never,
    );

    await expect(service.uploadKnowledgeFile("kb-a", file)).resolves.toMatchObject({ id: "doc-a" });
    expect(getKnowledgeBase).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledOnce();
  });

  it.each([
    "viewer",
    "unknown",
    undefined,
  ] as const)("rejects %s before reading the knowledge base", async (role) => {
    const getKnowledgeBase = vi.fn();
    const upload = vi.fn();
    const service = createService(
      {
        knowledgeBases: { get: getKnowledgeBase },
        knowledge: { upload },
      } as never,
      1,
      async () => ({ memberships: role ? [{ tenant_id: 1, role }] : [] }) as never,
    );

    await expect(service.uploadKnowledgeFile("kb-a", file)).rejects.toMatchObject({
      code: "WORKSPACE_FORBIDDEN",
      status: 403,
    });
    expect(getKnowledgeBase).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
  });
});
