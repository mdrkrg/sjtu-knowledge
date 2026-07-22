import { describe, expect, it } from "vitest";
import { WeKnoraApiError, WeKnoraClient } from "./index.js";

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function mockClient(responder: (request: Request) => Response | Promise<Response>) {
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
    }),
  };
}

describe("KnowledgeApi", () => {
  describe("get", () => {
    it("fetches knowledge by ID", async () => {
      const knowledge = { id: "k-1", title: "test", parse_status: "completed" };
      const { client, requests } = mockClient(() => json({ success: true, data: knowledge }));

      const result = await client.knowledge.get("k-1");

      expect(result).toEqual(knowledge);
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/k-1");
      expect(requests[0]!.method).toBe("GET");
    });

    it("encodes knowledge ID path segments", async () => {
      const { client, requests } = mockClient(() => json({ success: true, data: { id: "k/a" } }));

      await client.knowledge.get("k/a");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/k%2Fa");
    });

    it("throws on a missing knowledge record", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "not_found", error: "not found" }, { status: 404 }),
      );

      const err = await client.knowledge
        .get("missing")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 404, code: "not_found" });
    });
  });

  describe("getSpans", () => {
    it("fetches encoded spans and preserves the response envelope data", async () => {
      const spans = {
        current_attempt: 1,
        current_stage: "embedding",
        knowledge_id: "k/a",
        parse_status: "processing",
        trace: {
          knowledge_id: "k/a",
          attempt: 1,
          span_id: "root",
          name: "parse",
          kind: "root",
          status: "running",
          input: { source: "file" },
          children: [
            {
              knowledge_id: "k/a",
              attempt: 1,
              span_id: "embedding",
              parent_span_id: "root",
              name: "embedding",
              kind: "stage",
              status: "running",
              output: { chunks: 4 },
              children: [],
            },
          ],
        },
      };
      const { client, requests } = mockClient(() => json({ success: true, data: spans }));

      await expect(client.knowledge.getSpans("k/a")).resolves.toEqual(spans);

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/k%2Fa/spans");
      expect(requests[0]!.method).toBe("GET");
    });
  });

  describe("createFromUrl", () => {
    it("creates knowledge from a URL", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "url-1", title: "page", parse_status: "pending" } }),
      );

      const input = {
        url: "https://example.com/doc.html",
        file_name: "doc.html",
        enable_multimodel: true,
      };
      const result = await client.knowledge.createFromUrl("kb-42", input);

      expect(result).toMatchObject({ id: "url-1" });
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-42/knowledge/url");
      await expect(req.json()).resolves.toEqual({
        url: "https://example.com/doc.html",
        file_name: "doc.html",
        enable_multimodel: true,
      });
    });

    it("sends optional title and tag_id fields", async () => {
      const { client, requests } = mockClient(() => json({ success: true, data: { id: "u-2" } }));

      await client.knowledge.createFromUrl("kb-1", {
        url: "https://example.com",
        title: "My Doc",
        tag_id: "tag-3",
        channel: "web",
      });

      await expect(requests[0]!.json()).resolves.toMatchObject({
        url: "https://example.com",
        title: "My Doc",
        tag_id: "tag-3",
        channel: "web",
      });
    });
  });

  describe("createManual", () => {
    it("creates manually authored knowledge", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "m-1", title: "manual", type: "manual" } }),
      );

      const result = await client.knowledge.createManual("kb-1", {
        title: "FAQ",
        content: "# FAQ\n\nSome content.",
        status: "enabled",
        tag_id: "tag-99",
      });

      expect(result).toMatchObject({ id: "m-1" });
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1/knowledge/manual");
      await expect(req.json()).resolves.toEqual({
        title: "FAQ",
        content: "# FAQ\n\nSome content.",
        status: "enabled",
        tag_id: "tag-99",
      });
    });
  });

  describe("update", () => {
    it("updates knowledge metadata and resolves void", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(
        client.knowledge.update("k-1", { title: "updated", tag_id: "t-2" }),
      ).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("PUT");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge/k-1");
      await expect(req.json()).resolves.toEqual({ title: "updated", tag_id: "t-2" });
    });

    it("allows null tag_id to clear the tag", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await client.knowledge.update("k-1", { tag_id: null });

      const body = (await requests[0]!.json()) as Record<string, unknown>;
      expect(body.tag_id).toBeNull();
    });

    it("updates enable_status", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await client.knowledge.update("k-1", { enable_status: "disabled" });

      await expect(requests[0]!.json()).resolves.toMatchObject({ enable_status: "disabled" });
    });

    it("throws on update error", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "forbidden", error: "no access" }, { status: 403 }),
      );

      const err = await client.knowledge
        .update("k-1", { title: "nope" })
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 403, code: "forbidden" });
    });
  });

  describe("updateManual", () => {
    it("updates manual knowledge and returns the updated record", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "m-1", title: "revised", content: "new content" } }),
      );

      const result = await client.knowledge.updateManual("m-1", {
        title: "revised",
        content: "new content",
      });

      expect(result).toMatchObject({ id: "m-1", title: "revised" });
      const req = requests[0]!;
      expect(req.method).toBe("PUT");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge/manual/m-1");
      await expect(req.json()).resolves.toEqual({ title: "revised", content: "new content" });
    });

    it("encodes the manual knowledge ID in the URL", async () => {
      const { client, requests } = mockClient(() => json({ success: true, data: { id: "m/a" } }));

      await client.knowledge.updateManual("m/a", { title: "x" });

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/manual/m%2Fa");
    });
  });

  describe("delete", () => {
    it("deletes a knowledge record", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(client.knowledge.delete("k-del")).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("DELETE");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge/k-del");
    });

    it("throws on a forbidden delete", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "forbidden", error: "cannot delete" }, { status: 403 }),
      );

      const err = await client.knowledge
        .delete("k-1")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 403 });
    });
  });

  describe("clear", () => {
    it("clears all knowledge from a knowledge base", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { deleted_count: 3 } }),
      );

      const result = await client.knowledge.clear("kb-8");

      expect(result).toEqual({ deleted_count: 3 });
      const req = requests[0]!;
      expect(req.method).toBe("DELETE");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-8/knowledge");
    });

    it("throws when clear is rejected", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "kb not empty" }, { status: 409 }),
      );

      const err = await client.knowledge
        .clear("kb-1")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(409);
    });
  });

  describe("batchDelete", () => {
    it("submits an asynchronous batch deletion task", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { task_id: "task-1", deleted_count: 2 } }),
      );

      const result = await client.knowledge.batchDelete("kb-3", ["k-a", "k-b"]);

      expect(result).toEqual({ task_id: "task-1", deleted_count: 2 });
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge/batch-delete");
      await expect(req.json()).resolves.toEqual({ kb_id: "kb-3", ids: ["k-a", "k-b"] });
    });

    it("sends IDs with special characters as-is in JSON body", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { task_id: "t", deleted_count: 1 } }),
      );

      await client.knowledge.batchDelete("kb-1", ["org/docs/report"]);

      await expect(requests[0]!.json()).resolves.toEqual({
        kb_id: "kb-1",
        ids: ["org/docs/report"],
      });
    });
  });

  describe("download", () => {
    it("returns a raw Response for file download", async () => {
      const blob = new Blob(["binary data"], { type: "application/octet-stream" });
      const { client, requests } = mockClient(
        () =>
          new Response(blob, {
            status: 200,
            headers: { "Content-Type": "application/pdf", "Content-Length": "11" },
          }),
      );

      const res = await client.knowledge.download("k-file");

      expect(res.ok).toBe(true);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("application/pdf");
      expect(await res.text()).toBe("binary data");
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/k-file/download");
    });

    it("throws on a missing file", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "file not found" }, { status: 404 }),
      );

      const err = await client.knowledge
        .download("missing")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(404);
    });
  });

  describe("preview", () => {
    it("returns a raw Response for inline preview", async () => {
      const html = "<html><body>preview</body></html>";
      const { client, requests } = mockClient(
        () => new Response(html, { status: 200, headers: { "Content-Type": "text/html" } }),
      );

      const res = await client.knowledge.preview("k-pv");

      expect(res.ok).toBe(true);
      expect(await res.text()).toBe(html);
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/k-pv/preview");
    });

    it("throws on preview failure", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "cannot preview" }, { status: 500 }),
      );

      const err = await client.knowledge
        .preview("k-err")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(500);
    });
  });

  describe("reparse", () => {
    it("submits a knowledge record for reparsing", async () => {
      const { client, requests } = mockClient(() =>
        json({
          success: true,
          data: { id: "k-re", title: "doc", parse_status: "pending" },
        }),
      );

      const result = await client.knowledge.reparse("k-re");

      expect(result.parse_status).toBe("pending");
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge/k-re/reparse");
    });

    it("encodes knowledge ID in reparse path", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "k/re", parse_status: "pending" } }),
      );

      await client.knowledge.reparse("k/re");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/k%2Fre/reparse");
    });

    it("throws when parse is already in progress", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "already parsing" }, { status: 409 }),
      );

      const err = await client.knowledge
        .reparse("k-1")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(409);
    });
  });

  describe("cancelParse", () => {
    it("cancels a pending or in-progress parse", async () => {
      const { client, requests } = mockClient(() =>
        json({
          success: true,
          data: { id: "k-cp", title: "doc", parse_status: "cancelled" },
        }),
      );

      const result = await client.knowledge.cancelParse("k-cp");

      expect(result.parse_status).toBe("cancelled");
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge/k-cp/cancel-parse");
    });

    it("throws when cancellation is not allowed", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "cannot cancel completed parse" }, { status: 400 }),
      );

      const err = await client.knowledge
        .cancelParse("k-done")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(400);
    });
  });
});

