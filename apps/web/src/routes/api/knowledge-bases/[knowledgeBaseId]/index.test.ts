import { afterEach, describe, expect, it, vi } from "vitest";

const getKnowledgeBase = vi.fn();
const updateKnowledgeBase = vi.fn();
const deleteKnowledgeBase = vi.fn();
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceService: vi.fn(async () => ({
    getKnowledgeBase,
    updateKnowledgeBase,
    deleteKnowledgeBase,
  })),
}));

import { DELETE, GET, PUT } from "./index";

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
