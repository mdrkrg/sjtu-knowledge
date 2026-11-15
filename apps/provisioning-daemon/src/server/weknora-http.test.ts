import { afterEach, describe, expect, it, vi } from "vitest";
import { runDlqReplay } from "../dlq/replay.ts";
import { runProvisionPending } from "../pipeline/provision.ts";
import { makeDeps, makeGrant, makeToken } from "../test/fakes.ts";
import { HttpWeKnoraGateway } from "./weknora-http.ts";

const BASE = "https://weknora.test";

let captured: Request[] = [];
let bodies: string[] = [];

/**
 * Stub fetch, capturing the request while its body is still readable. A body
 * array is a response queue: one response per call, the last one repeating.
 */
function mockFetch(body: unknown | unknown[], status = 200): void {
  const responses = Array.isArray(body) ? body : [body];
  captured = [];
  bodies = [];
  let index = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      bodies.push(await request.text());
      captured.push(request);
      const next = responses[Math.min(index++, responses.length - 1)];
      return new Response(JSON.stringify(next), { status });
    }),
  );
}

function capturedRequest(): Request {
  return captured[0]!;
}

function capturedBody(): unknown {
  return JSON.parse(bodies[0] ?? "null");
}

function makeGateway(
  models: Partial<{ embeddingModelId: string; summaryModelId: string }> = {},
): HttpWeKnoraGateway {
  return new HttpWeKnoraGateway({
    baseUrl: BASE,
    settings: {
      platformApiKey: "platform-key",
      embeddingModelId: "emb-1",
      summaryModelId: "sum-1",
      ...models,
    },
  });
}

