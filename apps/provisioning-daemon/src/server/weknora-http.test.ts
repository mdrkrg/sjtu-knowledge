import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpWeKnoraGateway } from "./weknora-http.ts";

const BASE = "https://weknora.test";

let captured: Request[] = [];
let bodies: string[] = [];

/** Stub fetch, capturing the request while its body is still readable. */
function mockFetch(body: unknown, status = 200): void {
  captured = [];
  bodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      bodies.push(await request.text());
      captured.push(request);
      return new Response(JSON.stringify(body), { status });
    }),
  );
}

function capturedRequest(): Request {
  return captured[0]!;
}

function capturedBody(): unknown {
  return JSON.parse(bodies[0] ?? "null");
}

function makeGateway(): HttpWeKnoraGateway {
  return new HttpWeKnoraGateway({ baseUrl: BASE, platformApiKey: "platform-key" });
}

describe("HttpWeKnoraGateway", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates a tenant without a tenant header", async () => {
    mockFetch({ success: true, data: { id: 9, name: "course-101" } });
    const tenant = await makeGateway().createTenant("course-101");
    expect(tenant).toEqual({ id: "9" });
    const request = capturedRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BASE}/api/v1/tenants`);
    expect(request.headers.get("X-API-Key")).toBe("platform-key");
    expect(request.headers.has("X-Tenant-ID")).toBe(false);
    expect(capturedBody()).toEqual({ name: "course-101" });
  });

  it("pre-creates users through the system endpoint and resolves duplicates idempotently", async () => {
    mockFetch({ user: { id: "u-9" } });
    expect(await makeGateway().ensureUser("t@sjtu.edu.cn", "t")).toEqual({ userId: "u-9" });
    expect(capturedRequest().url).toBe(`${BASE}/api/v1/system/admin/users/create`);

    // A duplicate identity resolves with 200 and the existing user.
    mockFetch({ user: { id: "u-9" }, idempotent: true });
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
    mockFetch({ message: "email and username refer to conflicting existing identities" }, 409);
    await expect(makeGateway().ensureUser("t@sjtu.edu.cn", "t")).rejects.toMatchObject({
      status: 409,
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
    const kb = await makeGateway().createKnowledgeBase("9", "course-101");
    expect(kb).toEqual({ id: "kb-1" });
    const request = capturedRequest();
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${BASE}/api/v1/knowledge-bases`);
    expect(request.headers.get("X-Tenant-ID")).toBe("9");
    expect(capturedBody()).toEqual({ name: "course-101" });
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
      syncSchedule: "0 */6 * * *",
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
      sync_schedule: "0 */6 * * *",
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

  it("pushes an lti binding with the registration reference", async () => {
    mockFetch({
      authority: "sis:https://canvas.test",
      external_uid: "1001",
      user_id: "u-9",
      resolved_via: "existing",
    });

    await makeGateway().pushLtiBinding(1, "1001", "u-9");

    expect(capturedRequest().url).toBe(`${BASE}/api/v1/lti/bindings`);
    expect(capturedRequest().method).toBe("POST");
    expect(capturedBody()).toEqual({ registration_id: 1, external_uid: "1001", user_id: "u-9" });
  });

  it("marks deterministic lti binding rejections as permanent", async () => {
    mockFetch({ error: "unknown user" }, 400);
    await expect(makeGateway().pushLtiBinding(1, "1001", "u-9")).rejects.toMatchObject({
      name: "WeKnoraBindingError",
      permanent: true,
    });

    mockFetch({ error: "user has no workspace" }, 422);
    await expect(makeGateway().pushLtiBinding(1, "1001", "u-9")).rejects.toMatchObject({
      permanent: true,
    });
  });

  it("leaves server errors transient so the next sweep retries", async () => {
    mockFetch({ error: "server error" }, 500);
    await expect(makeGateway().pushLtiBinding(1, "1001", "u-9")).rejects.toMatchObject({
      name: "WeKnoraApiError",
      status: 500,
    });
  });
});
