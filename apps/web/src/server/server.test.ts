import { TimeoutError } from "ky";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KnowledgeBaseSummary } from "@/shared/contracts";
import { type RetrievalTimeoutError, retrieve } from "./chat/retrieval";
import {
  getDocument,
  getDocumentArtifact,
  resetDocumentArtifactCacheForTests,
} from "./documents/catalog";
import { createRequestWeKnoraSession, createService } from "./weknora/client";

afterEach(() => {
  delete process.env.WEKNORA_BASE_URL;
  delete process.env.WEKNORA_EMAIL;
  delete process.env.WEKNORA_PASSWORD;
  delete process.env.WEKNORA_RETRIEVAL_TIMEOUT_MS;
  resetDocumentArtifactCacheForTests();
});

const retrieveEnvelope = (results: unknown[] = []) => ({
  rewrite_query: "question",
  intent: "kb_search" as const,
  results,
});

const readyCatalog = (
  files: Array<{ id: string; knowledgeBaseId: string }>,
  knowledgeBases: KnowledgeBaseSummary[] = [
    ...new Set(files.map((file) => file.knowledgeBaseId)),
  ].map((id) => ({ id, name: id, summary_model_id: "model-1" })),
) => ({
  knowledgeBases,
  files: files.map((file) => ({
    ...file,
    parseStatus: "completed" as const,
    enableStatus: "enabled" as const,
  })),
});