describe("HttpWeKnoraGateway", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates a tenant without a tenant header or KB model configuration", async () => {
    mockFetch({ success: true, data: { id: 9, name: "course-101" } });
    const tenant = await makeGateway({ embeddingModelId: "", summaryModelId: "" }).createTenant(
      "course-101",
    );
    expect(tenant).toEqual({ id: "9" });
    const request = capturedRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BASE}/api/v1/tenants`);
    expect(request.headers.get("X-API-Key")).toBe("platform-key");
    expect(request.headers.has("X-Tenant-ID")).toBe(false);
    expect(capturedBody()).toEqual({ name: "course-101" });
  });

  it("finds a tenant by exact name through the search endpoint", async () => {
    mockFetch({
      success: true,
      data: {
        items: [
          { id: 8, name: "course-100" },
          { id: 9, name: "course-101" },
        ],
        total: 2,
        page: 1,
        page_size: 100,
      },
    });
    const tenant = await makeGateway().findTenantByName("course-101");
    expect(tenant).toEqual({ id: "9" });
    const request = capturedRequest();
    expect(request.method).toBe("GET");
    expect(request.url).toBe(
      `${BASE}/api/v1/tenants/search?keyword=course-101&page=1&page_size=100`,
    );
    expect(request.headers.get("X-API-Key")).toBe("platform-key");
    expect(request.headers.has("X-Tenant-ID")).toBe(false);
  });

  it("returns null when no tenant name matches exactly", async () => {
    mockFetch({
      success: true,
      data: {
        items: [{ id: 9, name: "course-101-other" }],
        total: 1,
        page: 1,
        page_size: 100,
      },
    });
    await expect(makeGateway().findTenantByName("course-101")).resolves.toBeNull();
  });

  it("pages tenant search until the exact name is found", async () => {
    const pages = [
      { items: [{ id: 8, name: "course-100" }], total: 2, page: 1, page_size: 1 },
      { items: [{ id: 9, name: "course-101" }], total: 2, page: 2, page_size: 1 },
    ];
    mockFetch(pages.map((page) => ({ success: true, data: page })));

    await expect(makeGateway().findTenantByName("course-101")).resolves.toEqual({ id: "9" });
    expect(captured.map((request) => new URL(request.url).searchParams.get("page"))).toEqual([
      "1",
      "2",
    ]);
  });

  it("propagates tenant search failures", async () => {
    mockFetch({ success: false, message: "forbidden" }, 403);
    await expect(makeGateway().findTenantByName("course-101")).rejects.toMatchObject({
      name: "WeKnoraApiError",
      status: 403,
    });
  });

  it("deletes the tenant", async () => {
    mockFetch({ success: true });
    await expect(makeGateway().deleteTenant("9")).resolves.toBeUndefined();
    const request = capturedRequest();
    expect(request.method).toBe("DELETE");
    expect(request.url).toBe(`${BASE}/api/v1/tenants/9`);
  });

  it("treats deleting a missing tenant as converged", async () => {
    mockFetch({ success: false }, 404);
    await expect(makeGateway().deleteTenant("9")).resolves.toBeUndefined();
  });

  it("propagates tenant deletion failures other than 404", async () => {
    mockFetch({ success: false }, 500);
    await expect(makeGateway().deleteTenant("9")).rejects.toMatchObject({
      name: "WeKnoraApiError",
      status: 500,
    });
  });

  it("finds a knowledge base by exact name inside the tenant", async () => {
    mockFetch({
      success: true,
      data: [
        { id: "kb-1", name: "course-100", tenant_id: 9 },
        {
          id: "kb-2",
          name: "course-101",
          tenant_id: 9,
          embedding_model_id: "other-emb",
          summary_model_id: "other-sum",
        },
      ],
    });
    const kb = await makeGateway({
      embeddingModelId: "",
      summaryModelId: "",
    }).findKnowledgeBaseByName("9", "course-101");
    expect(kb).toEqual({ id: "kb-2" });
    const request = capturedRequest();
    expect(request.method).toBe("GET");
    expect(request.url).toBe(`${BASE}/api/v1/knowledge-bases`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");

    mockFetch({ success: true, data: [{ id: "kb-1", name: "course-100", tenant_id: 9 }] });
    await expect(makeGateway().findKnowledgeBaseByName("9", "course-101")).resolves.toBeNull();
  });

  it("finds a datasource by exact name inside the knowledge base", async () => {
    mockFetch({
      success: true,
      data: [
        { id: "ds-1", name: "course-100", knowledge_base_id: "kb-1" },
        { id: "ds-2", name: "course-101", knowledge_base_id: "kb-1" },
      ],
    });
    const ds = await makeGateway().findDataSourceByName("9", "kb-1", "course-101");
    expect(ds).toEqual({ id: "ds-2" });
    const request = capturedRequest();
    expect(request.method).toBe("GET");
    expect(request.url).toBe(`${BASE}/api/v1/datasource?kb_id=kb-1`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");

    mockFetch({ success: true, data: [] });
    await expect(makeGateway().findDataSourceByName("9", "kb-1", "course-101")).resolves.toBeNull();
  });

  it("pre-creates users through the system endpoint and resolves duplicates idempotently", async () => {
    mockFetch({ user: { id: "u-9" } });
    expect(await makeGateway().ensureUser("t@sjtu.edu.cn", "t")).toEqual({ userId: "u-9" });
    expect(capturedRequest().url).toBe(`${BASE}/api/v1/system/admin/users/create`);

    // A duplicate identity resolves with 200 and the existing user.
    mockFetch({ user: { id: "u-9" } });
    await expect(makeGateway().ensureUser("t@sjtu.edu.cn", "t")).resolves.toEqual({
      userId: "u-9",
    });
  });

  it("propagates user creation failures other than idempotent duplicates", async () => {
    mockFetch({ success: false, message: "password too weak" }, 400);
    await expect(makeGateway().ensureUser("t@sjtu.edu.cn", "t")).rejects.toMatchObject({
      status: 400,
    });
  });

  it("propagates partial identity conflicts as hard 409 failures", async () => {
    mockFetch({ error: "email and username refer to conflicting existing identities" }, 409);
    await expect(makeGateway().ensureUser("t@sjtu.edu.cn", "t")).rejects.toMatchObject({
      status: 409,
      message: "email and username refer to conflicting existing identities",
    });
  });

  it("propagates non-duplicate user creation failures", async () => {
    mockFetch({ success: false, message: "forbidden" }, 403);
    await expect(makeGateway().ensureUser("t@sjtu.edu.cn", "t")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("adds a member with the tenant header and maps the user id", async () => {
    mockFetch({
      success: true,
      data: { user_id: "u-7", email: "t@sjtu.edu.cn", role: "admin" },
    });
    const member = await makeGateway().addMember("9", { email: "t@sjtu.edu.cn", role: "admin" });
    expect(member).toEqual({ userId: "u-7" });
    const request = capturedRequest();
    expect(request.url).toBe(`${BASE}/api/v1/tenants/9/members`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
  });

  it("lists and removes members", async () => {
    mockFetch({
      success: true,
      data: {
        members: [{ user_id: "u-7", email: "t@sjtu.edu.cn", role: "admin" }],
        total: 1,
        page: 1,
        page_size: 1,
      },
    });
    const members = await makeGateway().listMembers("9");
    expect(members).toEqual([{ userId: "u-7", email: "t@sjtu.edu.cn", role: "admin" }]);

    mockFetch({ success: true, data: null });
    await makeGateway().removeMember("9", "u-7");
    const request = capturedRequest();
    expect(request.method).toBe("DELETE");
    expect(request.url).toBe(`${BASE}/api/v1/tenants/9/members/u-7`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
  });

  it("creates a knowledge base scoped to the tenant", async () => {
    mockFetch({ success: true, data: { id: "kb-1", name: "course-101" } });
    const kb = await makeGateway({
      embeddingModelId: " emb-1 ",
      summaryModelId: " sum-1 ",
    }).createKnowledgeBase("9", "course-101");
    expect(kb).toEqual({ id: "kb-1" });
    const request = capturedRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BASE}/api/v1/knowledge-bases`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
    expect(capturedBody()).toEqual({
      name: "course-101",
      embedding_model_id: "emb-1",
      summary_model_id: "sum-1",
    });
  });

  it.each([
    ["embeddingModelId", "WEKNORA_KB_EMBEDDING_MODEL_ID"],
    ["summaryModelId", "WEKNORA_KB_SUMMARY_MODEL_ID"],
  ] as const)("records missing %s in the course DLQ and recovers after configuration", async (key, envName) => {
    mockFetch({ success: true, data: { id: "kb-1" } });
    const deps = makeDeps();
    deps.grants.grants = [
      makeGrant({ tenantId: "9" }),
      makeGrant({ courseId: 102, tenantId: "10", kbId: "existing-kb" }),
    ];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    for (const id of [101, 102]) deps.canvas.courses.set(id, { id, workflowState: "available" });
    const missing = makeGateway({ [key]: "  " });
    const create = vi
      .spyOn(deps.weknora, "createKnowledgeBase")
      .mockImplementation(missing.createKnowledgeBase.bind(missing));

    await expect(runProvisionPending(deps)).resolves.toBeUndefined();

    expect(captured).toHaveLength(0);
    expect(deps.grants.grants[0]).toMatchObject({
      status: "error",
      tenantId: "9",
      kbId: null,
      lastSyncError: expect.stringContaining(envName),
    });
    expect(deps.dlq.entries).toEqual([
      expect.objectContaining({
        courseId: 101,
        operation: "create_knowledge_base",
        error: expect.stringContaining(envName),
      }),
    ]);
    expect(deps.grants.grants[1].status).toBe("active");

    // Simulate restart with corrected configuration; keep persisted progress and DLQ.
    const configured = makeGateway();
    create.mockImplementation(configured.createKnowledgeBase.bind(configured));
    await runDlqReplay(deps, { baseBackoffMs: 60_000, maxRetries: 3 });

    expect(deps.grants.grants[0]).toMatchObject({
      status: "active",
      tenantId: "9",
      kbId: "kb-1",
      lastSyncError: null,
    });
    expect(deps.dlq.entries).toEqual([]);
    expect(captured).toHaveLength(1);
    expect(capturedBody()).toEqual({
      name: "course-101",
      embedding_model_id: "emb-1",
      summary_model_id: "sum-1",
    });
  });

  it.each(["", "  "])("rejects blank model IDs before making a request: %j", async (value) => {
    mockFetch({ success: true, data: { id: "kb-1" } });
    for (const [key, envName] of [
      ["embeddingModelId", "WEKNORA_KB_EMBEDDING_MODEL_ID"],
      ["summaryModelId", "WEKNORA_KB_SUMMARY_MODEL_ID"],
    ] as const) {
      await expect(
        makeGateway({ [key]: value }).createKnowledgeBase("9", "course-101"),
      ).rejects.toThrow(envName);
    }
    expect(captured).toHaveLength(0);
  });

  it("rejects an incomplete orphan", async () => {
    const gateway = makeGateway();
    mockFetch({
      success: true,
      data: [{ id: "kb-1", name: "course-101", embedding_model_id: "emb", summary_model_id: "  " }],
    });
    await expect(gateway.findKnowledgeBaseByName("9", "course-101")).rejects.toThrow(
      "set its embedding_model_id and summary_model_id",
    );
    expect(captured).toHaveLength(1);
  });

  it("deletes a knowledge base scoped to the tenant", async () => {
    mockFetch({ success: true });
    await expect(makeGateway().deleteKnowledgeBase("9", "kb-1")).resolves.toBeUndefined();
    const request = capturedRequest();
    expect(request.method).toBe("DELETE");
    expect(request.url).toBe(`${BASE}/api/v1/knowledge-bases/kb-1`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
  });

  it("treats deleting a missing knowledge base as converged", async () => {
    mockFetch({ success: false }, 404);
    await expect(makeGateway().deleteKnowledgeBase("9", "kb-1")).resolves.toBeUndefined();
  });

  it("propagates knowledge base deletion failures other than 404", async () => {
    mockFetch({ success: false }, 500);
    await expect(makeGateway().deleteKnowledgeBase("9", "kb-1")).rejects.toMatchObject({
      name: "WeKnoraApiError",
      status: 500,
    });
  });

  it("creates a canvas datasource with the documented body", async () => {
    mockFetch({ success: true, data: { id: "ds-1", name: "course-101" } });
    const ds = await makeGateway().createDataSource("9", {
      type: "canvas",
      name: "course-101",
      knowledgeBaseId: "kb-1",
      resourceIds: ["course:101"],
      syncSchedule: "0 0 */6 * * *",
      syncMode: "incremental",
      syncDeletions: true,
    });
    expect(ds).toEqual({ id: "ds-1" });
    const request = capturedRequest();
    expect(request.url).toBe(`${BASE}/api/v1/datasource`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
    expect(capturedBody()).toEqual({
      type: "canvas",
      name: "course-101",
      knowledge_base_id: "kb-1",
      config: { resource_ids: ["course:101"] },
      sync_mode: "incremental",
      sync_schedule: "0 0 */6 * * *",
      sync_deletions: true,
    });
  });

  it("pushes credentials, triggers syncs, and pauses or resumes datasources", async () => {
    const gateway = makeGateway();

    mockFetch({ success: true, data: null });
    await gateway.putCredentials("9", "ds-1", { access_token: "a", refresh_token: "r" });
    let request = capturedRequest();
    expect(request.method).toBe("PUT");
    expect(request.url).toBe(`${BASE}/api/v1/datasource/ds-1/credentials`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
    expect(capturedBody()).toEqual({
      credentials: { access_token: "a", refresh_token: "r" },
    });

    mockFetch({ success: true, data: { id: "log-1", status: "running" } });
    await gateway.triggerSync("9", "ds-1");
    request = capturedRequest();
    expect(request.url).toBe(`${BASE}/api/v1/datasource/ds-1/sync`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");

    mockFetch({ success: true, data: null });
    await gateway.pauseDataSource("9", "ds-1");
    expect(capturedRequest().url).toBe(`${BASE}/api/v1/datasource/ds-1/pause`);

    mockFetch({ success: true, data: null });
    await gateway.resumeDataSource("9", "ds-1");
    expect(capturedRequest().url).toBe(`${BASE}/api/v1/datasource/ds-1/resume`);

    mockFetch({ success: true, data: null });
    await gateway.clearCredentials("9", "ds-1");
    request = capturedRequest();
    expect(request.method).toBe("DELETE");
    expect(request.url).toBe(`${BASE}/api/v1/datasource/ds-1/credentials/credentials`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
  });

  it("treats clearing credentials of a missing datasource as done and propagates other errors", async () => {
    mockFetch({ success: false, message: "data source not found" }, 404);
    await expect(makeGateway().clearCredentials("9", "ds-ghost")).resolves.toBeUndefined();

    mockFetch({ success: false, message: "forbidden" }, 403);
    await expect(makeGateway().clearCredentials("9", "ds-1")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("keeps the credentials write pending for up to 120 seconds", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise(() => {})),
      );
      const gateway = makeGateway();
      const outcome = gateway
        .putCredentials("9", "ds-1", { access_token: "a", refresh_token: "r" })
        .then(
          () => "resolved",
          (error: unknown) => error,
        );

      await vi.advanceTimersByTimeAsync(119_000);
      expect(await Promise.race([outcome, Promise.resolve("pending")])).toBe("pending");
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(outcome).resolves.toMatchObject({ name: "TimeoutError" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("maps sync logs and normalizes empty error messages", async () => {
    mockFetch({
      success: true,
      data: [
        {
          status: "failed",
          error_message: "invalid access token",
          started_at: "2026-08-21T01:00:00Z",
          finished_at: "2026-08-21T01:05:00Z",
        },
        {
          status: "success",
          error_message: "",
          started_at: "2026-08-21T02:00:00Z",
          finished_at: "2026-08-21T02:05:00Z",
        },
        {
          status: "running",
          error_message: null,
          started_at: "2026-08-21T03:00:00Z",
          finished_at: null,
        },
      ],
    });
    const logs = await makeGateway().listSyncLogs("9", "ds-1", 3);
    expect(logs).toEqual([
      {
        status: "failed",
        errorMessage: "invalid access token",
        startedAt: new Date("2026-08-21T01:00:00Z"),
        finishedAt: new Date("2026-08-21T01:05:00Z"),
      },
      {
        status: "success",
        errorMessage: null,
        startedAt: new Date("2026-08-21T02:00:00Z"),
        finishedAt: new Date("2026-08-21T02:05:00Z"),
      },
      {
        status: "running",
        errorMessage: null,
        startedAt: new Date("2026-08-21T03:00:00Z"),
        finishedAt: null,
      },
    ]);
    const request = capturedRequest();
    expect(request.url).toBe(`${BASE}/api/v1/datasource/ds-1/logs?limit=3`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
  });
});
