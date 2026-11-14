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
  syncError: "",
  createdAt: "",
  updatedAt: "",
  processedAt: null,
  currentStage: null,
  currentAttempt: null,
  knowledgeBaseId: "kb",
  backendDocumentId: id,
  retrievalSelected: true,
  uploadState: "uploaded",
  deleting: false,
  documentLoadStatus: "loaded",
  document: {
    parseAttempt: 2,
    revision: currentRevision,
    sections: [{ id: "section", heading: "Section", level: 1, markdown }],
  },
});

const span = (documentId: string, start: number, text: string): CitationSpan => ({
  documentId,
  sectionId: "section",
  chunkId: `chunk-${start}`,
  parseAttempt: 1,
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

const reference = (id: string, spans: CitationSpan[], text = id) => ({
  id,
  version: 2 as const,
  snapshot: { text, raw: text },
  kind: "sentence" as const,
  spans,
});

const claimMessage = (
  references: NonNullable<ChatMessage["references"]>,
  referenceIds = references.map((item) => item.id),
): ChatMessage => ({
  id: "message",
  role: "assistant",
  deliveryState: "complete",
  references,
  content: [{ type: "claim", text: "Claim.", referenceIds, citations: [] }],
});

const points = (value: ChatMessage) => {
  const part = value.content[0];
  return part?.type === "claim" ? part.citations : [];
};

describe("versioned citation points", () => {
  it("merges adjacent ranges from multiple references into one citation point", () => {
    const markdown = "First second third";
    const value = deriveCitationPoints(
      claimMessage([
        reference("first", [span("document", 0, "First ")]),
        reference("second", [span("document", 6, "second ")]),
        reference("third", [span("document", 13, "third")]),
      ]),
      [file("document", markdown)],
    );

    expect(points(value)).toMatchObject([
      {
        ordinal: 1,
        referenceIds: ["first", "second", "third"],
        snapshot: { text: markdown },
        spans: [{ rendered: { start: 0, end: markdown.length, text: markdown } }],
        fileId: "document",
        sectionId: "section",
        evidence: { start: 0, end: markdown.length, text: markdown },
      },
    ]);
  });

  it("merges overlaps and Unicode-whitespace gaps but not semantic gaps", () => {
    const markdown = "Alpha beta\u3000\n gamma. STOP Delta";
    const value = deriveCitationPoints(
      claimMessage([
        reference("overlap", [span("document", 0, "Alpha beta")]),
        reference("whitespace", [span("document", 6, "beta\u3000\n gamma.")]),
        reference("separate", [span("document", 24, "Delta")]),
      ]),
      [file("document", markdown)],
    );

    expect(points(value).map((point) => point.spans[0]?.rendered)).toEqual([
      { start: 0, end: 19, text: "Alpha beta\u3000\n gamma." },
      { start: 24, end: 29, text: "Delta" },
    ]);
    expect(points(value).map((point) => point.ordinal)).toEqual([1, 2]);
  });

  it("merges punctuation-only gaps but keeps Markdown and operator gaps separate", () => {
    const markdown = "Alpha，。Beta + Gamma#Delta";
    const value = deriveCitationPoints(
      claimMessage([
        reference("alpha", [span("document", 0, "Alpha")]),
        reference("beta", [span("document", 7, "Beta")]),
        reference("gamma", [span("document", 14, "Gamma")]),
        reference("delta", [span("document", 20, "Delta")]),
      ]),
      [file("document", markdown)],
    );

    expect(points(value).map((point) => point.spans[0]?.rendered.text)).toEqual([
      "Alpha，。Beta",
      "Gamma",
      "Delta",
    ]);
  });
  it("does not merge snapshot-only references with located ranges", () => {
    const value = deriveCitationPoints(
      claimMessage([
        reference("located", [span("document", 0, "Located")]),
        reference("snapshot", [], "Snapshot only"),
      ]),
      [file("document", "Located")],
    );

    expect(points(value)).toMatchObject([
      { ordinal: 1, referenceIds: ["located"], spans: [{ rendered: { text: "Located" } }] },
      {
        ordinal: 2,
        referenceIds: ["snapshot"],
        spans: [],
        snapshot: { text: "Snapshot only" },
      },
    ]);
  });

  it("renumbers final points after regrouping each claim", () => {
    const firstClaim = claimMessage([
      reference("first", [span("document", 0, "First ")]),
      reference("second", [span("document", 6, "second")]),
    ]);
    const value = deriveCitationPoints(
      {
        ...firstClaim,
        references: [
          ...firstClaim.references!,
          reference("third", [span("document", 13, "Third")]),
        ],
        content: [
          firstClaim.content[0]!,
          { type: "claim", text: "Next.", referenceIds: ["third"], citations: [] },
        ],
      },
      [file("document", "First second Third")],
    );

    expect(
      value.content.flatMap((part) =>
        part.type === "claim" ? part.citations.map((point) => point.ordinal) : [],
      ),
    ).toEqual([1, 2]);
  });
  it("splits one reference across incompatible documents into independent points", () => {
    const value = deriveCitationPoints(message([span("b", 0, "Beta"), span("a", 6, "Alpha")]), [
      file("a", "Start Alpha"),
      file("b", "Beta end"),
    ]);
    const derived = points(value);

    expect(derived).toHaveLength(2);
    expect(derived.map((point) => point.spans[0]?.documentId)).toEqual(["a", "b"]);
    expect(new Set(derived.map((point) => point.key)).size).toBe(2);
    expect(derived.map((point) => point.referenceIds)).toEqual([["reference"], ["reference"]]);
  });

  it("keeps exact spans valid across SHA drift", () => {
    const drifted = file("b", "Stale text", { ...revision, markdownSha256: "markdown-v2" });
    const value = deriveCitationPoints(message([span("a", 0, "Valid"), span("b", 0, "Stale")]), [
      file("a", "Valid text"),
      drifted,
    ]);
    const derived = points(value);

    expect(derived).toHaveLength(2);
    expect(locateCitationSpans(derived[0]!, [file("a", "Valid text")])).toMatchObject({
      valid: [{ documentId: "a" }],
      invalid: [],
    });
    expect(locateCitationSpans(derived[1]!, [drifted])).toMatchObject({
      valid: [{ documentId: "b" }],
      invalid: [],
      resolved: [{ target: "current", revisionDrift: true }],
    });
  });

  it("rejects mapping schema drift before historical fallback", () => {
    const incompatible = file("b", "Stale text", { ...revision, mappingSchemaVersion: 3 });
    expect(
      locateCitationSpans(
        points(deriveCitationPoints(message([span("b", 0, "Stale")]), [incompatible]))[0]!,
        [incompatible],
      ),
    ).toMatchObject({
      valid: [],
      invalid: [{ documentId: "b" }],
      schemaMismatch: [{ documentId: "b" }],
    });
  });

  it("locates the source attempt across a failed-attempt gap", () => {
    const asset = file("document", "Changed text");
    asset.document!.parseAttempt = 3;
    asset.historicalDocuments = {
      1: {
        parseAttempt: 1,
        revision,
        sections: [{ id: "section", heading: "Section", level: 1, markdown: "Original text" }],
      },
    };
    const point = points(
      deriveCitationPoints(message([span("document", 0, "Original")]), [asset]),
    )[0];

    expect(locateCitationSpans(point!, [asset])).toMatchObject({
      valid: [{ documentId: "document" }],
      invalid: [],
      resolved: [{ target: "historical", attempt: 1, revisionDrift: false }],
    });
  });

  it("does not locate a different cached attempt or an incorrect source slice", () => {
    const asset = file("document", "Changed text");
    asset.document!.parseAttempt = 3;
    asset.historicalDocuments = {
      1: {
        parseAttempt: 2,
        revision,
        sections: [{ id: "section", heading: "Section", level: 1, markdown: "Original text" }],
      },
    };
    const point = points(
      deriveCitationPoints(message([span("document", 0, "Original")]), [asset]),
    )[0]!;
    expect(locateCitationSpans(point, [asset]).invalid).toHaveLength(1);
    asset.historicalDocuments[1]!.parseAttempt = 1;
    asset.historicalDocuments[1]!.sections[0]!.markdown = "Other text";
    expect(locateCitationSpans(point, [asset]).invalid).toHaveLength(1);
  });

  it("does not merge spans resolved against current and previous attempts", () => {
    const asset = file("document", "First changed");
    asset.historicalDocuments = {
      1: {
        parseAttempt: 1,
        revision,
        sections: [{ id: "section", heading: "Section", level: 1, markdown: "First Second" }],
      },
    };
    const value = deriveCitationPoints(
      claimMessage([
        reference("current", [span("document", 0, "First")]),
        reference("previous", [span("document", 6, "Second")]),
      ]),
      [asset],
    );

    expect(points(value)).toHaveLength(2);
    expect(points(value).map((point) => point.snapshot.text)).toEqual(["First", "Second"]);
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
