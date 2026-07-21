import { describe, expect, it } from "vitest";
import { type TokenProvider, WeKnoraApiError, WeKnoraClient, WeKnoraSession } from "./index.js";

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

describe("KnowledgeBasesApi", () => {
  describe("create", () => {
    it("creates a knowledge base with required fields", async () => {
      const kb = { id: "kb-1", name: "docs", type: "document", tenant_id: 1 };
      const { client, requests } = mockClient(() => json({ success: true, data: kb }));

      const result = await client.knowledgeBases.create({ name: "docs" });

      expect(result).toMatchObject({ id: "kb-1", name: "docs" });
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases");
      await expect(req.json()).resolves.toEqual({ name: "docs" });
    });

    it("sends optional chunking and model configuration", async () => {
      const { client, requests } = mockClient(() => json({ success: true, data: { id: "cfg" } }));

      await client.knowledgeBases.create({
        name: "faq-kb",
        type: "faq",
        description: "FAQ collection",
        is_temporary: true,
        chunking_config: { chunk_size: 512, chunk_overlap: 64 },
        embedding_model_id: "emb-99",
        summary_model_id: "sum-1",
        vector_store_id: "vs-7",
      });

      await expect(requests[0]!.json()).resolves.toMatchObject({
        name: "faq-kb",
        type: "faq",
        description: "FAQ collection",
        is_temporary: true,
        chunking_config: { chunk_size: 512, chunk_overlap: 64 },
        embedding_model_id: "emb-99",
        summary_model_id: "sum-1",
        vector_store_id: "vs-7",
      });
    });

    it("throws when a knowledge base with the same name exists", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "conflict", error: "name already exists" }, { status: 409 }),
      );

      const err = await client.knowledgeBases
        .create({ name: "existing" })
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 409, code: "conflict" });
    });

    it("handles a raw object response (no envelope)", async () => {
      const kb = { id: "kb-direct", name: "noenv" };
      const { client } = mockClient(() => json(kb));

      const result = await client.knowledgeBases.create({ name: "noenv" });

      expect(result).toEqual(kb);
    });
  });

  describe("list", () => {
    it("fetches knowledge bases visible to the tenant", async () => {
      const list = [
        { id: "kb-1", name: "alpha", type: "document" },
        { id: "kb-2", name: "beta", type: "faq" },
      ];
      const { client, requests } = mockClient(() => json({ success: true, data: list }));

      const result = await client.knowledgeBases.list();

      expect(result).toEqual(list);
      expect(requests[0]!.method).toBe("GET");
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge-bases");
    });

    it("returns an empty list when no knowledge bases exist", async () => {
      const { client } = mockClient(() => json({ success: true, data: [] }));

      const result = await client.knowledgeBases.list();

      expect(result).toEqual([]);
    });

    it("handles a raw array response (no envelope)", async () => {
      const list = [{ id: "a", name: "one" }];
      const { client } = mockClient(() => json(list));

      const result = await client.knowledgeBases.list();

      expect(result).toEqual(list);
    });
  });

  describe("get", () => {
    it("gets a knowledge base by ID", async () => {
      const kb = { id: "kb-1", name: "docs", type: "document" };
      const { client, requests } = mockClient(() => json({ success: true, data: kb }));

      const result = await client.knowledgeBases.get("kb-1");

      expect(result).toEqual(kb);
      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1");
    });

    it("encodes knowledge base IDs with special characters", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "kb/team" } }),
      );

      await client.knowledgeBases.get("kb/team");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb%2Fteam");
    });

    it("throws on a non-existent knowledge base", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "not_found", error: "kb not found" }, { status: 404 }),
      );

      const err = await client.knowledgeBases
        .get("ghost")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 404, code: "not_found" });
    });
  });

  describe("downloadFile", () => {
    it("returns the raw response using the current session access token", async () => {
      const requests: Request[] = [];
      const response = new Response("image", { headers: { "Content-Type": "image/png" } });
      const tokenStore: TokenProvider = {
        getAccessToken: async () => "access-1",
        getRefreshToken: async () => "refresh-1",
        setTokens: async () => {},
        clear: async () => {},
      };
      const session = new WeKnoraSession({
        baseUrl: "https://weknora.test/",
        tokenStore,
        fetch: async (input, init) => {
          requests.push(new Request(input, init));
          return response;
        },
      });

      await expect(
        session.client.knowledgeBases.downloadFile("knowledge/base", "local://tenant/image.png"),
      ).resolves.toBe(response);
      expect(requests[0]?.url).toBe(
        "https://weknora.test/api/v1/knowledge-bases/knowledge%2Fbase/files?file_path=local%3A%2F%2Ftenant%2Fimage.png",
      );
      expect(requests[0]?.headers.get("Authorization")).toBe("Bearer access-1");
    });

    it("throws a WeKnoraApiError for a failed download", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "not_found", error: "file not found" }, { status: 404 }),
      );

      await expect(
        client.knowledgeBases.downloadFile("kb", "local://missing.png"),
      ).rejects.toBeInstanceOf(WeKnoraApiError);
    });
  });

  describe("update", () => {
    it("updates knowledge base settings", async () => {
      const updated = { id: "kb-1", name: "renamed", description: "new desc" };
      const { client, requests } = mockClient(() => json({ success: true, data: updated }));

      const result = await client.knowledgeBases.update("kb-1", {
        name: "renamed",
        description: "new desc",
      });

      expect(result).toMatchObject({ id: "kb-1", name: "renamed" });
      const req = requests[0]!;
      expect(req.method).toBe("PUT");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1");
      await expect(req.json()).resolves.toMatchObject({
        name: "renamed",
        description: "new desc",
      });
    });

    it("allows updating chunking config", async () => {
      const { client, requests } = mockClient(() => json({ success: true, data: { id: "kb-1" } }));

      await client.knowledgeBases.update("kb-1", {
        chunking_config: { chunk_size: 1000 },
        config: { someKey: "value" },
      });

      await expect(requests[0]!.json()).resolves.toMatchObject({
        chunking_config: { chunk_size: 1000 },
        config: { someKey: "value" },
      });
    });

    it("encodes special characters in the knowledge base ID", async () => {
      const { client, requests } = mockClient(() =>
        json({ success: true, data: { id: "kb/team" } }),
      );

      await client.knowledgeBases.update("kb/team", { name: "x" });

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb%2Fteam");
    });

    it("throws on update error", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "forbidden" }, { status: 403 }),
      );

      const err = await client.knowledgeBases
        .update("kb-1", { name: "nope" })
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(403);
    });
  });

  describe("delete", () => {
    it("deletes a knowledge base", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await expect(client.knowledgeBases.delete("kb-del")).resolves.toBeUndefined();

      const req = requests[0]!;
      expect(req.method).toBe("DELETE");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-del");
    });

    it("encodes the knowledge base ID in the delete path", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));

      await client.knowledgeBases.delete("kb/id");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb%2Fid");
    });

    it("throws on non-existent knowledge base deletion", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "not found" }, { status: 404 }),
      );

      const err = await client.knowledgeBases
        .delete("ghost")
        .catch((caught: unknown) => caught as WeKnoraApiError);

      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect((err as WeKnoraApiError).status).toBe(404);
    });
  });

  describe("togglePin", () => {
    it("toggles the pin state of a knowledge base", async () => {
      const kb = { id: "kb-1", is_pinned: true, pinned_at: "2026-07-18T10:00:00Z" };
      const { client, requests } = mockClient(() => json({ success: true, data: kb }));

      const result = await client.knowledgeBases.togglePin("kb-1");

      expect(result).toMatchObject({ id: "kb-1", is_pinned: true });
      const req = requests[0]!;
      expect(req.method).toBe("PUT");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-1/pin");
    });

    it("unpins a previously pinned knowledge base", async () => {
      const kb = { id: "kb-2", is_pinned: false, pinned_at: null };
      const { client } = mockClient(() => json({ success: true, data: kb }));

      const result = await client.knowledgeBases.togglePin("kb-2");

      expect(result.is_pinned).toBe(false);
      expect(result.pinned_at).toBeNull();
    });
    it("encodes the knowledge base ID in the pin path", async () => {
      const kb = { id: "kb/nested", is_pinned: true };
      const { client, requests } = mockClient(() => json({ success: true, data: kb }));

      await client.knowledgeBases.togglePin("kb/nested");

      expect(requests[0]!.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb%2Fnested/pin");
    });
  });

  describe("duplicate", () => {
    it("duplicates knowledge base settings without copying documents", async () => {
      const dup = {
        source_id: "kb-src",
        target_id: "kb-dup",
        message: "duplicated",
        knowledge_base: { id: "kb-dup", name: "docs (copy)" },
      };
      const { client, requests } = mockClient(() => json({ success: true, data: dup }));

      const result = await client.knowledgeBases.duplicate("kb-src");

      expect(result).toMatchObject({ source_id: "kb-src", target_id: "kb-dup" });
      expect(result.knowledge_base).toBeDefined();
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/kb-src/duplicate");
    });

    it("encodes the source knowledge base ID", async () => {
      const { client, requests } = mockClient(() =>
        json({
          success: true,
          data: {
            source_id: "kb/src",
            target_id: "dup",
            message: "ok",
            knowledge_base: { id: "dup" },
          },
        }),
      );

      await client.knowledgeBases.duplicate("kb/src");

      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/knowledge-bases/kb%2Fsrc/duplicate",
      );
    });
  });

  describe("copy", () => {
    it("starts an asynchronous knowledge-base copy", async () => {
      const copyResult = {
        task_id: "task-copy-1",
        source_id: "src-kb",
        target_id: "tgt-kb",
        message: "copy started",
      };
      const { client, requests } = mockClient(() => json({ success: true, data: copyResult }));

      const result = await client.knowledgeBases.copy({
        source_id: "src-kb",
        target_id: "tgt-kb",
      });

      expect(result).toEqual(copyResult);
      const req = requests[0]!;
      expect(req.method).toBe("POST");
      expect(req.url).toBe("https://weknora.test/api/v1/knowledge-bases/copy");
      await expect(req.json()).resolves.toEqual({
        source_id: "src-kb",
        target_id: "tgt-kb",
      });
    });

    it("includes an optional task_id in the copy request", async () => {
      const { client, requests } = mockClient(() =>
        json({
          success: true,
          data: { task_id: "resume-1", source_id: "src", target_id: "tgt", message: "resumed" },
        }),
      );

      await client.knowledgeBases.copy({
        source_id: "a",
        target_id: "b",
        task_id: "prev-task",
      });

      await expect(requests[0]!.json()).resolves.toMatchObject({ task_id: "prev-task" });
    });
  });

  describe("copyProgress", () => {
    it("polls copy task progress", async () => {
      const progress = {
        task_id: "task-1",
        status: "processing",
        progress: 50,
        total: 100,
        processed: 50,
        message: "half done",
      };
      const { client, requests } = mockClient(() => json({ success: true, data: progress }));

      const result = await client.knowledgeBases.copyProgress("task-1");

      expect(result).toMatchObject({ task_id: "task-1", status: "processing" });
      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/knowledge-bases/copy/progress/task-1",
      );
    });

    it("encodes the task ID in the progress URL", async () => {
      const { client, requests } = mockClient(() =>
        json({
          success: true,
          data: {
            task_id: "t/a",
            status: "completed",
            progress: 100,
            total: 1,
            processed: 1,
            message: "done",
          },
        }),
      );

      await client.knowledgeBases.copyProgress("t/a");

      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/knowledge-bases/copy/progress/t%2Fa",
      );
    });

    it("returns an error status from progress endpoint", async () => {
      const progress = {
        task_id: "task-err",
        status: "failed",
        error: "vector store mismatch",
        progress: 0,
        total: 10,
        processed: 0,
        message: "failed",
      };
      const { client } = mockClient(() => json({ success: true, data: progress }));

      const result = await client.knowledgeBases.copyProgress("task-err");

      expect(result.status).toBe("failed");
      expect(result.error).toBe("vector store mismatch");
    });
  });

  describe("moveTargets", () => {
    it("lists compatible move targets for document migration", async () => {
      const targets = [
        { id: "kb-1", name: "docs", type: "document", embedding_model_id: "emb-1" },
        { id: "kb-2", name: "faq", type: "faq", embedding_model_id: "emb-1" },
      ];
      const { client, requests } = mockClient(() => json({ success: true, data: targets }));

      const result = await client.knowledgeBases.moveTargets("kb-src");

      expect(result).toEqual(targets);
      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/knowledge-bases/kb-src/move-targets",
      );
    });

    it("returns an empty list when no compatible targets exist", async () => {
      const { client } = mockClient(() => json({ success: true, data: [] }));

      const result = await client.knowledgeBases.moveTargets("kb-src");

      expect(result).toEqual([]);
    });

    it("encodes the knowledge base ID in the move-targets URL", async () => {
      const { client, requests } = mockClient(() => json({ success: true, data: [] }));

      await client.knowledgeBases.moveTargets("kb/src");

      expect(requests[0]!.url).toBe(
        "https://weknora.test/api/v1/knowledge-bases/kb%2Fsrc/move-targets",
      );
    });
  });
});
