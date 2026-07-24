import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  requireCsrf: vi.fn(),
  getWorkspaceService: vi.fn(),
  uploadKnowledgeFile: vi.fn(),
}));
vi.mock("@/server/auth/principal", () => ({ requirePrincipal: fixture.requirePrincipal }));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: fixture.requireCsrf }));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceServiceForPrincipal: fixture.getWorkspaceService,
}));

import { WorkspaceAuthorizationError } from "@/server/weknora/errors";
import { POST } from "./index";

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({
    uploadKnowledgeFile: fixture.uploadKnowledgeFile,
  });
});

describe("POST knowledge-base documents", () => {
  it("uploads exactly one original File", async () => {
    const file = new File(["notes"], "notes.pdf", { type: "application/pdf" });
    fixture.uploadKnowledgeFile.mockResolvedValue({ id: "doc-1" });
    const form = new FormData();
    form.append("file", file, file.name);
    const request = {
      url: "http://localhost/api/knowledge-bases/kb-a/documents?workspace_id=10001",
      method: "POST",
      headers: new Headers({ Origin: "http://localhost" }),
      formData: async () => form,
    } as Request;
    const response = await POST({ params: { knowledgeBaseId: "kb-a" }, request });
    expect(response.status).toBe(201);
    expect(fixture.requireCsrf).toHaveBeenCalledBefore(fixture.requirePrincipal);
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
    expect(fixture.uploadKnowledgeFile).toHaveBeenCalledWith("kb-a", expect.any(File));
    expect(fixture.uploadKnowledgeFile.mock.calls[0]?.[1].name).toBe("notes.pdf");
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      data: { id: "doc-1" },
    });
  });

  it("rejects absent or multiple files before service invocation", async () => {
    const absent = new FormData();
    const absentResponse = await POST({
      params: { knowledgeBaseId: "kb-a" },
      request: new Request("http://localhost?workspace_id=10001", {
        method: "POST",
        headers: { Origin: "http://localhost" },
        body: absent,
      }),
    });
    const multiple = new FormData();
    multiple.append("file", new File(["a"], "a.txt"), "a.txt");
    multiple.append("file", new File(["b"], "b.txt"), "b.txt");
    const multipleResponse = await POST({
      params: { knowledgeBaseId: "kb-a" },
      request: new Request("http://localhost?workspace_id=10001", {
        method: "POST",
        headers: { Origin: "http://localhost" },
        body: multiple,
      }),
    });
    expect(absentResponse.status).toBe(400);
    expect(multipleResponse.status).toBe(400);
    expect(fixture.uploadKnowledgeFile).not.toHaveBeenCalled();
  });

  it("checks membership before upstream upload and maps workspace absence", async () => {
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));
    const form = new FormData();
    form.append("file", new File(["notes"], "notes.pdf"), "notes.pdf");
    const response = await POST({
      params: { knowledgeBaseId: "kb-a" },
      request: {
        url: "http://localhost?workspace_id=10001",
        method: "POST",
        headers: new Headers({ Origin: "http://localhost" }),
        formData: async () => form,
      } as Request,
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: { code: "WORKSPACE_NOT_FOUND" },
    });
    expect(fixture.uploadKnowledgeFile).not.toHaveBeenCalled();
  });

  it("preserves knowledge-base not-found semantics", async () => {
    fixture.getWorkspaceService.mockResolvedValue({
      uploadKnowledgeFile: vi.fn(async () => {
        throw new Error("Knowledge base not found: kb-a");
      }),
    });
    const form = new FormData();
    form.append("file", new File(["notes"], "notes.pdf"), "notes.pdf");
    const response = await POST({
      params: { knowledgeBaseId: "kb-a" },
      request: {
        url: "http://localhost?workspace_id=10001",
        method: "POST",
        headers: new Headers({ Origin: "http://localhost" }),
        formData: async () => form,
      } as Request,
    });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: { code: "KNOWLEDGE_BASE_NOT_FOUND" },
    });
  });

  it("maps viewer authorization failures to WORKSPACE_FORBIDDEN", async () => {
    fixture.uploadKnowledgeFile.mockRejectedValue(new WorkspaceAuthorizationError());
    const form = new FormData();
    form.append("file", new File(["notes"], "notes.pdf"), "notes.pdf");
    const response = await POST({
      params: { knowledgeBaseId: "kb-a" },
      request: {
        url: "http://localhost?workspace_id=10001",
        method: "POST",
        headers: new Headers({ Origin: "http://localhost" }),
        formData: async () => form,
      } as Request,
    });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      error: { code: "WORKSPACE_FORBIDDEN", retryable: false },
    });
  });
});
