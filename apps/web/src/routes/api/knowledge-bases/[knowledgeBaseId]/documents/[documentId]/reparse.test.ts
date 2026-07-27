import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  reparseKnowledgeFile: vi.fn(),
  getWorkspaceService: vi.fn(),
}));
fixture.getWorkspaceService.mockImplementation(async () => ({
  reparseKnowledgeFile: fixture.reparseKnowledgeFile,
}));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: vi.fn() }));
vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: vi.fn(async () => ({ userId: "user-1" })),
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));

import { POST } from "./reparse";

afterEach(() => vi.clearAllMocks());

describe("POST knowledge-file reparse", () => {
  it("forwards validated workspace, knowledge base, and document IDs", async () => {
    fixture.reparseKnowledgeFile.mockResolvedValue({ id: "doc-a", parseStatus: "pending" });
    const response = await POST({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001", { method: "POST" }),
    });
    expect(response.status).toBe(200);
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith({ userId: "user-1" }, 10001);
    expect(fixture.reparseKnowledgeFile).toHaveBeenCalledWith("kb-a", "doc-a");
  });

  it("uses identical not-found semantics for ownership mismatches", async () => {
    fixture.reparseKnowledgeFile.mockRejectedValue(new Error("Document not found: doc-a"));
    const response = await POST({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001", { method: "POST" }),
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "DOCUMENT_NOT_FOUND", message: "Document not found" },
    });
  });
});
