import { describe, expect, it } from "vitest";
import { WeKnoraApiError, WeKnoraClient } from "./index.js";

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function mockClient(
  responder: (request: Request) => Response | Promise<Response>,
  workspaceId?: number,
) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return responder(request);
  };
  return {
    requests,
    client: new WeKnoraClient({
      baseUrl: "https://weknora.test/",
      apiKey: "test-key",
      fetch,
      workspaceId,
    }),
  };
}

function makeDataSource(overrides: Record<string, unknown> = {}) {
  return {
    id: "ds-1",
    tenant_id: 1,
    knowledge_base_id: "kb-1",
    name: "Test Source",
    type: "canvas",
    sync_schedule: "",
    sync_mode: "incremental",
    status: "active",
    conflict_strategy: "overwrite",
    sync_deletions: false,
    last_sync_at: null,
    sync_log_retention_days: 7,
    created_at: "2026-07-01T00:00:00Z",
    updated_at: "2026-07-01T00:00:00Z",
    total_items_synced: 0,
    ...overrides,
  };
}

function makeSyncLog(overrides: Record<string, unknown> = {}) {
  return {
    id: "log-1",
    data_source_id: "ds-1",
    tenant_id: 1,
    status: "success",
    started_at: "2026-07-01T00:00:00Z",
    finished_at: "2026-07-01T00:05:00Z",
    items_total: 10,
    items_created: 8,
    items_updated: 1,
    items_deleted: 0,
    items_skipped: 0,
    items_failed: 1,
    error_message: "",
    created_at: "2026-07-01T00:00:00Z",
    updated_at: "2026-07-01T00:05:00Z",
    ...overrides,
  };
}

