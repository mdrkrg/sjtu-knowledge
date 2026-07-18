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
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "k/a" } }),
      );

      await client.knowledge.get("k/a");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge/k%2Fa");
    });

    it("throws on a missing knowledge record", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "not_found", error: "not found" }, { status: 404 }),
      );

      const err = await client.knowledge.get("missing").catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 404, code: "not_found" });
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
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "u-2" } }),
      );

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

      const err = await client.knowledge.update("k-1", { title: "nope" }).catch((caught: unknown) => caught);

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
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "m/a" } }),
      );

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

      const err = await client.knowledge.delete("k-1").catch((caught: unknown) => caught);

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

      const err = await client.knowledge.clear("kb-1").catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(409);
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
      const { client, requests } = mockClient(() =>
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

      const err = await client.knowledge.download("missing").catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(404);
    });
  });

  describe("preview", () => {
    it("returns a raw Response for inline preview", async () => {
      const html = "<html><body>preview</body></html>";
      const { client, requests } = mockClient(() =>
        new Response(html, { status: 200, headers: { "Content-Type": "text/html" } }),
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

      const err = await client.knowledge.preview("k-err").catch((caught: unknown) => caught);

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

      const err = await client.knowledge.reparse("k-1").catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(409);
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

      const err = await client.knowledge.cancelParse("k-done").catch((caught: unknown) => caught);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err.status).toBe(400);
    });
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