describe("KnowledgeApi — tags", () => {
  it("lists tags with pagination for a knowledge base", async () => {
    const tags = [
      { id: "t-1", name: "urgent", color: "#f00", knowledge_base_id: "kb-1" },
      { id: "t-2", name: "draft", color: "#ccc", knowledge_base_id: "kb-1" },
    ];
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { data: tags, total: 2, page: 1, page_size: 20 } }),
    );

    const result = await client.knowledge.listTags("kb-1", {
      page: 1,
      pageSize: 20,
      keyword: "ur",
    });

    expect(result).toEqual({ data: tags, total: 2, page: 1, pageSize: 20 });
    const url = new URL(requests[0]!.url);
    expect(url.pathname).toBe("/api/v1/knowledge-bases/kb-1/tags");
    expect(url.searchParams.get("page")).toBe("1");
    expect(url.searchParams.get("page_size")).toBe("20");
    expect(url.searchParams.get("keyword")).toBe("ur");
  });

  it("lists tags with defaults when input is omitted", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { data: [], total: 0, page: 1, page_size: 20 } }),
    );

    await client.knowledge.listTags("kb-1");

    expect(new URL(requests[0]!.url).searchParams.toString()).toBe("");
  });

  it("creates a tag in a knowledge base", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { id: "t-new", name: "review", color: "#0f0" } }),
    );

    const result = await client.knowledge.createTag("kb-1", {
      name: "review",
      color: "#0f0",
      sort_order: 3,
    });

    expect(result).toMatchObject({ id: "t-new", name: "review" });
    const req = requests[0]!;
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1/tags");
    await expect(req.json()).resolves.toEqual({
      name: "review",
      color: "#0f0",
      sort_order: 3,
    });
  });

  it("updates a tag name, color, and order", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: { id: "t-1", name: "updated", color: "#00f", sort_order: 5 } }),
    );

    const result = await client.knowledge.updateTag("kb-1", "t-1", {
      name: "updated",
      color: "#00f",
    });

    expect(result).toMatchObject({ id: "t-1", name: "updated" });
    const req = requests[0]!;
    expect(req.method).toBe("PUT");
    expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1/tags/t-1");
    await expect(req.json()).resolves.toEqual({ name: "updated", color: "#00f" });
  });

  it("encodes the tag ID in the update URL", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: { id: "t/a" } }));

    await client.knowledge.updateTag("kb-1", "t/a", { name: "x" });

    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1/tags/t%2Fa");
  });

  it("deletes a tag without force by default", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.knowledge.deleteTag("kb-1", "t-del")).resolves.toBeUndefined();

    const req = requests[0]!;
    expect(req.method).toBe("DELETE");
    expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1/tags/t-del");
  });

  it("deletes a tag with force flag", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await client.knowledge.deleteTag("kb-1", "t-inuse", true);

    const url = new URL(requests[0]!.url);
    expect(url.searchParams.get("force")).toBe("true");
  });

  it("omits the force query param when force is false", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await client.knowledge.deleteTag("kb-1", "t-1", false);

    const url = new URL(requests[0]!.url);
    expect(url.searchParams.has("force")).toBe(false);
  });

  it("throws on tag operation error", async () => {
    const { client } = mockClient(() =>
      json({ success: false, error: "tag in use" }, { status: 409 }),
    );

    const err = await client.knowledge
      .deleteTag("kb-1", "t-locked")
      .catch((caught: unknown) => caught as WeKnoraApiError);

    expect(err).toBeInstanceOf(WeKnoraApiError);
    expect((err as WeKnoraApiError).status).toBe(409);
  });

  it("updates tags for multiple knowledge records", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(
      client.knowledge.updateTags({ "k-a": "t-1", "k-b": null }, "kb-1"),
    ).resolves.toBeUndefined();

    const req = requests[0]!;
    expect(req.method).toBe("PUT");
    expect(req.url).toBe("https://weknora.test/api/v1/knowledge/tags");
    await expect(req.json()).resolves.toEqual({
      updates: { "k-a": "t-1", "k-b": null },
      kb_id: "kb-1",
    });
  });

  it("updates tags without optional kbId", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await client.knowledge.updateTags({ "k-solo": "t-99" });

    await expect(requests[0]!.json()).resolves.toEqual({
      updates: { "k-solo": "t-99" },
    });
  });
});

