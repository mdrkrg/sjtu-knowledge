import { afterEach, describe, expect, it, vi } from "vitest";

const listKnowledgeBases = vi.fn();
const createKnowledgeBase = vi.fn();
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceService: vi.fn(async () => ({ listKnowledgeBases, createKnowledgeBase })),
}));

import { GET, POST } from "./index";

afterEach(() => vi.clearAllMocks());

describe("knowledge base collection routes", () => {
  it("lists a validated workspace catalog", async () => {
    listKnowledgeBases.mockResolvedValue([{ id: "kb-1", name: "Docs" }]);
    const response = await GET({ request: new Request("http://localhost?workspace_id=10001") });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([{ id: "kb-1", name: "Docs" }]);
  });

  it("creates only validated basic fields", async () => {
    createKnowledgeBase.mockResolvedValue({ id: "kb-1", name: "Docs" });
    const response = await POST({
      request: new Request("http://localhost?workspace_id=10001", {
        method: "POST",
        body: JSON.stringify({ name: " Docs ", description: "x", type: "faq" }),
        headers: { "Content-Type": "application/json" },
      }),
    });
    expect(response.status).toBe(201);
    expect(createKnowledgeBase).toHaveBeenCalledWith({
      name: "Docs",
      description: "x",
      type: "faq",
    });
  });

  it("rejects malformed workspaces and writes before service invocation", async () => {
    const invalidWorkspace = await POST({
      request: new Request("http://localhost?workspace_id=0", { method: "POST", body: "{}" }),
    });
    const invalidBody = await POST({
      request: new Request("http://localhost?workspace_id=1", {
        method: "POST",
        body: JSON.stringify({ name: "x", type: "faq", extra: true }),
        headers: { "Content-Type": "application/json" },
      }),
    });
    expect(invalidWorkspace.status).toBe(400);
    expect(invalidBody.status).toBe(400);
    expect(createKnowledgeBase).not.toHaveBeenCalled();
  });
});
