import { describe, expect, it } from "vitest";
import { citationDocumentIds, deriveCitationPoints } from "./citationPoints";
import type { ChatMessage, ChatReference, FileAsset } from "./model";

const reference = (
  id: string,
  fileId: string,
  sectionId: string,
  markdown: string,
  text: string,
): ChatReference => {
  const start = markdown.indexOf(text);
  return { id, fileId, sectionId, evidence: { start, end: start + text.length, text } };
};
const file = (id: string, sectionId: string, markdown?: string): FileAsset => ({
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
  processedAt: "",
  currentStage: null,
  currentAttempt: null,
  knowledgeBaseId: "kb",
  backendDocumentId: id,
  retrievalSelected: true,
  ...(markdown === undefined
    ? {}
    : {
        documentLoadStatus: "loaded" as const,
        document: { sections: [{ id: sectionId, heading: sectionId, level: 1, markdown }] },
      }),
});
const message = (references: ChatReference[], claims: string[][]): ChatMessage => ({
  id: "message",
  role: "assistant",
  deliveryState: "complete",
  references,
  content: claims.map((referenceIds, index) => ({
    type: "claim",
    text: `Claim ${index + 1}`,
    referenceIds,
    citations: [],
  })),
});
const citations = (value: ChatMessage, index: number) => {
  const part = value.content[index];
  return part?.type === "claim" ? part.citations : [];
};

describe("citation point derivation", () => {
  it("merges a maximal source-ordered sequence across whitespace and preserves the source slice", () => {
    const markdown = "First.Second.\n\n  \tThird.";
    const references = [
      reference("ref-c", "doc", "section", markdown, "Third."),
      reference("ref-a", "doc", "section", markdown, "First."),
      reference("ref-b", "doc", "section", markdown, "Second."),
    ];

    const result = deriveCitationPoints(message(references, [["ref-c", "ref-a", "ref-b"]]), [
      file("doc", "section", markdown),
    ]);

    expect(citations(result, 0)).toEqual([
      {
        key: JSON.stringify(["ref-a", "ref-b", "ref-c"]),
        ordinal: 1,
        referenceIds: ["ref-a", "ref-b", "ref-c"],
        fileId: "doc",
        sectionId: "section",
        evidence: { start: 0, end: markdown.length, text: markdown },
      },
    ]);
  });

  it("keeps non-whitespace, cross-section, overlapping, and mismatched ranges independent", () => {
    const markdown = "First. Unreferenced. Second. Third.";
    const first = reference("first", "doc", "one", markdown, "First.");
    const second = reference("second", "doc", "one", markdown, "Second.");
    const third = reference("third", "doc", "two", "Third.", "Third.");
    const overlap: ChatReference = {
      id: "overlap",
      fileId: "doc",
      sectionId: "one",
      evidence: { start: first.evidence.start, end: first.evidence.end + 1, text: "First. " },
    };
    const mismatch: ChatReference = {
      id: "mismatch",
      fileId: "doc",
      sectionId: "one",
      evidence: { start: second.evidence.start, end: second.evidence.end, text: "Changed" },
    };
    const result = deriveCitationPoints(
      message(
        [first, second, third, overlap, mismatch],
        [["first", "second", "third", "overlap", "mismatch"]],
      ),
      [
        {
          ...file("doc", "one", markdown),
          document: {
            sections: [
              { id: "one", heading: "one", level: 1, markdown },
              { id: "two", heading: "two", level: 1, markdown: "Third." },
            ],
          },
        },
      ],
    );

    expect(citations(result, 0).map((point) => point.referenceIds)).toEqual([
      ["first"],
      ["overlap"],
      ["second"],
      ["mismatch"],
      ["third"],
    ]);
    expect(citations(result, 0).map((point) => point.ordinal)).toEqual([1, 2, 3, 4, 5]);
  });

  it("ignores unknown and duplicate UUIDs, reuses a sequence ordinal, and numbers subsets separately", () => {
    const markdown = "First.Second.";
    const first = reference("first", "doc", "section", markdown, "First.");
    const second = reference("second", "doc", "section", markdown, "Second.");
    const result = deriveCitationPoints(
      message(
        [first, second],
        [["second", "unknown", "first", "first"], ["first", "second"], ["first"]],
      ),
      [file("doc", "section", markdown)],
    );

    expect(citations(result, 0)[0]?.ordinal).toBe(1);
    expect(citations(result, 1)[0]?.ordinal).toBe(1);
    expect(citations(result, 2)[0]?.ordinal).toBe(2);
    expect(citations(result, 2)[0]?.referenceIds).toEqual(["first"]);
  });

  it("derives a single-reference point without loading its document", () => {
    const referenceValue: ChatReference = {
      id: "only",
      fileId: "doc",
      sectionId: "section",
      evidence: { start: 100, end: 105, text: "Exact" },
    };
    const input = message([referenceValue], [["only"]]);

    expect(citationDocumentIds(input)).toEqual([]);
    expect(citations(deriveCitationPoints(input, [file("doc", "section")]), 0)).toEqual([
      {
        key: JSON.stringify(["only"]),
        ordinal: 1,
        referenceIds: ["only"],
        fileId: "doc",
        sectionId: "section",
        evidence: referenceValue.evidence,
      },
    ]);
  });
});
