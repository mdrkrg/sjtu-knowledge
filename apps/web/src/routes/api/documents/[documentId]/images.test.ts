import { afterEach, describe, expect, it, vi } from "vitest";
import { getDocumentImage } from "./images";

afterEach(() => {
  delete process.env.WEKNORA_BASE_URL;
  delete process.env.WEKNORA_API_KEY;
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

const serviceFor = (markdown = "![image](images/image.png)") => ({
  client: {
    knowledge: {
      get: vi.fn().mockResolvedValue({ knowledge_base_id: "knowledge-base/1" }),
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
    process.env.WEKNORA_BASE_URL = "http://weknora.internal/";
    process.env.WEKNORA_API_KEY = "secret";
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(new Uint8Array([1]), { headers: { "Content-Type": "image/png" } }),
      );

    const response = await getDocumentImage(
      "knowledge-1",
      "local://tenant/exports/image.png",
      serviceFor() as never,
      fetcher,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=300");
    await expect(response.arrayBuffer()).resolves.toHaveProperty("byteLength", 1);
    expect(fetcher).toHaveBeenCalledWith(
      "http://weknora.internal/api/v1/knowledge-bases/knowledge-base%2F1/files?file_path=local%3A%2F%2Ftenant%2Fexports%2Fimage.png",
      { headers: { "X-API-Key": "secret" } },
    );
  });

  it("does not request unmapped or conflicting serving paths", async () => {
    process.env.WEKNORA_BASE_URL = "http://weknora.internal";
    process.env.WEKNORA_API_KEY = "secret";
    const fetcher = vi.fn();
    for (const filePath of [
      "local://tenant/exports/missing.png",
      "local://tenant/exports/conflict.png",
    ]) {
      const response = await getDocumentImage(
        "knowledge-1",
        filePath,
        serviceFor("![shared](images/shared.png)") as never,
        fetcher,
      );
      expect(response.status).toBe(404);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    new Response(null, { status: 404 }),
    new Response(new Uint8Array([1]), { headers: { "Content-Type": "text/plain" } }),
    new Response(new Uint8Array(), { headers: { "Content-Type": "image/png" } }),
  ])("returns 404 for unavailable upstream images", async (upstream) => {
    process.env.WEKNORA_BASE_URL = "http://weknora.internal";
    process.env.WEKNORA_API_KEY = "secret";
    const fetcher = vi.fn().mockResolvedValue(upstream);

    const response = await getDocumentImage(
      "knowledge-1",
      "local://tenant/exports/image.png",
      serviceFor() as never,
      fetcher,
    );

    expect(response.status).toBe(404);
  });
});
