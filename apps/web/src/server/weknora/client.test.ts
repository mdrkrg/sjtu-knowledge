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
  vi.unstubAllEnvs();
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

  it("lists only owned knowledge bases and validates workspace IDs", async () => {
    vi.stubEnv("WEKNORA_KB_EMBEDDING_MODEL_ID", undefined);
    vi.stubEnv("WEKNORA_KB_SUMMARY_MODEL_ID", undefined);
    expect(() => createService({} as never, 0, async () => ({}) as never)).toThrow(
      "workspaceId must be a positive safe integer",
    );
    const service = createService(
      {
        knowledgeBases: {
          list: vi.fn(async () => [
            { id: "kb-a", name: "A", tenant_id: 1 },
            { id: "kb-b", name: "B", tenant_id: 2 },
          ]),
        },
      } as never,
      1,
      async () => ({}) as never,
    );
    await expect(service.listKnowledgeBases()).resolves.toEqual([
      expect.objectContaining({ id: "kb-a", name: "A", tenant_id: 1 }),
    ]);
  });

  it("creates, updates, pins, and deletes owned knowledge bases", async () => {
    vi.stubEnv("WEKNORA_KB_EMBEDDING_MODEL_ID", " emb-1 ");
    vi.stubEnv("WEKNORA_KB_SUMMARY_MODEL_ID", " sum-1 ");
    const knowledgeBases = {
      get: vi.fn(async () => ({ id: "kb-a", name: "A", tenant_id: 1 })),
      create: vi.fn(async () => ({ id: "kb-new", name: "New", tenant_id: 1 })),
      update: vi.fn(async () => ({ id: "kb-a", name: "Updated", tenant_id: 1 })),
      togglePin: vi.fn(async () => ({ id: "kb-a", name: "A", tenant_id: 1, is_pinned: true })),
      delete: vi.fn(async () => undefined),
    };
    const service = createService(
      { knowledgeBases } as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role: "owner" }] }) as never,
    );

    await expect(service.createKnowledgeBase({ name: "New" })).resolves.toMatchObject({
      id: "kb-new",
    });
    expect(knowledgeBases.create).toHaveBeenCalledWith({
      name: "New",
      embedding_model_id: "emb-1",
      summary_model_id: "sum-1",
    });
    await service.createKnowledgeBase({ name: "FAQ", type: "faq", description: "Help" });
    expect(knowledgeBases.create).toHaveBeenLastCalledWith({
      name: "FAQ",
      type: "faq",
      description: "Help",
      embedding_model_id: "emb-1",
      summary_model_id: "sum-1",
    });
    await expect(service.updateKnowledgeBase("kb-a", { name: "Updated" })).resolves.toMatchObject({
      name: "Updated",
    });
    await expect(service.toggleKnowledgeBasePin("kb-a")).resolves.toMatchObject({
      is_pinned: true,
    });
    await service.deleteKnowledgeBase("kb-a");
    expect(knowledgeBases.delete).toHaveBeenCalledWith("kb-a");
  });

  it("rejects foreign knowledge-base ownership responses", async () => {
    vi.stubEnv("WEKNORA_KB_EMBEDDING_MODEL_ID", "emb-1");
    vi.stubEnv("WEKNORA_KB_SUMMARY_MODEL_ID", "sum-1");
    const service = createService(
      {
        knowledgeBases: {
          get: vi.fn(async () => ({ id: "kb-a", tenant_id: 2 })),
          create: vi.fn(async () => ({ id: "foreign", name: "Foreign", tenant_id: 2 })),
        },
      } as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role: "owner" }] }) as never,
    );
    await expect(service.getKnowledgeBase("kb-a")).rejects.toThrow("Knowledge base not found");
    await expect(service.createKnowledgeBase({ name: "Foreign" })).rejects.toThrow(
      "Invalid WeKnora knowledge base ownership response",
    );
  });

  it("fails before creating a knowledge base when either model ID is missing or blank", async () => {
    const create = vi.fn();
    const service = createService(
      { knowledgeBases: { create } } as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role: "owner" }] }) as never,
    );
    for (const name of ["WEKNORA_KB_EMBEDDING_MODEL_ID", "WEKNORA_KB_SUMMARY_MODEL_ID"]) {
      for (const value of [undefined, "", "  "]) {
        vi.stubEnv("WEKNORA_KB_EMBEDDING_MODEL_ID", "emb-1");
        vi.stubEnv("WEKNORA_KB_SUMMARY_MODEL_ID", "sum-1");
        vi.stubEnv(name, value);
        await expect(service.createKnowledgeBase({ name: "New" })).rejects.toThrow(
          `${name} must be configured`,
        );
      }
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects invalid mutation ownership responses", async () => {
    const knowledgeBases = {
      get: vi.fn(async () => ({ id: "kb-a", tenant_id: 1 })),
      update: vi.fn(async () => ({ id: "other", name: "Updated", tenant_id: 1 })),
      togglePin: vi.fn(async () => ({ id: "kb-a", name: "A", tenant_id: 1 })),
    };
    const service = createService(
      { knowledgeBases } as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role: "owner" }] }) as never,
    );
    await expect(service.updateKnowledgeBase("kb-a", { name: "Updated" })).rejects.toThrow(
      "Invalid WeKnora knowledge base ownership response",
    );
    await expect(service.toggleKnowledgeBasePin("kb-a")).rejects.toThrow(
      "Invalid WeKnora knowledge base ownership response",
    );
  });

  it("rejects foreign uploads and documents", async () => {
    const foreign = { ...knowledge, tenant_id: 2 };
    const service = createService(
      {
        knowledgeBases: { get: vi.fn(async () => ({ id: "kb-a", tenant_id: 1 })) },
        knowledge: {
          upload: vi.fn(async () => foreign),
          get: vi.fn(async () => foreign),
          delete: vi.fn(),
        },
      } as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role: "contributor" }] }) as never,
    );
    await expect(service.uploadKnowledgeFile("kb-a", file)).rejects.toThrow(
      "Invalid WeKnora upload ownership response",
    );
    await expect(service.deleteKnowledgeFile("kb-a", "doc-a")).rejects.toThrow(
      "Document not found: doc-a",
    );
    await expect(service.getKnowledgeFileStatus("kb-a", "doc-a")).rejects.toThrow(
      "Document not found: doc-a",
    );
  });

  it("returns base file status when processing spans are unavailable", async () => {
    const service = createService(
      {
        knowledgeBases: { get: vi.fn(async () => ({ id: "kb-a", tenant_id: 1 })) },
        knowledge: {
          get: vi.fn(async () => knowledge),
          getSpans: vi.fn(async () => {
            throw new Error("spans unavailable");
          }),
        },
      } as never,
      1,
      async () => ({}) as never,
    );
    await expect(service.getKnowledgeFileStatus("kb-a", "doc-a")).resolves.toMatchObject({
      id: "doc-a",
      parseStatus: "processing",
    });
  });
  it("deletes only files owned by the selected knowledge base", async () => {
    const remove = vi.fn(async () => undefined);
    const service = createService(
      {
        knowledgeBases: { get: vi.fn(async () => ({ id: "kb-a", tenant_id: 1 })) },
        knowledge: { get: vi.fn(async () => knowledge), delete: remove },
      } as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role: "contributor" }] }) as never,
    );
    await service.deleteKnowledgeFile("kb-a", "doc-a");
    expect(remove).toHaveBeenCalledWith("doc-a");
  });
  it("reparses only files owned by the selected knowledge base", async () => {
    const reparse = vi.fn(async () => ({ ...knowledge, parse_status: "pending" }));
    const service = createService(
      {
        knowledgeBases: { get: vi.fn(async () => ({ id: "kb-a", tenant_id: 1 })) },
        knowledge: { get: vi.fn(async () => knowledge), reparse },
      } as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role: "contributor" }] }) as never,
    );
    await expect(service.reparseKnowledgeFile("kb-a", "doc-a")).resolves.toMatchObject({
      id: "doc-a",
      parseStatus: "pending",
    });
    expect(reparse).toHaveBeenCalledWith("doc-a");
  });
});

describe("workspace card write authorization", () => {
  // Spec 2.2 and AC-1: current write roles may mutate shared workspace cards.
  it.each(["owner", "admin", "contributor"] as const)("allows %s card writes", async (role) => {
    const service = createService(
      {} as never,
      1,
      async () => ({ memberships: [{ tenant_id: 1, role }] }) as never,
    );

    await expect(service.requireWriteAccess()).resolves.toBeUndefined();
  });

  // Spec 2.2 and AC-1: read-only and unknown roles cannot mutate shared workspace cards.
  it.each(["viewer", "unknown", undefined] as const)("rejects %s card writes", async (role) => {
    const service = createService(
      {} as never,
      1,
      async () => ({ memberships: role ? [{ tenant_id: 1, role }] : [] }) as never,
    );

    await expect(service.requireWriteAccess()).rejects.toMatchObject({
      code: "WORKSPACE_FORBIDDEN",
      status: 403,
    });
  });
});
