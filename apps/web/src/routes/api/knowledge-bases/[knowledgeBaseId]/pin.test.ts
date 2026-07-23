import { afterEach, describe, expect, it, vi } from "vitest";

const toggleKnowledgeBasePin = vi.fn();
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceService: vi.fn(async () => ({ toggleKnowledgeBasePin })),
}));

import { PUT } from "./pin";

afterEach(() => vi.clearAllMocks());

describe("knowledge base pin route", () => {
  it("toggles a validated knowledge base", async () => {
    toggleKnowledgeBasePin.mockResolvedValue({ id: "kb-1", name: "Docs", is_pinned: true });
    const response = await PUT({
      params: { knowledgeBaseId: "kb-1" },
      request: new Request("http://localhost?workspace_id=1", { method: "PUT" }),
    });
    expect(response.status).toBe(200);
    expect(toggleKnowledgeBasePin).toHaveBeenCalledWith("kb-1");
  });
  it("rejects an invalid path before service invocation", async () => {
    const response = await PUT({
      params: { knowledgeBaseId: "" },
      request: new Request("http://localhost?workspace_id=1", { method: "PUT" }),
    });
    expect(response.status).toBe(400);
    expect(toggleKnowledgeBasePin).not.toHaveBeenCalled();
  });
});