describe("server domain", () => {
  it("requires a configured Weknora base URL for request-scoped sessions", () => {
    delete process.env.WEKNORA_BASE_URL;
    expect(() =>
      createRequestWeKnoraSession({
        tokenProvider: {
          getAccessToken: vi.fn(),
          getRefreshToken: vi.fn(),
          setTokens: vi.fn(),
          clear: vi.fn(),
        },
      }),
    ).toThrow("WEKNORA_BASE_URL must be configured");
  });

  it("enumerates file knowledge records in knowledge-base and page order", async () => {
    const knowledgeBases = vi.fn().mockResolvedValue([
      { id: "kb-a", name: "Alpha", tenant_id: 1, summary_model_id: "model-1" },
      { id: "kb-b", name: "Beta", tenant_id: 1 },
    ]);
    const list = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            id: "file-a",
            tenant_id: 1,
            type: "file",
            title: "A",
            file_name: "a.pdf",
            file_type: "PDF",
            file_size: 1,
            knowledge_base_id: "kb-a",
            parse_status: "completed",
            enable_status: "enabled",
            file_path: "local://a",
          },
          { id: "url", type: "url" },
        ],
        total: 101,
        page: 1,
        pageSize: 100,
      })
      .mockResolvedValueOnce({
        data: [{ id: "file-a", tenant_id: 1, type: "file", title: "Duplicate" }],
        total: 101,
        page: 2,
        pageSize: 100,
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: "file-b",
            tenant_id: 1,
            type: "file",
            title: "",
            file_name: "b.md",
            file_type: "Markdown",
            file_size: 2,
            knowledge_base_id: "kb-b",
            parse_status: "processing",
            enable_status: "disabled",
            file_path: "s3://b",
          },
        ],
        total: 1,
        page: 1,
        pageSize: 100,
      });

    const service = createService(
      { knowledgeBases: { list: knowledgeBases }, knowledge: { list } } as never,
      1,
      async () => {
        throw new Error("unused");
      },
    );

    await expect(service.listKnowledgeCatalog()).resolves.toEqual({
      knowledgeBases: [
        { id: "kb-a", name: "Alpha", tenant_id: 1, summary_model_id: "model-1" },
        { id: "kb-b", name: "Beta", tenant_id: 1 },
      ],
      files: [
        {
          id: "file-a",
          name: "A",
          fileType: "PDF",
          sizeBytes: 1,
          knowledgeBaseId: "kb-a",
          parseStatus: "completed",
          enableStatus: "enabled",
          filePath: "local://a",
        },
        {
          id: "file-b",
          name: "b.md",
          fileType: "Markdown",
          sizeBytes: 2,
          knowledgeBaseId: "kb-b",
          parseStatus: "processing",
          enableStatus: "disabled",
          filePath: "s3://b",
        },
      ],
    });
    list.mockClear();
    list
      .mockResolvedValueOnce({
        data: [
          {
            id: "file-a",
            tenant_id: 1,
            type: "file",
            title: "A",
            file_name: "a.pdf",
            file_type: "PDF",
            file_size: 1,
            knowledge_base_id: "kb-a",
            parse_status: "completed",
            enable_status: "enabled",
            file_path: "local://a",
          },
          { id: "url", type: "url" },
        ],
        total: 101,
        page: 1,
        pageSize: 100,
      })
      .mockResolvedValueOnce({
        data: [{ id: "file-a", tenant_id: 1, type: "file", title: "Duplicate" }],
        total: 101,
        page: 2,
        pageSize: 100,
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: "file-b",
            tenant_id: 1,
            type: "file",
            title: "",
            file_name: "b.md",
            file_type: "Markdown",
            file_size: 2,
            knowledge_base_id: "kb-b",
            parse_status: "processing",
            enable_status: "disabled",
            file_path: "s3://b",
          },
        ],
        total: 1,
        page: 1,
        pageSize: 100,
      });
    await expect(service.listKnowledgeFiles()).resolves.toEqual([
      {
        id: "file-a",
        name: "A",
        fileType: "PDF",
        sizeBytes: 1,
        knowledgeBaseId: "kb-a",
        parseStatus: "completed",
        enableStatus: "enabled",
        filePath: "local://a",
      },
      {
        id: "file-b",
        name: "b.md",
        fileType: "Markdown",
        sizeBytes: 2,
        knowledgeBaseId: "kb-b",
        parseStatus: "processing",
        enableStatus: "disabled",
        filePath: "s3://b",
      },
    ]);
    expect(knowledgeBases).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenNthCalledWith(1, "kb-a", { page: 1, pageSize: 100 });
    expect(list).toHaveBeenNthCalledWith(2, "kb-a", { page: 2, pageSize: 100 });
    expect(list).toHaveBeenNthCalledWith(3, "kb-b", { page: 1, pageSize: 100 });
    expect(list).toHaveBeenCalledTimes(3);
  });

  it("returns no files for an empty knowledge-base catalog", async () => {
    const knowledgeBases = vi.fn().mockResolvedValue([]);
    const list = vi.fn();
    const service = createService(
      { knowledgeBases: { list: knowledgeBases }, knowledge: { list } } as never,
      1,
      async () => {
        throw new Error("unused");
      },
    );

    await expect(service.listKnowledgeFiles()).resolves.toEqual([]);
    await expect(service.listKnowledgeCatalog()).resolves.toEqual({
      knowledgeBases: [],
      files: [],
    });
    expect(list).not.toHaveBeenCalled();
  });

  it("rejects knowledge pagination that makes no progress", async () => {
    const list = vi.fn().mockResolvedValue({ data: [], total: 101, page: 1, pageSize: 100 });
    const service = createService(
      {
        knowledgeBases: {
          list: vi.fn().mockResolvedValue([{ id: "kb", name: "Knowledge Base", tenant_id: 1 }]),
        },
        knowledge: { list },
      } as never,
      1,
      async () => {
        throw new Error("unused");
      },
    );

    await expect(service.listKnowledgeFiles()).rejects.toThrow(
      "Weknora knowledge pagination made no progress",
    );
  });

  it("builds ordered artifact sections and rewrites manifest-mapped images", async () => {
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve(
        type === "markdown"
          ? {
              knowledge_id: "knowledge-1",
              content:
                'Lead-in\n![complete](local://tenant/exports/complete.png)\n![suffix](tenant/exports/suffix.png)\n![reference](images/reference.png "figure")\n![removed](https://example.test/image.png)\n# Repeated\nOne\n# Repeated\nTwo',
            }
          : {
              knowledge_id: "knowledge-1",
              content: JSON.stringify({
                "local://tenant/exports/complete.png": {
                  serving_url: "local://tenant/exports/complete.png",
                  original_refs: [],
                  mime_type: "image/png",
                  size: 1,
                },
                "tenant/exports/suffix.png": {
                  serving_url: "tenant/exports/suffix.png",
                  original_refs: [],
                  mime_type: "image/png",
                  size: 1,
                },
                "local://tenant/exports/reference.png": {
                  serving_url: "local://tenant/exports/reference.png",
                  original_refs: ["images/reference.png"],
                  mime_type: "image/jpeg",
                  size: 1,
                },
              }),
            },
      ),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            file_name: "doc.md",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };

    await expect(getDocument("knowledge-1", service as never)).resolves.toEqual({
      id: "knowledge-1",
      name: "Document",
      parseAttempt: undefined,
      revision: expect.objectContaining({ mappingSchemaVersion: 4 }),
      sections: [
        {
          id: "knowledge-1-0",
          heading: "",
          level: 0,
          markdown:
            'Lead-in\n![complete](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fcomplete.png&workspace_id=1)\n![suffix](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Fsuffix.png&workspace_id=1)\n![reference](/api/documents/knowledge-1/images?file_path=local%3A%2F%2Ftenant%2Fexports%2Freference.png&workspace_id=1 "figure")\n\n',
        },
        { id: "knowledge-1-1", heading: "Repeated", level: 1, markdown: "# Repeated\nOne\n" },
        { id: "knowledge-1-2", heading: "Repeated", level: 1, markdown: "# Repeated\nTwo" },
      ],
    });
    expect(getArtifact).toHaveBeenCalledWith("knowledge-1", "markdown");
    expect(getArtifact).toHaveBeenCalledWith("knowledge-1", "image_manifest");
  });

  it("rewrites v0.9.0 resource image handles and drops unsafe ones", async () => {
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve(
        type === "markdown"
          ? {
              knowledge_id: "knowledge-1",
              content:
                "Lead-in\n![handle](resource://3f8a1c2e)\n![ref](images/resource.png)\n![escape](resource://../escape.png)",
            }
          : {
              knowledge_id: "knowledge-1",
              content: JSON.stringify({
                "resource://3f8a1c2e": {
                  serving_url: "resource://3f8a1c2e",
                  original_refs: ["images/resource.png"],
                  mime_type: "image/webp",
                  size: 1,
                },
                "resource://../escape.png": {
                  serving_url: "resource://../escape.png",
                  original_refs: [],
                  mime_type: "image/png",
                  size: 1,
                },
              }),
            },
      ),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };

    const document = await getDocument("knowledge-1", service as never);
    const rewritten =
      "/api/documents/knowledge-1/images?file_path=resource%3A%2F%2F3f8a1c2e&workspace_id=1";
    expect(document.sections).toEqual([
      {
        id: "knowledge-1-0",
        heading: "",
        level: 0,
        markdown: `Lead-in\n![handle](${rewritten})\n![ref](${rewritten})\n`,
      },
    ]);
  });

  it("removes invalid, unmapped, conflicting, and unusable manifest images", async () => {
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve(
        type === "markdown"
          ? {
              knowledge_id: "knowledge-1",
              content:
                "Before\n![invalid](invalid.png)\n![unmapped](unmapped.png)\n![http](https://example.test/image.png)\n![invalid-serving](invalid-serving.png)\n![conflict](shared.png)\nAfter\n# Heading\nText",
            }
          : {
              knowledge_id: "knowledge-1",
              content: JSON.stringify({
                "local://tenant/exports/invalid.png": { mime_type: "text/plain", size: 1 },
                "local://tenant/exports/zero.png": { mime_type: "image/png", size: 0 },
                "https://example.test/image.png": { mime_type: "image/png", size: 1 },
                "local://tenant/exports/one.png": {
                  original_refs: ["shared.png"],
                  mime_type: "image/png",
                  size: 1,
                },
                "local://tenant/exports/two.png": {
                  original_refs: ["shared.png"],
                  mime_type: "image/png",
                  size: 1,
                },
                "local://tenant/exports/invalid-serving.png": {
                  serving_url: "https://example.test/image.png",
                  original_refs: ["invalid-serving.png"],
                  mime_type: "image/png",
                  size: 1,
                },
              }),
            },
      ),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };

    await expect(getDocument("knowledge-1", service as never)).resolves.toMatchObject({
      sections: [
        { markdown: "Before\n\n\n\n\n\nAfter\n" },
        { heading: "Heading", markdown: "# Heading\nText" },
      ],
    });
  });

  it("removes images when the manifest is invalid or belongs to another knowledge record", async () => {
    const get = vi.fn().mockResolvedValue({
      id: "knowledge-1",
      title: "Document",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });

    for (const manifest of [
      { knowledge_id: "knowledge-1", content: "{" },
      { knowledge_id: "other", content: "{}" },
    ]) {
      const getArtifact = vi.fn((_: string, type: string) =>
        Promise.resolve(
          type === "markdown"
            ? {
                knowledge_id: "knowledge-1",
                content: "Text\n![image](local://tenant/exports/image.png)",
              }
            : manifest,
        ),
      );

      await expect(
        getDocument("knowledge-1", {
          workspaceId: 1,
          client: {
            knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
            knowledge: { get, getArtifact },
          },
        } as never),
      ).resolves.toMatchObject({ sections: [{ markdown: "Text\n" }] });
    }
  });

  it("rejects missing, empty, and mismatched Markdown artifacts", async () => {
    const get = vi.fn().mockResolvedValue({
      id: "knowledge-1",
      title: "Document",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });

    for (const artifact of [
      undefined,
      { knowledge_id: "other", content: "# text" },
      { knowledge_id: "knowledge-1", content: "" },
    ]) {
      const getArtifact = vi.fn((_: string, type: string) =>
        Promise.resolve(
          type === "markdown" ? artifact : { knowledge_id: "knowledge-1", content: "{}" },
        ),
      );

      await expect(
        getDocument("knowledge-1", {
          workspaceId: 1,
          client: {
            knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
            knowledge: { get, getArtifact },
          },
        } as never),
      ).rejects.toThrow();
    }
  });

  it("reads an explicit attempt without pinning the image manifest when only text is needed", async () => {
    const get = vi.fn().mockResolvedValue({
      id: "knowledge-1",
      title: "Document",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });
    const getArtifact = vi.fn((_: string, type: string, options?: { attempt?: number }) =>
      type === "markdown"
        ? Promise.resolve({
            knowledge_id: "knowledge-1",
            content: "Text",
            parse_attempt: options?.attempt ?? 1,
          })
        : Promise.reject(new Error("image manifest not found")),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: { get, getArtifact },
      },
    };

    await expect(
      getDocumentArtifact("knowledge-1", service as never, undefined, 1, true),
    ).rejects.toThrow("image manifest not found");
    const artifact = await getDocumentArtifact(
      "knowledge-1",
      service as never,
      undefined,
      1,
      false,
    );

    expect(artifact.markdown).toBe("Text");
    expect(artifact.document.parseAttempt).toBe(1);
    expect(artifact.revision.imageManifestSha256).toBeNull();
  });

  it("reuses authorized artifact projections while reauthorizing every caller", async () => {
    const get = vi.fn().mockResolvedValue({
      id: "knowledge-1",
      title: "First title",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? "😀 Source evidence." : "{}",
      }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: { get, getArtifact },
      },
    };

    const [first, concurrent] = await Promise.all([
      getDocumentArtifact("knowledge-1", service as never),
      getDocumentArtifact("knowledge-1", service as never),
    ]);
    get.mockResolvedValueOnce({
      id: "knowledge-1",
      title: "Fresh title",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
    });
    const cached = await getDocumentArtifact("knowledge-1", service as never);

    expect(getArtifact).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenCalledTimes(3);
    expect(first.sourceOffsetIndex.codeUnitRange(0, 1)).toEqual({ start: 0, end: 2 });
    expect(concurrent.markdown).toBe(cached.markdown);
    expect(cached.document.name).toBe("Fresh title");
  });

  it("refreshes the current artifact immediately when its parse attempt advances", async () => {
    let currentAttempt = 1;
    const get = vi.fn(async () => ({
      id: "knowledge-1",
      title: "Document",
      tenant_id: 1,
      knowledge_base_id: "kb-1",
      current_attempt: currentAttempt,
    }));
    const getArtifact = vi.fn((_: string, type: string, options?: { attempt?: number }) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        parse_attempt: options?.attempt,
        content: type === "markdown" ? `Attempt ${options?.attempt}` : "{}",
      }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: { get, getArtifact },
      },
    };

    const previousCurrent = await getDocumentArtifact("knowledge-1", service as never);
    currentAttempt = 2;
    const current = await getDocumentArtifact("knowledge-1", service as never);
    const previous = await getDocumentArtifact("knowledge-1", service as never, undefined, 1);

    expect(previousCurrent.document.parseAttempt).toBe(1);
    expect(current.document.parseAttempt).toBe(2);
    expect(current.markdown).toBe("Attempt 2");
    expect(previous.document.parseAttempt).toBe(1);
    // The explicit previous-attempt read pins the image manifest, so it does not reuse the
    // best-effort projection cached for the same attempt while it was current.
    expect(getArtifact).toHaveBeenCalledTimes(6);
  });

  it("expires artifact projections after a non-sliding sixty-second TTL", async () => {
    vi.useFakeTimers();
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? "Text" : "{}",
      }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };

    await getDocumentArtifact("knowledge-1", service as never);
    await vi.advanceTimersByTimeAsync(59_999);
    await getDocumentArtifact("knowledge-1", service as never);
    await vi.advanceTimersByTimeAsync(1);
    await getDocumentArtifact("knowledge-1", service as never);

    expect(getArtifact).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });

  it("isolates caller cancellation and retries rejected shared builds", async () => {
    let resolveMarkdown!: (value: { knowledge_id: string; content: string }) => void;
    const getArtifact = vi.fn((_: string, type: string) =>
      type === "markdown"
        ? new Promise<{ knowledge_id: string; content: string }>((resolve) => {
            resolveMarkdown = resolve;
          })
        : Promise.resolve({ knowledge_id: "knowledge-1", content: "{}" }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };
    const controller = new AbortController();
    const aborted = getDocumentArtifact("knowledge-1", service as never, controller.signal);
    const abortedAssertion = expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    const survivor = getDocumentArtifact("knowledge-1", service as never);
    await vi.waitFor(() => expect(resolveMarkdown).toBeTypeOf("function"));
    controller.abort();
    resolveMarkdown({ knowledge_id: "knowledge-1", content: "Shared result" });

    await abortedAssertion;
    await expect(survivor).resolves.toMatchObject({ markdown: "Shared result" });
    expect(getArtifact).toHaveBeenCalledTimes(2);

    resetDocumentArtifactCacheForTests();
    getArtifact.mockImplementation((_: string, type: string) =>
      type === "markdown"
        ? Promise.reject(new Error("failed"))
        : Promise.resolve({ knowledge_id: "knowledge-1", content: "{}" }),
    );
    await expect(getDocumentArtifact("knowledge-1", service as never)).rejects.toThrow("failed");
    getArtifact.mockImplementation((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? "Retried" : "{}",
      }),
    );
    await expect(getDocumentArtifact("knowledge-1", service as never)).resolves.toMatchObject({
      markdown: "Retried",
    });
    expect(getArtifact).toHaveBeenCalledTimes(6);
  });

  it("uses workspace-scoped keys and evicts the least recently used completed entry", async () => {
    const getArtifact = vi.fn((id: string, type: string) =>
      Promise.resolve({ knowledge_id: id, content: type === "markdown" ? `# ${id}` : "{}" }),
    );
    const service = (workspaceId: number) => ({
      workspaceId,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: workspaceId }] },
        knowledge: {
          get: async (id: string) => ({
            id,
            title: id,
            tenant_id: workspaceId,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    });

    await getDocumentArtifact("same", service(1) as never);
    await getDocumentArtifact("same", service(2) as never);
    expect(getArtifact).toHaveBeenCalledTimes(4);

    resetDocumentArtifactCacheForTests();
    getArtifact.mockClear();
    for (let index = 0; index < 32; index += 1)
      await getDocumentArtifact(`doc-${index}`, service(1) as never);
    await getDocumentArtifact("doc-0", service(1) as never);
    await getDocumentArtifact("doc-32", service(1) as never);
    await getDocumentArtifact("doc-1", service(1) as never);
    await getDocumentArtifact("doc-0", service(1) as never);
    expect(getArtifact).toHaveBeenCalledTimes(68);
  });

  it("enforces the deterministic byte budget and skips oversized admission", async () => {
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content: type === "markdown" ? "Text" : "{}",
      }),
    );
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
        },
      },
    };

    resetDocumentArtifactCacheForTests(64 * 1024 * 1024 + 1);
    await getDocumentArtifact("knowledge-1", service as never);
    await getDocumentArtifact("knowledge-1", service as never);
    expect(getArtifact).toHaveBeenCalledTimes(4);

    resetDocumentArtifactCacheForTests(32 * 1024 * 1024 + 1);
    getArtifact.mockClear();
    await getDocumentArtifact("knowledge-1", service as never);
    await getDocumentArtifact("knowledge-2", {
      ...service,
      client: {
        ...service.client,
        knowledge: {
          ...service.client.knowledge,
          get: async () => ({
            id: "knowledge-2",
            title: "Document 2",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: (id: string, type: string) =>
            Promise.resolve({ knowledge_id: id, content: type === "markdown" ? "Text 2" : "{}" }),
        },
      },
    } as never);
    await getDocumentArtifact("knowledge-1", service as never);
    expect(getArtifact).toHaveBeenCalledTimes(4);
  });

  it("uses every ready knowledge across bases sharing one model", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const listKnowledgeCatalog = vi.fn().mockResolvedValue(
      readyCatalog([
        { id: "knowledge-a", knowledgeBaseId: "kb-a" },
        { id: "knowledge-b", knowledgeBaseId: "kb-b" },
      ]),
    );

    await retrieve("question", {
      listKnowledgeCatalog,
      client: { search: { retrieve: retrieveMock } },
    } as never);

    expect(listKnowledgeCatalog).toHaveBeenCalledTimes(1);
    expect(retrieveMock).toHaveBeenCalledWith(
      {
        query: "question",
        knowledge_ids: ["knowledge-a", "knowledge-b"],
        chat_model_id: "model-1",
      },
      { timeout: 130_000 },
    );
  });

  it("deduplicates explicit scope while preserving request order", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const service = {
      listKnowledgeCatalog: vi.fn().mockResolvedValue(
        readyCatalog([
          { id: "knowledge-a", knowledgeBaseId: "kb-a" },
          { id: "knowledge-b", knowledgeBaseId: "kb-b" },
        ]),
      ),
      client: { search: { retrieve: retrieveMock } },
    };

    await retrieve("question", service as never, {
      knowledgeIds: ["knowledge-b", "knowledge-a", "knowledge-b"],
    });

    expect(retrieveMock).toHaveBeenCalledWith(
      {
        query: "question",
        knowledge_ids: ["knowledge-b", "knowledge-a"],
        chat_model_id: "model-1",
      },
      { timeout: 130_000 },
    );
  });

  it.each([
    { tagIds: ["tag-a"] },
    { knowledgeBaseIds: ["kb-a", "kb-b"], tagIds: ["tag-a"] },
  ])("rejects bare tag IDs without one explicit knowledge base", async (scope) => {
    const retrieveMock = vi.fn();
    await expect(
      retrieve(
        "question",
        {
          listKnowledgeCatalog: vi.fn(),
          client: { search: { retrieve: retrieveMock } },
        } as never,
        scope,
      ),
    ).rejects.toBeInstanceOf(Error);
    expect(retrieveMock).not.toHaveBeenCalled();
  });

  it("accepts non-empty tag IDs with one explicit knowledge base", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const service = {
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-a", knowledgeBaseId: "kb-a" }])),
      client: { search: { retrieve: retrieveMock } },
    };

    await retrieve("question", service as never, {
      knowledgeBaseId: "kb-a",
      tagIds: ["tag-a"],
    });
    expect(retrieveMock).toHaveBeenCalled();
  });

  it("forwards cross-base tags as explicitly bound mentions", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const service = {
      listKnowledgeCatalog: vi.fn().mockResolvedValue(
        readyCatalog([
          { id: "knowledge-a", knowledgeBaseId: "kb-a" },
          { id: "knowledge-b", knowledgeBaseId: "kb-b" },
        ]),
      ),
      client: { search: { retrieve: retrieveMock } },
    };
    const mentionedItems = [
      { id: "tag-a", type: "tag" as const, kb_id: "kb-a" },
      { id: "tag-b", type: "tag" as const, kb_id: "kb-b" },
    ];

    await retrieve("question", service as never, {
      knowledgeBaseIds: ["kb-a", "kb-b"],
      mentionedItems,
    });

    expect(retrieveMock).toHaveBeenCalledWith(
      {
        query: "question",
        knowledge_base_ids: ["kb-a", "kb-b"],
        mentioned_items: mentionedItems,
        chat_model_id: "model-1",
      },
      { timeout: 130_000 },
    );
  });

  it("rejects unavailable explicit scope without enhanced retrieval", async () => {
    const retrieveMock = vi.fn();
    const service = {
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-a", knowledgeBaseId: "kb-a" }])),
      client: { search: { retrieve: retrieveMock } },
    };

    await expect(
      retrieve("question", service as never, { knowledgeIds: ["knowledge-a", "knowledge-b"] }),
    ).rejects.toThrow("Invalid knowledge scope");
    expect(retrieveMock).not.toHaveBeenCalled();
  });

  it("does not invoke enhanced retrieval without enabled scope", async () => {
    const retrieveMock = vi.fn();
    await expect(
      retrieve("hello", {
        listKnowledgeCatalog: vi.fn().mockResolvedValue({ knowledgeBases: [], files: [] }),
        client: { search: { retrieve: retrieveMock } },
      } as never),
    ).resolves.toEqual({ units: [], results: [], uncitableContexts: [], snapshots: [] });
    expect(retrieveMock).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", [{ id: "kb-a", name: "A" }]],
    [
      "conflicting",
      [
        { id: "kb-a", name: "A", summary_model_id: "model-1" },
        { id: "kb-b", name: "B", summary_model_id: "model-2" },
      ],
    ],
  ])("rejects %s summary models before enhanced retrieval", async (_, knowledgeBases) => {
    const retrieveMock = vi.fn();
    const catalog = readyCatalog(
      [
        { id: "knowledge-a", knowledgeBaseId: "kb-a" },
        ...(knowledgeBases.length > 1 ? [{ id: "knowledge-b", knowledgeBaseId: "kb-b" }] : []),
      ],
      knowledgeBases,
    );

    await expect(
      retrieve("question", {
        listKnowledgeCatalog: vi.fn().mockResolvedValue(catalog),
        client: { search: { retrieve: retrieveMock } },
      } as never),
    ).rejects.toThrow("Selected knowledge bases must share one configured summary model");
    expect(retrieveMock).not.toHaveBeenCalled();
  });

  it("unwraps empty greeting responses without inventing evidence", async () => {
    const retrieveMock = vi.fn().mockResolvedValue({
      rewrite_query: "hello",
      intent: "greeting",
      results: [],
    });
    const context = await retrieve("hello", {
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
      client: { search: { retrieve: retrieveMock } },
    } as never);

    expect(context).toEqual({ units: [], results: [], uncitableContexts: [], snapshots: [] });
  });

  it("uses a configurable retrieval timeout above the provider deadline", async () => {
    process.env.WEKNORA_RETRIEVAL_TIMEOUT_MS = "150000";
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());

    await retrieve("question", {
      listKnowledgeCatalog: vi
        .fn()
        .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
      client: { search: { retrieve: retrieveMock } },
    } as never);

    expect(retrieveMock).toHaveBeenCalledWith(
      { query: "question", knowledge_ids: ["knowledge-1"], chat_model_id: "model-1" },
      { timeout: 150_000 },
    );
  });

  it("forwards prior conversation history for query understanding", async () => {
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());
    const history = [
      { role: "user" as const, content: "Where is the login page?" },
      { role: "assistant" as const, content: "It is under Account." },
    ];

    await retrieve(
      "How do I fix it?",
      {
        listKnowledgeCatalog: vi
          .fn()
          .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
        client: { search: { retrieve: retrieveMock } },
      } as never,
      undefined,
      undefined,
      history,
    );

    expect(retrieveMock).toHaveBeenCalledWith(
      {
        query: "How do I fix it?",
        knowledge_ids: ["knowledge-1"],
        chat_model_id: "model-1",
        history,
      },
      { timeout: 130_000 },
    );
  });

  it("maps SDK timeouts to a typed retrieval timeout", async () => {
    process.env.WEKNORA_RETRIEVAL_TIMEOUT_MS = "45000";
    const retrieveMock = vi
      .fn()
      .mockRejectedValue(new TimeoutError(new Request("https://weknora.test/knowledge-retrieve")));

    await expect(
      retrieve("question", {
        listKnowledgeCatalog: vi
          .fn()
          .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
        client: { search: { retrieve: retrieveMock } },
      } as never),
    ).rejects.toMatchObject({
      name: "RetrievalTimeoutError",
      code: "retrieval_timeout",
      timeoutMs: 45_000,
      message: "资料检索超时，请重试。",
    } satisfies Partial<RetrievalTimeoutError>);
  });

  it("forwards the exact abort signal to enhanced retrieval", async () => {
    const controller = new AbortController();
    const retrieveMock = vi.fn().mockResolvedValue(retrieveEnvelope());

    await retrieve(
      "question",
      {
        listKnowledgeCatalog: vi
          .fn()
          .mockResolvedValue(readyCatalog([{ id: "knowledge-1", knowledgeBaseId: "kb-1" }])),
        client: { search: { retrieve: retrieveMock } },
      } as never,
      undefined,
      controller.signal,
    );

    expect(retrieveMock).toHaveBeenCalledWith(
      { query: "question", knowledge_ids: ["knowledge-1"], chat_model_id: "model-1" },
      { signal: controller.signal, timeout: 130_000 },
    );
  });
});
