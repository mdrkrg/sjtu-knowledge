import { describe, expect, it, vi } from "vitest";
import { InvalidKnowledgeScopeError, retrieve } from "./retrieval";

const scopeService = (returnedIds: string[], withSegments = false) => {
  const files = [
    { id: "a", knowledgeBaseId: "kb-a" },
    { id: "b", knowledgeBaseId: "kb-a" },
    { id: "c", knowledgeBaseId: "kb-b" },
    { id: "d", knowledgeBaseId: "kb-b" },
  ].map((file) => ({ ...file, parseStatus: "completed", enableStatus: "enabled" }));
  const search = vi.fn().mockResolvedValue({
    rewrite_query: "question",
    intent: "kb_search",
    results: returnedIds.map((id) => ({
      id: `result-${id}`,
      knowledge_id: id,
      content: "Evidence.",
      content_segments: withSegments
        ? [
            {
              text: "Evidence.",
              chunk_id: `chunk-${id}`,
              knowledge_id: id,
              source_start: 0,
              source_end: 9,
              chunk_type: "text",
            },
          ]
        : [],
      score: 1,
      match_type: "vector",
    })),
  });
  return {
    listKnowledgeCatalog: vi.fn().mockResolvedValue({
      knowledgeBases: ["kb-a", "kb-b"].map((id) => ({
        id,
        name: id,
        summary_model_id: "model-1",
      })),
      files,
    }),
    client: {
      search: { retrieve: search },
      knowledge: { get: vi.fn(), getChunk: vi.fn() },
    },
  };
};

describe("retrieval response scope", () => {
  it.each([
    { name: "selected document", scope: { knowledgeIds: ["a"] }, returnedIds: ["a"] },
    { name: "explicit KB", scope: { knowledgeBaseId: "kb-a" }, returnedIds: ["a", "b"] },
    { name: "explicit KB list", scope: { knowledgeBaseIds: ["kb-a"] }, returnedIds: ["b"] },
    {
      name: "document and another whole KB",
      scope: { knowledgeIds: ["a"], knowledgeBaseIds: ["kb-b"] },
      returnedIds: ["a", "c", "d"],
    },
    { name: "implicit available scope", scope: {}, returnedIds: ["a", "b", "c", "d"] },
  ])("accepts results within $name", async ({ scope, returnedIds }) => {
    const service = scopeService(returnedIds);
    const context = await retrieve("question", service as never, scope);

    expect(context.snapshots.map((snapshot) => snapshot.knowledgeId)).toEqual(returnedIds);
  });

  it.each([
    { name: "same-KB sibling", scope: { knowledgeIds: ["a"] }, returnedIds: ["a", "b"] },
    {
      name: "same-KB sibling in mixed scope",
      scope: { knowledgeIds: ["a"], knowledgeBaseIds: ["kb-b"] },
      returnedIds: ["a", "c", "b"],
    },
    {
      name: "document outside the explicitly selected KB",
      scope: { knowledgeBaseId: "kb-a" },
      returnedIds: ["c"],
    },
  ])("rejects $name before loading evidence", async ({ scope, returnedIds }) => {
    const service = scopeService(returnedIds, true);

    await expect(retrieve("question", service as never, scope)).rejects.toBeInstanceOf(
      InvalidKnowledgeScopeError,
    );
    expect(service.client.knowledge.get).not.toHaveBeenCalled();
    expect(service.client.knowledge.getChunk).not.toHaveBeenCalled();
  });

  it("does not search when the explicit document scope is empty", async () => {
    const service = scopeService(["b"]);

    await expect(
      retrieve("question", service as never, { knowledgeIds: [] }),
    ).resolves.toMatchObject({ snapshots: [], uncitableContexts: [] });
    expect(service.client.search.retrieve).not.toHaveBeenCalled();
  });

  it("still validates the parent KB of an explicitly selected document", async () => {
    const service = scopeService(["a"]);
    service.listKnowledgeCatalog.mockResolvedValue({
      knowledgeBases: [],
      files: [
        {
          id: "a",
          knowledgeBaseId: "missing-kb",
          parseStatus: "completed",
          enableStatus: "enabled",
        },
      ],
    });

    await expect(
      retrieve("question", service as never, { knowledgeIds: ["a"] }),
    ).rejects.toBeInstanceOf(InvalidKnowledgeScopeError);
    expect(service.client.search.retrieve).not.toHaveBeenCalled();
  });
});
