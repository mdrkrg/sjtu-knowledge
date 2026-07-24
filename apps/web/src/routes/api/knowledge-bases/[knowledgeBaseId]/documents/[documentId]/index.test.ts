import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  deleteKnowledgeFile: vi.fn(),
  requirePrincipal: vi.fn(async () => ({ userId: "user-1" })),
  getWorkspaceService: vi.fn(),
}));
fixture.getWorkspaceService.mockImplementation(async () => ({
  deleteKnowledgeFile: fixture.deleteKnowledgeFile,
}));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: vi.fn() }));
vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));

import { DELETE } from "./index";

const { deleteKnowledgeFile } = fixture;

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
