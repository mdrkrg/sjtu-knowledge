import type { KnowledgeRetrieveResult } from "@sjtu-knowledge/weknora-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { retrieve } from "./chat/retrieval";
import { ChatService, type CitationParseDiagnostics } from "./chat/service";
import { setLogSinkForTests } from "./logging";

const records: Array<Record<string, unknown>> = [];

afterEach(() => {
  setLogSinkForTests();
  records.length = 0;
  vi.clearAllMocks();
});

describe("retrieval and citation observability", () => {
  it("logs a content-free no-scope retrieval terminal", async () => {
    setLogSinkForTests((record) => records.push(record as Record<string, unknown>));
    const searchMock = vi.fn();
    const context = await retrieve("private question", {
      listKnowledgeCatalog: vi.fn().mockResolvedValue({ knowledgeBases: [], files: [] }),
      client: { search: { retrieve: searchMock } },
    } as never);

    expect(context).toEqual({ sentences: [], retrievedChunks: [] });
    expect(searchMock).not.toHaveBeenCalled();
    expect(records).toContainEqual(
      expect.objectContaining({
        event: "retrieval.completed",
        outcome: "no_scope",
        query_chars: 16,
        result_count: 0,
        evidence_sentence_count: 0,
      }),
    );
    expect(JSON.stringify(records)).not.toContain("private question");
  });

  it("logs adopted and citation-resolved retrieval candidates without source text", async () => {
    setLogSinkForTests((record) => records.push(record as Record<string, unknown>));
    const markdown = "# Heading\nExact evidence.";
    const evidenceStart = markdown.indexOf("Exact");
    const results = [
      {
        id: "valid",
        knowledge_id: "knowledge-1",
        content: "Exact evidence.",
        start_at: evidenceStart,
        end_at: markdown.length,
        score: 1,
      },
      {
        id: "uncitable",
        knowledge_id: "knowledge-1",
        content: "Retrieved summary",
        start_at: 0,
        end_at: 0,
        score: 0.5,
      },
    ] as KnowledgeRetrieveResult[];
    await retrieve("question", {
      workspaceId: 1,
      listKnowledgeCatalog: vi.fn().mockResolvedValue({
        knowledgeBases: [{ id: "kb-1", name: "Base", summary_model_id: "model-1" }],
        files: [
          {
            id: "knowledge-1",
            knowledgeBaseId: "kb-1",
            parseStatus: "completed",
            enableStatus: "enabled",
          },
        ],
      }),
      client: {
        search: {
          retrieve: vi.fn().mockResolvedValue({
            rewrite_query: "question",
            intent: "kb_search",
            results,
          }),
        },
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: vi.fn((_: string, type: string) =>
            Promise.resolve({
              knowledge_id: "knowledge-1",
              content: type === "markdown" ? markdown : "{}",
            }),
          ),
          getChunk: vi.fn((id: string) => {
            const result = results.find((candidate) => candidate.id === id);
            return Promise.resolve({
              id,
              knowledge_id: "knowledge-1",
              content: result?.content,
              start_at: result?.start_at,
              end_at: result?.end_at,
            });
          }),
        },
      },
    } as never);

    const terminal = records.find((record) => record.event === "retrieval.completed");
    expect(terminal).toMatchObject({
      outcome: "evidence_ready",
      result_count: 2,
      resolved_chunk_count: 2,
      rejected_chunk_count: 0,
      citation_resolved_chunk_count: 1,
      uncitable_chunk_count: 1,
      evidence_sentence_count: 1,
      citation_resolution_counts: expect.objectContaining({ invalid_source_range: 1 }),
    });
    expect(JSON.stringify(terminal)).not.toContain("Exact evidence");
  });

  it("adopts contained and boundary-cut image results without content logs", async () => {
    setLogSinkForTests((record) => records.push(record as Record<string, unknown>));
    const image = "![sensitive](local://secret-tenant/exports/private.png)";
    const markdown = `# Heading\n${image}\nSensitive evidence.`;
    const imageStart = markdown.indexOf(image);
    const imageEnd = imageStart + image.length;
    const results = [
      {
        id: "contained",
        knowledge_id: "knowledge-1",
        content: markdown.slice(imageStart),
        start_at: imageStart,
        end_at: markdown.length,
        score: 1,
      },
      {
        id: "boundary-cut",
        knowledge_id: "knowledge-1",
        content: markdown.slice(imageStart + 1, imageEnd),
        start_at: imageStart + 1,
        end_at: imageEnd,
        score: 0.9,
      },
    ] as KnowledgeRetrieveResult[];
    const getArtifact = vi.fn((_: string, type: string) =>
      Promise.resolve({
        knowledge_id: "knowledge-1",
        content:
          type === "markdown"
            ? markdown
            : JSON.stringify({
                "local://secret-tenant/exports/private.png": {
                  serving_url: "local://secret-tenant/exports/private.png",
                  original_refs: [],
                  mime_type: "image/png",
                  size: 1,
                },
              }),
      }),
    );

    const context = await retrieve("question", {
      workspaceId: 1,
      listKnowledgeCatalog: vi.fn().mockResolvedValue({
        knowledgeBases: [{ id: "kb-1", name: "Base", summary_model_id: "model-1" }],
        files: [
          {
            id: "knowledge-1",
            knowledgeBaseId: "kb-1",
            parseStatus: "completed",
            enableStatus: "enabled",
          },
        ],
      }),
      client: {
        search: {
          retrieve: vi.fn().mockResolvedValue({
            rewrite_query: "question",
            intent: "kb_search",
            results,
          }),
        },
        knowledgeBases: { list: vi.fn().mockResolvedValue([{ id: "kb-1", tenant_id: 1 }]) },
        knowledge: {
          get: vi.fn().mockResolvedValue({
            id: "knowledge-1",
            title: "Document",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact,
          getChunk: vi.fn((id: string) => {
            const result = results.find((candidate) => candidate.id === id);
            return Promise.resolve({
              id,
              knowledge_id: "knowledge-1",
              content: result?.content,
              start_at: result?.start_at,
              end_at: result?.end_at,
            });
          }),
        },
      },
    } as never);

    expect(context.retrievedChunks.map((chunk) => chunk.chunkId)).toEqual([
      "contained",
      "boundary-cut",
    ]);
    expect(context.sentences.map((sentence) => sentence.text)).toEqual(["Sensitive evidence."]);
    const terminal = records.find((record) => record.event === "retrieval.completed");
    expect(terminal).toMatchObject({
      result_count: 2,
      resolved_chunk_count: 2,
      rejected_chunk_count: 0,
      citation_resolved_chunk_count: 1,
      uncitable_chunk_count: 1,
      input_chunk_count: 1,
      evidence_sentence_count: 1,
      citation_resolution_counts: expect.objectContaining({ rendered_range_mapping_failed: 1 }),
    });
    const citationResolutionCounts = terminal?.citation_resolution_counts as Record<string, number>;
    expect(Object.values(citationResolutionCounts).reduce((total, value) => total + value, 0)).toBe(
      1,
    );
    expect(getArtifact).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(terminal)).not.toContain("Sensitive evidence");
    expect(JSON.stringify(terminal)).not.toContain("private.png");
    expect(JSON.stringify(terminal)).not.toContain("secret-tenant");
    expect(JSON.stringify(terminal)).not.toContain("/api/documents/");
  });

  it("logs enhanced retrieval failures without query or result content", async () => {
    setLogSinkForTests((record) => records.push(record as Record<string, unknown>));
    const retrieveMock = vi.fn().mockRejectedValue(new Error("upstream unavailable"));

    await expect(
      retrieve("private failed question", {
        listKnowledgeCatalog: vi.fn().mockResolvedValue({
          knowledgeBases: [{ id: "kb-1", name: "Base", summary_model_id: "model-1" }],
          files: [
            {
              id: "knowledge-1",
              knowledgeBaseId: "kb-1",
              parseStatus: "completed",
              enableStatus: "enabled",
            },
          ],
        }),
        client: { search: { retrieve: retrieveMock } },
      } as never),
    ).rejects.toThrow("upstream unavailable");

    const terminal = records.find((record) => record.event === "retrieval.failed");
    expect(terminal).toMatchObject({
      attempt_count: 1,
      upstream: expect.objectContaining({ operation: "search.retrieve", attempt: 1 }),
    });
    expect(JSON.stringify(terminal)).not.toContain("private failed question");
    expect(JSON.stringify(terminal)).not.toContain("Retrieved summary");
  });

  it("classifies citation tags while preserving the parse result contract", () => {
    const diagnostics = {} as CitationParseDiagnostics;
    const evidence = [
      {
        id: 1,
        chunkId: "chunk",
        documentId: "document",
        sectionId: "section",
        text: "Evidence.",
        start: 0,
        end: 9,
        score: 1,
      },
    ];
    const parsed = new ChatService().parseAnswer(
      'Fact.<cite id="1"/><cite id="1"/> Unknown.<cite id="9"/>',
      evidence,
      diagnostics,
    );

    expect(parsed.references).toHaveLength(1);
    expect(diagnostics).toMatchObject({
      available_evidence_sentence_count: 1,
      observed_cite_tag_count: 3,
      syntactically_valid_tag_count: 3,
      resolved_citation_occurrence_count: 2,
      unknown_sentence_id_count: 1,
      duplicate_tag_count: 1,
      unique_reference_count: 1,
    });
  });
});
