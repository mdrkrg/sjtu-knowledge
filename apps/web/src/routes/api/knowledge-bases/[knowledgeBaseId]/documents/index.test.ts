import { afterEach, describe, expect, it, vi } from "vitest";

const uploadKnowledgeFile = vi.fn();
vi.mock("@/server/weknora/client", () => ({
  getWorkspaceService: vi.fn(async () => ({ uploadKnowledgeFile })),
}));

import { POST } from "./index";

afterEach(() => vi.clearAllMocks());

describe("POST knowledge-base documents", () => {
  it("uploads exactly one original File", async () => {
    const file = new File(["notes"], "notes.pdf", { type: "application/pdf" });
    uploadKnowledgeFile.mockResolvedValue({ id: "doc-1" });
    const form = new FormData();
    form.append("file", file, file.name);
    const request = {
      url: "http://localhost/api/knowledge-bases/kb-a/documents?workspace_id=10001",
      formData: async () => form,
    } as Request;
    const response = await POST({ params: { knowledgeBaseId: "kb-a" }, request });
    expect(response.status).toBe(201);
    expect(uploadKnowledgeFile).toHaveBeenCalledWith("kb-a", expect.any(File));
    expect(uploadKnowledgeFile.mock.calls[0]?.[1].name).toBe("notes.pdf");
  });

  it("rejects absent or multiple files before service invocation", async () => {
    const absent = new FormData();
    const absentResponse = await POST({
      params: { knowledgeBaseId: "kb-a" },
      request: new Request("http://localhost?workspace_id=10001", { method: "POST", body: absent }),
    });
    const multiple = new FormData();
    multiple.append("file", new File(["a"], "a.txt"), "a.txt");
    multiple.append("file", new File(["b"], "b.txt"), "b.txt");
    const multipleResponse = await POST({
      params: { knowledgeBaseId: "kb-a" },
      request: new Request("http://localhost?workspace_id=10001", {
        method: "POST",
        body: multiple,
      }),
    });
    expect(absentResponse.status).toBe(400);
    expect(multipleResponse.status).toBe(400);
    expect(uploadKnowledgeFile).not.toHaveBeenCalled();
  });
});