describe("KnowledgeApi — chunks", () => {
  it("lists chunks for a knowledge record with pagination", async () => {
    const chunks = [
      { id: "c-1", content: "chunk one", chunk_index: 0 },
      { id: "c-2", content: "chunk two", chunk_index: 1 },
    ];
    const { client, requests } = mockClient(() =>
      json({ success: true, data: chunks, total: 2, page: 1, page_size: 10 }),
    );

    const result = await client.knowledge.listChunks("k-1", {
      page: 1,
      pageSize: 10,
      chunkTypes: ["text", "table"],
    });

    expect(result).toEqual({
      data: chunks,
      total: 2,
      page: 1,
      pageSize: 10,
    });
    const url = new URL(requests[0]!.url);
    expect(url.pathname).toBe("/api/v1/chunks/k-1");
    expect(url.searchParams.getAll("chunk_type")).toEqual(["text", "table"]);
  });

  it("lists chunks with defaults when input is omitted", async () => {
    const { client, requests } = mockClient(() =>
      json({ success: true, data: [], total: 0, page: 1, page_size: 10 }),
    );

    await client.knowledge.listChunks("k-1");

    expect(new URL(requests[0]!.url).searchParams.toString()).toBe("");
  });

  it("gets a single chunk by ID", async () => {
    const chunk = { id: "c-get", content: "found", chunk_index: 5 };
    const { client, requests } = mockClient(() => json({ success: true, data: chunk }));

    const result = await client.knowledge.getChunk("c-get");

    expect(result).toEqual(chunk);
    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/chunks/by-id/c-get");
  });

  it("encodes the chunk ID in get URL", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: { id: "c/a" } }));

    await client.knowledge.getChunk("c/a");

    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/chunks/by-id/c%2Fa");
  });

  it("updates chunk content and offsets", async () => {
    const updated = { id: "c-u", content: "revised", start_at: 100, end_at: 200 };
    const { client, requests } = mockClient(() => json({ success: true, data: updated }));

    const result = await client.knowledge.updateChunk("k-1", "c-u", {
      content: "revised",
      chunk_index: 3,
      is_enabled: true,
      start_at: 100,
      end_at: 200,
    });

    expect(result).toMatchObject({ id: "c-u", content: "revised" });
    const req = requests[0]!;
    expect(req.method).toBe("PUT");
    expect(req.url).toBe("https://weknora.test/api/v1/chunks/k-1/c-u");
    await expect(req.json()).resolves.toEqual({
      content: "revised",
      chunk_index: 3,
      is_enabled: true,
      start_at: 100,
      end_at: 200,
    });
  });

  it("encodes knowledge and chunk IDs in update URL", async () => {
    const { client, requests } = mockClient(() => json({ success: true, data: { id: "ch/x" } }));

    await client.knowledge.updateChunk("k/a", "ch/x", { content: "x" });

    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/chunks/k%2Fa/ch%2Fx");
  });

  it("deletes a single chunk", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.knowledge.deleteChunk("k-1", "c-del")).resolves.toBeUndefined();

    const req = requests[0]!;
    expect(req.method).toBe("DELETE");
    expect(req.url).toBe("https://weknora.test/api/v1/chunks/k-1/c-del");
  });

  it("deletes all chunks for a knowledge record", async () => {
    const { client, requests } = mockClient(() => json({ success: true }));

    await expect(client.knowledge.deleteAllChunks("k-1")).resolves.toBeUndefined();

    const req = requests[0]!;
    expect(req.method).toBe("DELETE");
    expect(req.url).toBe("https://weknora.test/api/v1/chunks/k-1");
  });

  it("throws on chunk operation error", async () => {
    const { client } = mockClient(() =>
      json({ success: false, error: "chunk not found" }, { status: 404 }),
    );

    const err = await client.knowledge
      .getChunk("ghost")
      .catch((caught: unknown) => caught as WeKnoraApiError);

    expect(err).toBeInstanceOf(WeKnoraApiError);
    expect(err.status).toBe(404);
  });
});

