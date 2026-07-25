import { describe, expect, it } from "vitest";
import type { ArtifactRevision, CitationSpan } from "@/shared/contracts";
import { deriveCitationPoints, locateCitationSpans } from "./citationPoints";
import type { ChatMessage, FileAsset } from "./model";

const revision: ArtifactRevision = {
  markdownSha256: "markdown-v1",
  imageManifestSha256: null,
  mappingSchemaVersion: 2,
};

const file = (id: string, markdown: string, currentRevision = revision): FileAsset => ({
  id,
  name: id,
  kind: "Markdown",
  sizeBytes: 1,
  category: "",
  path: id,
  tags: [],
  status: "ready",
  statusDetail: "",
  parseStatus: "completed",
  enableStatus: "enabled",
  errorMessage: "",
  createdAt: "",
  updatedAt: "",
  processedAt: null,
  currentStage: null,
  currentAttempt: null,
  knowledgeBaseId: "kb",
  backendDocumentId: id,
  retrievalSelected: true,
  documentLoadStatus: "loaded",
  document: {
    revision: currentRevision,
    sections: [{ id: "section", heading: "Section", level: 1, markdown }],
  },
});

const span = (documentId: string, start: number, text: string): CitationSpan => ({
  documentId,
  sectionId: "section",
  chunkId: `chunk-${start}`,
  revision,
  source: { start, end: start + text.length, text },
  rendered: { start, end: start + text.length, text },
});

const message = (spans: CitationSpan[]): ChatMessage => ({
  id: "message",
  role: "assistant",
  deliveryState: "complete",
  references: [
    {
      id: "reference",
      version: 2,
      snapshot: { text: "complete snapshot", raw: "complete raw snapshot" },
      kind: "sentence",
      spans,
    },
  ],
  content: [{ type: "claim", text: "Claim.", referenceIds: ["reference"], citations: [] }],
});

describe("versioned citation points", () => {
  it("keeps one citation point with deterministic multi-span navigation", () => {
    const value = deriveCitationPoints(message([span("b", 0, "Beta"), span("a", 6, "Alpha")]), [
      file("a", "Start Alpha"),
      file("b", "Beta end"),
    ]);
    const part = value.content[0];
    const point = part?.type === "claim" ? part.citations[0] : undefined;

    expect(point).toMatchObject({
      referenceIds: ["reference"],
      snapshot: { text: "complete snapshot", raw: "complete raw snapshot" },
      fileId: "a",
    });
    expect(point?.spans.map((item) => item.documentId)).toEqual(["a", "b"]);
    expect(
      locateCitationSpans(point!, [file("a", "Start Alpha"), file("b", "Beta end")]),
    ).toMatchObject({
      valid: [{ documentId: "a" }, { documentId: "b" }],
      invalid: [],
    });
  });

  it("never guesses after a revision change and permits partial validity", () => {
    const value = deriveCitationPoints(message([span("a", 0, "Valid"), span("b", 0, "Stale")]), [
      file("a", "Valid text"),
      file("b", "Stale text", { ...revision, markdownSha256: "markdown-v2" }),
    ]);
    const part = value.content[0];
    const point = part?.type === "claim" ? part.citations[0] : undefined;
    const locations = locateCitationSpans(point!, [
      file("a", "Valid text"),
      file("b", "Stale text", { ...revision, markdownSha256: "markdown-v2" }),
    ]);

    expect(locations.valid.map((item) => item.documentId)).toEqual(["a"]);
    expect(locations.invalid.map((item) => item.documentId)).toEqual(["b"]);
  });

  it("retains a snapshot-only citation without a FileAsset", () => {
    const value = deriveCitationPoints(message([]), []);
    const part = value.content[0];
    const point = part?.type === "claim" ? part.citations[0] : undefined;

    expect(point).toMatchObject({
      referenceIds: ["reference"],
      spans: [],
      snapshot: { text: "complete snapshot" },
    });
    expect(point).not.toHaveProperty("fileId");
  });
});
