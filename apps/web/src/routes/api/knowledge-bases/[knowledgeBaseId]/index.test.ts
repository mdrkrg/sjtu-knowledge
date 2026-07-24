import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  getKnowledgeBase: vi.fn(),
  updateKnowledgeBase: vi.fn(),
  deleteKnowledgeBase: vi.fn(),
  requirePrincipal: vi.fn(async () => ({ userId: "user-1" })),
  getWorkspaceService: vi.fn(),
}));
fixture.getWorkspaceService.mockImplementation(async () => ({
  getKnowledgeBase: fixture.getKnowledgeBase,
  updateKnowledgeBase: fixture.updateKnowledgeBase,
  deleteKnowledgeBase: fixture.deleteKnowledgeBase,
}));
vi.mock("@/server/auth/csrf", () => ({ requireCsrf: vi.fn() }));
vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/auth/session", () => ({ authErrorResponse: () => undefined }));

import { DELETE, GET, PUT } from "./index";

const { getKnowledgeBase, updateKnowledgeBase, deleteKnowledgeBase } = fixture;

afterEach(() => vi.clearAllMocks());

const params = { knowledgeBaseId: "kb/a" };
describe("knowledge base detail routes", () => {
  it("gets and encodes service IDs", async () => {
    getKnowledgeBase.mockResolvedValue({ id: "kb/a", name: "Docs" });
    const response = await GET({ params, request: new Request("http://localhost?workspace_id=1") });
    expect(response.status).toBe(200);
    expect(getKnowledgeBase).toHaveBeenCalledWith("kb/a");
  });
  it("updates only an allowed payload", async () => {
    updateKnowledgeBase.mockResolvedValue({ id: "kb/a", name: "Docs" });
    const response = await PUT({
      params,
      request: new Request("http://localhost?workspace_id=1", {
        method: "PUT",
        body: JSON.stringify({ description: "updated" }),
        headers: { "Content-Type": "application/json" },
      }),
    });
    expect(response.status).toBe(200);
    expect(updateKnowledgeBase).toHaveBeenCalledWith("kb/a", { description: "updated" });
  });
  it("rejects invalid path and update body before service mutations", async () => {
    const noPath = await DELETE({
      params: { knowledgeBaseId: "" },
      request: new Request("http://localhost?workspace_id=1", { method: "DELETE" }),
    });
    const immutableType = await PUT({
      params,
      request: new Request("http://localhost?workspace_id=1", {
        method: "PUT",
        body: JSON.stringify({ type: "faq" }),
        headers: { "Content-Type": "application/json" },
      }),
    });
    expect(noPath.status).toBe(400);
    expect(immutableType.status).toBe(400);
    expect(deleteKnowledgeBase).not.toHaveBeenCalled();
    expect(updateKnowledgeBase).not.toHaveBeenCalled();
  });
  it("returns 204 after deleting", async () => {
    deleteKnowledgeBase.mockResolvedValue(undefined);
    const response = await DELETE({
      params,
      request: new Request("http://localhost?workspace_id=1"),
    });
    expect(response.status).toBe(204);
  });
});
