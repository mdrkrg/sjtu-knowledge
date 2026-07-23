import { afterEach, describe, expect, it, vi } from "vitest";

const deleteKnowledgeFile = vi.fn();
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceService: vi.fn(async () => ({ deleteKnowledgeFile })),
}));

import { DELETE } from "./index";

afterEach(() => vi.clearAllMocks());

describe("DELETE knowledge file", () => {
  it("forwards validated workspace, knowledge base, and document IDs", async () => {
    const response = await DELETE({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001", { method: "DELETE" }),
    });
    expect(response.status).toBe(204);
    expect(deleteKnowledgeFile).toHaveBeenCalledWith("kb-a", "doc-a");
  });

  it("rejects empty path IDs before service invocation", async () => {
    const response = await DELETE({
      params: { knowledgeBaseId: "kb-a", documentId: "" },
      request: new Request("http://localhost?workspace_id=10001", { method: "DELETE" }),
    });
    expect(response.status).toBe(400);
    expect(deleteKnowledgeFile).not.toHaveBeenCalled();
  });
});