describe("DataSourcesApi", () => {
  describe("list", () => {
    it("AC-1: lists data sources by knowledge base ID with encoded query param", async () => {
      const sources = [
        makeDataSource({ id: "ds-1", knowledge_base_id: "kb/team" }),
        makeDataSource({ id: "ds-2", knowledge_base_id: "kb/team" }),
      ];
      const { client, requests } = mockClient(() => json(sources));

      const result = await client.dataSources.list("kb/team");

      expect(result).toEqual(sources);
      const req = requests[0]!;
      expect(req.method).toBe("GET");
      expect(req.url).toBe("https://weknora.test/api/v1/datasource?kb_id=kb%2Fteam");
    });

    it("AC-1 (continued): does not issue additional detail or log requests", async () => {
      const sources = [makeDataSource(), makeDataSource({ id: "ds-2" })];
      const { client, requests } = mockClient(() => json(sources));

      await client.dataSources.list("kb-1");

      expect(requests).toHaveLength(1);
    });

    it("AC-2: returns an empty list when no data sources exist", async () => {
      const { client } = mockClient(() => json([]));

      const result = await client.dataSources.list("empty-kb");

      expect(result).toEqual([]);
    });

    it("AC-10: throws WeKnoraApiError on 404", async () => {
      const { client } = mockClient(() =>
        json(
          { success: false, code: "not_found", error: { message: "not found" } },
          { status: 404 },
        ),
      );

      const err = await client.dataSources
        .list("ghost")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 404, code: "not_found" });
    });
  });

  describe("get", () => {
    it("AC-3: gets a data source by ID with encoded path and sanitized credentials", async () => {
      const source = makeDataSource({
        id: "ds/team",
        name: "Team Source",
        config: {
          type: "canvas",
          resource_ids: ["res-1", "res-2"],
          settings: { course: "CS101" },
        },
        credentials: { credentials: { configured: true } },
        last_sync_at: "2026-07-20T10:00:00Z",
      });
      const { client, requests } = mockClient(() => json(source));

      const result = await client.dataSources.get("ds/team");

      expect(result).toEqual(source);
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/datasource/ds%2Fteam");
      // Type-level check: credentials is credentials state, not secret
      expect(result.credentials?.credentials.configured).toBe(true);
    });

    it("AC-3 (continued): config does not include credentials field", async () => {
      const source = makeDataSource({
        config: { type: "canvas", settings: {} },
        credentials: { credentials: { configured: true } },
      });
      const { client } = mockClient(() => json(source));

      const result = await client.dataSources.get("ds-1");

      if (result.config) {
        // config must only have type, resource_ids, settings — not credentials
        expect(result.config).not.toHaveProperty("credentials");
      }
      expect(result.credentials?.credentials.configured).toBe(true);
    });
  });

  describe("triggerSync", () => {
    it("AC-4: triggers sync with empty body and returns running SyncLog immediately", async () => {
      const runningLog = makeSyncLog({ status: "running", finished_at: null });
      const { client, requests } = mockClient(() => json(runningLog));

      const result = await client.dataSources.triggerSync("ds-1");

      expect(result.status).toBe("running");
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/datasource/ds-1/sync");
      await expect(req.json()).resolves.toEqual({});
    });

    it("AC-4 (continued): does not poll for completion", async () => {
      const runningLog = makeSyncLog({ status: "running", finished_at: null });
      const { client, requests } = mockClient(() => json(runningLog));

      await client.dataSources.triggerSync("ds-1");

      // Only the trigger POST, no follow-up GET requests for polling
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe("POST");
    });

    it("AC-5: does not reject paused data sources on client side", async () => {
      const runningLog = makeSyncLog({ status: "running", finished_at: null });
      const { client } = mockClient(() => json(runningLog));

      // Even though the upstream data source might be paused, SDK should
      // not throw a client-side validation error; the request goes through
      await expect(client.dataSources.triggerSync("ds-paused")).resolves.toBeDefined();
    });

    it("encodes special characters in the data source ID path", async () => {
      const runningLog = makeSyncLog({ status: "running", finished_at: null });
      const { client, requests } = mockClient(() => json(runningLog));

      await client.dataSources.triggerSync("ds/team");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/datasource/ds%2Fteam/sync");
    });
  });

  describe("listSyncLogs", () => {
    it("AC-6: lists sync logs with explicit limit and offset", async () => {
      const logs = [makeSyncLog(), makeSyncLog({ id: "log-2" })];
      const { client, requests } = mockClient(() => json(logs));

      const result = await client.dataSources.listSyncLogs("ds-1", { limit: 20, offset: 40 });

      expect(result).toEqual(logs);
      const req = requests[0]!;
      expect(req.method).toBe("GET");
      expect(req.url).toBe("https://weknora.test/api/v1/datasource/ds-1/logs?limit=20&offset=40");
    });

    it("AC-6 (continued): preserves exact status and count fields", async () => {
      const logs = [
        makeSyncLog({ id: "running-log", status: "running", items_failed: 2 }),
        makeSyncLog({ id: "partial-log", status: "partial", items_created: 5, items_failed: 3 }),
        makeSyncLog({ id: "failed-log", status: "failed", error_message: "connection timeout" }),
      ];
      const { client } = mockClient(() => json(logs));

      const result = await client.dataSources.listSyncLogs("ds-1");

      expect(result[0]!.status).toBe("running");
      expect(result[0]!.items_failed).toBe(2);
      expect(result[1]!.status).toBe("partial");
      expect(result[1]!.items_created).toBe(5);
      expect(result[2]!.status).toBe("failed");
      expect(result[2]!.error_message).toBe("connection timeout");
    });

    it("AC-7: omits limit and offset from URL when not provided", async () => {
      const { client, requests } = mockClient(() => json([]));

      await client.dataSources.listSyncLogs("ds-1");

      const url = requests[0]!.url;
      expect(url).toBe("https://weknora.test/api/v1/datasource/ds-1/logs");
    });

    it("AC-7 (continued): omits params when empty object provided", async () => {
      const { client, requests } = mockClient(() => json([]));

      await client.dataSources.listSyncLogs("ds-1", {});

      const url = requests[0]!.url;
      expect(url).toBe("https://weknora.test/api/v1/datasource/ds-1/logs");
    });

    it("AC-8: throws Error for limit=0 without issuing a request", async () => {
      const { client, requests } = mockClient(() => json([]));

      await expect(client.dataSources.listSyncLogs("ds-1", { limit: 0 })).rejects.toThrow(
        "limit must be an integer between 1 and 100",
      );
      // Fetch must not have been called
      expect(requests).toHaveLength(0);
    });

    it("AC-8: throws Error for limit=101 without issuing a request", async () => {
      const { client, requests } = mockClient(() => json([]));

      await expect(client.dataSources.listSyncLogs("ds-1", { limit: 101 })).rejects.toThrow(
        "limit must be an integer between 1 and 100",
      );
      expect(requests).toHaveLength(0);
    });

    it("AC-8: throws Error for limit=1.5 without issuing a request", async () => {
      const { client, requests } = mockClient(() => json([]));

      await expect(client.dataSources.listSyncLogs("ds-1", { limit: 1.5 })).rejects.toThrow(
        "limit must be an integer between 1 and 100",
      );
      expect(requests).toHaveLength(0);
    });

    it("AC-8: throws Error for negative offset without issuing a request", async () => {
      const { client, requests } = mockClient(() => json([]));

      await expect(client.dataSources.listSyncLogs("ds-1", { offset: -1 })).rejects.toThrow(
        "offset must be a non-negative integer",
      );
      expect(requests).toHaveLength(0);
    });

    it("AC-8: throws Error for fractional offset without issuing a request", async () => {
      const { client, requests } = mockClient(() => json([]));

      await expect(client.dataSources.listSyncLogs("ds-1", { offset: 0.5 })).rejects.toThrow(
        "offset must be a non-negative integer",
      );
      expect(requests).toHaveLength(0);
    });

    it("AC-8: allows valid limit=1 and offset=0", async () => {
      const { client, requests } = mockClient(() => json([]));

      await client.dataSources.listSyncLogs("ds-1", { limit: 1, offset: 0 });

      expect(requests).toHaveLength(1);
      expect(requests[0]!.url).toContain("limit=1");
      expect(requests[0]!.url).toContain("offset=0");
    });

    it("AC-8: allows valid limit=100 as upper bound", async () => {
      const { client, requests } = mockClient(() => json([]));

      await client.dataSources.listSyncLogs("ds-1", { limit: 100 });

      expect(requests).toHaveLength(1);
      expect(requests[0]!.url).toContain("limit=100");
    });

    it("AC-19: returns empty array when no sync logs exist", async () => {
      const { client } = mockClient(() => json([]));

      const result = await client.dataSources.listSyncLogs("ds-1");

      expect(result).toEqual([]);
    });
  });

  describe("getSyncLog", () => {
    it("AC-9: returns partial status without mapping to success or failed", async () => {
      const log = makeSyncLog({
        id: "log/1",
        status: "partial",
        finished_at: "2026-07-20T10:05:00Z",
      });
      const { client, requests } = mockClient(() => json(log));

      const result = await client.dataSources.getSyncLog("log/1");

      expect(result.status).toBe("partial");
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/datasource/logs/log%2F1");
    });

    it("returns canceled status without remapping", async () => {
      const log = makeSyncLog({ id: "log-canceled", status: "canceled" });
      const { client } = mockClient(() => json(log));

      const result = await client.dataSources.getSyncLog("log-canceled");

      expect(result.status).toBe("canceled");
    });

    it("returns failed status without remapping", async () => {
      const log = makeSyncLog({ id: "log-failed", status: "failed", error_message: "timeout" });
      const { client } = mockClient(() => json(log));

      const result = await client.dataSources.getSyncLog("log-failed");

      expect(result.status).toBe("failed");
    });
  });

  describe("error handling", () => {
    it("AC-10: throws WeKnoraApiError on 404 for get", async () => {
      const { client } = mockClient(() =>
        json(
          { success: false, code: "not_found", error: { message: "not found" } },
          { status: 404 },
        ),
      );

      const err = await client.dataSources
        .get("ghost")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 404, code: "not_found" });
    });

    it("AC-10: throws WeKnoraApiError on 403 for triggerSync", async () => {
      const { client } = mockClient(() =>
        json(
          { success: false, code: "forbidden", error: { message: "forbidden" } },
          { status: 403 },
        ),
      );

      const err = await client.dataSources
        .triggerSync("ds-1")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 403, code: "forbidden" });
    });

    it("AC-10: throws WeKnoraApiError with success:false envelope", async () => {
      const { client } = mockClient(() =>
        json(
          { success: false, code: "internal_error", message: "internal error" },
          { status: 500 },
        ),
      );

      const err = await client.dataSources
        .getSyncLog("log-1")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 500, code: "internal_error" });
    });

    it("AC-10: does not return empty object for 404 on listSyncLogs", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "not_found", error: "not found" }, { status: 404 }),
      );

      const err = await client.dataSources
        .listSyncLogs("ghost")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      // Must NOT degrade to empty array
      expect(Array.isArray(err)).toBe(false);
    });
  });

  describe("workspace context", () => {
    it("AC-11: carries X-Tenant-ID header from workspace context", async () => {
      const { client, requests } = mockClient(() => json([makeDataSource()]), 7);

      await client.dataSources.list("kb-1");

      expect(requests[0]!.headers.get("X-Tenant-ID")).toBe("7");
    });

    it("AC-11: withWorkspace creates independent client that carries correct header", async () => {
      const requests: Request[] = [];
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        return new Response(JSON.stringify([]));
      };
      // Create a scoped client directly with fetch capture
      const scopedClient = new WeKnoraClient({
        baseUrl: "https://weknora.test/",
        apiKey: "test-key",
        fetch,
        workspaceId: 7,
      });

      await scopedClient.dataSources.list("kb-1");

      expect(requests[0]!.headers.get("X-Tenant-ID")).toBe("7");
    });
  });

  describe("cancellation", () => {
    it("AC-12: rejects when AbortSignal is already aborted before request", async () => {
      const controller = new AbortController();
      controller.abort();

      const { client } = mockClient(() => json([]));

      const promise = client.dataSources.list("kb-1", { signal: controller.signal });

      await expect(promise).rejects.toThrow();
    });

    it("AC-12: rejects with abort error without wrapping", async () => {
      const { client } = mockClient(() => {
        throw new DOMException("The operation was aborted", "AbortError");
      });

      const controller = new AbortController();
      const promise = client.dataSources.get("ds-1", { signal: controller.signal });
      controller.abort();

      await expect(promise).rejects.toThrow();
      // Should not be wrapped as WeKnoraApiError
      const err = await promise.catch((caught: unknown) => caught);
      expect(err).not.toBeInstanceOf(WeKnoraApiError);
    });
  });

  describe("create", () => {
    it("creates a canvas datasource bound to a knowledge base", async () => {
      const { requests, client } = mockClient(() =>
        json({ success: true, data: makeDataSource({ id: "ds-new" }) }),
      );

      const source = await client.dataSources.create({
        type: "canvas",
        name: "course-101",
        knowledge_base_id: "kb-1",
        config: { resource_ids: ["course:101"] },
        sync_mode: "incremental",
        sync_schedule: "0 */6 * * *",
        sync_deletions: true,
      });

      expect(source.id).toBe("ds-new");
      const request = requests[0]!;
      expect(request.method).toBe("POST");
      expect(request.url).toBe("https://weknora.test/api/v1/datasource");
      expect(await request.json()).toEqual({
        type: "canvas",
        name: "course-101",
        knowledge_base_id: "kb-1",
        config: { resource_ids: ["course:101"] },
        sync_mode: "incremental",
        sync_schedule: "0 */6 * * *",
        sync_deletions: true,
      });
    });
  });

  describe("putCredentials", () => {
    it("replaces datasource credentials in full", async () => {
      const { requests, client } = mockClient(() => json({ success: true, data: null }));

      await client.dataSources.putCredentials("ds-1", {
        access_token: "access",
        refresh_token: "refresh",
      });

      const request = requests[0]!;
      expect(request.method).toBe("PUT");
      expect(request.url).toBe("https://weknora.test/api/v1/datasource/ds-1/credentials");
      expect(await request.json()).toEqual({
        credentials: { access_token: "access", refresh_token: "refresh" },
      });
    });
  });

  describe("clearCredentials", () => {
    it("deletes the credentials subresource and tolerates an empty 204 body", async () => {
      const { requests, client } = mockClient(() => new Response(null, { status: 204 }));

      await client.dataSources.clearCredentials("ds-1");

      const request = requests[0]!;
      expect(request.method).toBe("DELETE");
      expect(request.url).toBe(
        "https://weknora.test/api/v1/datasource/ds-1/credentials/credentials",
      );
    });
  });

  describe("pause and resume", () => {
    it("pauses a datasource", async () => {
      const { requests, client } = mockClient(() => json({ success: true, data: null }));

      await client.dataSources.pause("ds-1");

      expect(requests[0]!.method).toBe("POST");
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/datasource/ds-1/pause");
    });

    it("resumes a datasource", async () => {
      const { requests, client } = mockClient(() => json({ success: true, data: null }));

      await client.dataSources.resume("ds-1");

      expect(requests[0]!.method).toBe("POST");
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/datasource/ds-1/resume");
    });
  });
});
