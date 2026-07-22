import { afterEach, describe, expect, it, vi } from "vitest";

const getKnowledgeFileStatus = vi.fn();
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceService: vi.fn(async () => ({ getKnowledgeFileStatus })),
}));

import { GET } from "./status";

afterEach(() => vi.clearAllMocks());

describe("GET knowledge-file status", () => {
  it("forwards the routed KB and document IDs", async () => {
    getKnowledgeFileStatus.mockResolvedValue({ id: "doc-a", parseStatus: "processing" });
    const response = await GET({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001"),
    });
    expect(response.status).toBe(200);
    expect(getKnowledgeFileStatus).toHaveBeenCalledWith("kb-a", "doc-a");
  });

  it("returns enriched processing metadata", async () => {
    getKnowledgeFileStatus.mockResolvedValue({
      id: "doc-a",
      parseStatus: "processing",
      currentAttempt: 1,
      currentStage: "embedding",
      trace: { spanId: "root", children: [{ spanId: "embedding", children: [] }] },
    });
    const response = await GET({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001"),
    });

    await expect(response.json()).resolves.toMatchObject({
      currentAttempt: 1,
      currentStage: "embedding",
      trace: { children: [{ spanId: "embedding" }] },
    });
  });

  it("returns not-found membership errors", async () => {
    getKnowledgeFileStatus.mockRejectedValue(new Error("Document not found: doc-a"));
    const response = await GET({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001"),
    });
    expect(response.status).toBe(404);
  });
});