describe("KnowledgeApi — move", () => {
  it("submits an asynchronous knowledge move task", async () => {
    const moveResult = {
      task_id: "move-task-1",
      source_kb_id: "src-kb",
      target_kb_id: "tgt-kb",
      knowledge_count: 3,
      message: "move started",
    };
    const { client, requests } = mockClient(() => json({ success: true, data: moveResult }));

    const result = await client.knowledge.move({
      knowledge_ids: ["k-1", "k-2", "k-3"],
      source_kb_id: "src-kb",
      target_kb_id: "tgt-kb",
      mode: "reuse_vectors",
    });

    expect(result).toEqual(moveResult);
    const req = requests[0]!;
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://weknora.test/api/v1/knowledge/move");
    await expect(req.json()).resolves.toEqual({
      knowledge_ids: ["k-1", "k-2", "k-3"],
      source_kb_id: "src-kb",
      target_kb_id: "tgt-kb",
      mode: "reuse_vectors",
    });
  });

  it("accepts reparse mode for migration", async () => {
    const { client, requests } = mockClient(() =>
      json({
        success: true,
        data: {
          task_id: "t",
          source_kb_id: "a",
          target_kb_id: "b",
          knowledge_count: 1,
          message: "ok",
        },
      }),
    );

    await client.knowledge.move({
      knowledge_ids: ["k-1"],
      source_kb_id: "a",
      target_kb_id: "b",
      mode: "reparse",
    });

    await expect(requests[0]!.json()).resolves.toMatchObject({ mode: "reparse" });
  });

  it("throws on move error", async () => {
    const { client } = mockClient(() =>
      json({ success: false, error: "incompatible target" }, { status: 400 }),
    );

    const err = await client.knowledge
      .move({ knowledge_ids: ["k-1"], source_kb_id: "a", target_kb_id: "b", mode: "reparse" })
      .catch((caught: unknown) => caught as WeKnoraApiError);

    expect(err).toBeInstanceOf(WeKnoraApiError);
    expect((err as WeKnoraApiError).status).toBe(400);
  });

  it("polls move task progress", async () => {
    const progress = {
      task_id: "move-task-1",
      status: "processing",
      progress: 30,
      total: 3,
      processed: 1,
      message: "in progress",
    };
    const { client, requests } = mockClient(() => json({ success: true, data: progress }));

    const result = await client.knowledge.moveProgress("move-task-1");

    expect(result).toMatchObject({ task_id: "move-task-1", status: "processing" });
    expect(requests[0]!.url).toBe(
      "https://weknora.test/api/v1/knowledge/move/progress/move-task-1",
    );
  });

  it("encodes the move task ID in the progress URL", async () => {
    const { client, requests } = mockClient(() =>
      json({
        success: true,
        data: {
          task_id: "m/a",
          status: "completed",
          progress: 100,
          total: 1,
          processed: 1,
          message: "done",
        },
      }),
    );

    await client.knowledge.moveProgress("m/a");

    expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/move/progress/m%2Fa");
  });
});

describe("KnowledgeApi — edge cases", () => {
  it("handles non-envelope response for get", async () => {
    const knowledge = { id: "direct", title: "no envelope" };
    const { client } = mockClient(() => json(knowledge));

    const result = await client.knowledge.get("direct");

    expect(result).toEqual(knowledge);
  });

  it("handles non-envelope response for createFromUrl", async () => {
    const { client } = mockClient(() => json({ id: "url-direct" }));

    const result = await client.knowledge.createFromUrl("kb-1", {
      url: "https://example.com",
    });

    expect(result).toEqual({ id: "url-direct" });
  });

  it("handles non-envelope response for reparse", async () => {
    const { client } = mockClient(() => json({ id: "bare", parse_status: "processing" }));

    const result = await client.knowledge.reparse("bare");

    expect(result).toEqual({ id: "bare", parse_status: "processing" });
  });
});
