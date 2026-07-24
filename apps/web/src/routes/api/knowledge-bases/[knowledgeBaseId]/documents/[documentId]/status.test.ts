import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  getWorkspaceService: vi.fn(),
  getKnowledgeFileStatus: vi.fn(),
}));
vi.mock("@/server/auth/principal", () => ({ requirePrincipal: fixture.requirePrincipal }));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceServiceForPrincipal: fixture.getWorkspaceService,
}));

import { GET } from "./status";

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({
    getKnowledgeFileStatus: fixture.getKnowledgeFileStatus,
  });
});

describe("GET knowledge-file status", () => {
  it("forwards the routed KB and document IDs", async () => {
    fixture.getKnowledgeFileStatus.mockResolvedValue({ id: "doc-a", parseStatus: "processing" });
    const response = await GET({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001"),
    });
    expect(response.status).toBe(200);
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
    expect(fixture.getKnowledgeFileStatus).toHaveBeenCalledWith("kb-a", "doc-a");
  });

  it("returns enriched processing metadata", async () => {
    fixture.getKnowledgeFileStatus.mockResolvedValue({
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
      success: true,
      data: {
        currentAttempt: 1,
        currentStage: "embedding",
        trace: { children: [{ spanId: "embedding" }] },
      },
    });
  });

  it("returns not-found membership errors", async () => {
    fixture.getKnowledgeFileStatus.mockRejectedValue(new Error("Document not found: doc-a"));
    const response = await GET({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001"),
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: { code: "DOCUMENT_NOT_FOUND" },
    });
  });

  it("preserves knowledge-base not-found semantics", async () => {
    fixture.getKnowledgeFileStatus.mockRejectedValue(new Error("Knowledge base not found: kb-a"));
    const response = await GET({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001"),
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: { code: "KNOWLEDGE_BASE_NOT_FOUND" },
    });
  });

  it("does not access document state when workspace membership fails", async () => {
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));
    const response = await GET({
      params: { knowledgeBaseId: "kb-a", documentId: "doc-a" },
      request: new Request("http://localhost?workspace_id=10001"),
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: { code: "WORKSPACE_NOT_FOUND" },
    });
    expect(fixture.getKnowledgeFileStatus).not.toHaveBeenCalled();
  });
});
