import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  getWorkspaceService: vi.fn(),
  listKnowledgeCatalog: vi.fn(),
  getDocument: vi.fn(),
  getDocumentImage: vi.fn(),
  downloadDocument: vi.fn(),
}));

vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));
vi.mock("@/server/documents/catalog", () => ({
  downloadDocument: fixture.downloadDocument,
  getDocument: fixture.getDocument,
}));
vi.mock("@/server/documents/image-proxy", () => ({
  getDocumentImage: fixture.getDocumentImage,
}));

import { GET as getDocument } from "./[documentId]";
import { GET as downloadDocument } from "./[documentId]/download";
import { GET as getDocumentImage } from "./[documentId]/images";
import { GET as listDocuments } from "./index";

const request = (path: string): Request =>
  new Request(`http://localhost/api/documents${path}?workspace_id=10001`);
beforeEach(() => {
  vi.clearAllMocks();
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({
    listKnowledgeCatalog: fixture.listKnowledgeCatalog,
  });
});

describe("document routes", () => {
  it("uses the app principal and workspace-scoped service for document reads", async () => {
    fixture.listKnowledgeCatalog.mockResolvedValue({ knowledgeBases: [], files: [] });
    fixture.getDocument.mockResolvedValue({ id: "document-1", name: "Notes", sections: [] });
    fixture.getDocumentImage.mockResolvedValue(
      new Response(new Uint8Array([1]), { headers: { "Content-Type": "image/png" } }),
    );
    fixture.downloadDocument.mockResolvedValue(
      new Response("original", {
        headers: { "Content-Disposition": 'attachment; filename="notes.pdf"' },
      }),
    );

    const list = await listDocuments({ request: request("") });
    const detail = await getDocument({
      params: { documentId: "document-1" },
      request: request("/document-1"),
    });
    const download = await downloadDocument({
      params: { documentId: "document-1" },
      request: request("/document-1/download"),
    });
    const image = await getDocumentImage({
      params: { documentId: "document-1" },
      request: new Request(
        "http://localhost/api/documents/document-1/images?workspace_id=10001&file_path=local%3A%2F%2Fimage.png",
      ),
    });

    await expect(list.json()).resolves.toEqual({
      success: true,
      data: { knowledgeBases: [], files: [] },
    });
    await expect(detail.json()).resolves.toEqual({
      success: true,
      data: { id: "document-1", name: "Notes", sections: [] },
    });
    expect(image.status).toBe(200);
    expect(download.headers.get("Content-Disposition")).toBe('attachment; filename="notes.pdf"');
    await expect(download.text()).resolves.toBe("original");
    expect(fixture.requirePrincipal).toHaveBeenCalledTimes(4);
    expect(fixture.getWorkspaceService).toHaveBeenCalledTimes(4);
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
    expect(fixture.listKnowledgeCatalog).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.getDocument).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.getDocumentImage).toHaveBeenCalledAfter(fixture.getWorkspaceService);
    expect(fixture.downloadDocument).toHaveBeenCalledAfter(fixture.getWorkspaceService);
  });

  it("returns WORKSPACE_NOT_FOUND without document or upstream reads after membership loss", async () => {
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));

    const list = await listDocuments({ request: request("") });
    const detail = await getDocument({
      params: { documentId: "document-1" },
      request: request("/document-1"),
    });
    const download = await downloadDocument({
      params: { documentId: "document-1" },
      request: request("/document-1/download"),
    });
    const image = await getDocumentImage({
      params: { documentId: "document-1" },
      request: new Request(
        "http://localhost/api/documents/document-1/images?workspace_id=10001&file_path=local%3A%2F%2Fimage.png",
      ),
    });

    for (const response of [list, detail, download, image]) {
      expect(response.status).toBe(404);
      await expect(response.json()).resolves.toMatchObject({
        success: false,
        error: { code: "WORKSPACE_NOT_FOUND" },
      });
    }
    expect(fixture.listKnowledgeCatalog).not.toHaveBeenCalled();
    expect(fixture.getDocument).not.toHaveBeenCalled();
    expect(fixture.getDocumentImage).not.toHaveBeenCalled();
    expect(fixture.downloadDocument).not.toHaveBeenCalled();
  });
});
