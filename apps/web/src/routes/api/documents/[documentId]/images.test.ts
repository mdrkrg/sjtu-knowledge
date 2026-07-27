import { afterEach, describe, expect, it, vi } from "vitest";
import { getDocumentImage } from "@/server/documents/image-proxy";

afterEach(() => {
  delete process.env.WEKNORA_BASE_URL;
  delete process.env.WEKNORA_EMAIL;
  delete process.env.WEKNORA_PASSWORD;
});

const manifest = () =>
  JSON.stringify({
    "tenant/exports/image.png": {
      serving_url: "tenant/exports/image.png",
      original_refs: ["images/image.png"],
      mime_type: "image/png",
      size: 1,
    },
    "local://tenant/exports/other.png": {
      original_refs: ["images/shared.png"],
      mime_type: "image/png",
      size: 1,
    },
    "local://tenant/exports/conflict.png": {
      original_refs: ["images/shared.png"],
      mime_type: "image/png",
      size: 1,
    },
  });

const serviceFor = (markdown = "![image](images/image.png)", downloadFile = vi.fn()) => ({
  workspaceId: 1,
  client: {
    knowledgeBases: {
      list: vi.fn().mockResolvedValue([{ id: "knowledge-base/1", tenant_id: 1 }]),
      downloadFile,
    },
    knowledge: {
      get: vi.fn().mockResolvedValue({
        id: "knowledge-1",
        tenant_id: 1,
        knowledge_base_id: "knowledge-base/1",
      }),
      getArtifact: vi.fn((_: string, type: string) =>
        Promise.resolve(
          type === "markdown"
            ? { knowledge_id: "knowledge-1", content: markdown }
            : { knowledge_id: "knowledge-1", content: manifest() },
        ),
      ),
    },
  },
});

describe("document image proxy", () => {
  it("downloads only a manifest-mapped serving path through the document knowledge base", async () => {
    const downloadFile = vi
      .fn()
      .mockResolvedValue(
        new Response(new Uint8Array([1]), { headers: { "Content-Type": "image/png" } }),
      );

    const response = await getDocumentImage(
      "knowledge-1",
      "local://tenant/exports/image.png",
      serviceFor(undefined, downloadFile) as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=300");
    await expect(response.arrayBuffer()).resolves.toHaveProperty("byteLength", 1);
    expect(downloadFile).toHaveBeenCalledWith(
      "knowledge-base/1",
      "local://tenant/exports/image.png",
    );
  });

  it("does not request unmapped or conflicting serving paths", async () => {
    const downloadFile = vi.fn();
    for (const filePath of [
      "local://tenant/exports/missing.png",
      "local://tenant/exports/conflict.png",
    ]) {
      const response = await getDocumentImage(
        "knowledge-1",
        filePath,
        serviceFor("![shared](images/shared.png)", downloadFile) as never,
      );
      expect(response.status).toBe(404);
    }
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it.each([
    new Response(null, { status: 404 }),
    new Response(new Uint8Array([1]), { headers: { "Content-Type": "text/plain" } }),
    new Response(new Uint8Array(), { headers: { "Content-Type": "image/png" } }),
  ])("returns 404 for unavailable upstream images", async (upstream) => {
    const downloadFile = vi.fn().mockResolvedValue(upstream);

    const response = await getDocumentImage(
      "knowledge-1",
      "local://tenant/exports/image.png",
      serviceFor(undefined, downloadFile) as never,
    );

    expect(response.status).toBe(404);
  });

  it("returns 404 when the upstream image download fails", async () => {
    const downloadFile = vi.fn().mockRejectedValue(new Error("download failed"));

    const response = await getDocumentImage(
      "knowledge-1",
      "local://tenant/exports/image.png",
      serviceFor(undefined, downloadFile) as never,
    );

    expect(response.status).toBe(404);
  });
});
