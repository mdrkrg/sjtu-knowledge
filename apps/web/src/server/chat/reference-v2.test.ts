import { describe, expect, it } from "vitest";
import { CitationStreamFilter } from "./generator";
import type { CitationUnit } from "./retrieval";
import { ChatService, type CitationParseDiagnostics } from "./service";

const unit = (modelId: number): CitationUnit => ({
  modelId,
  fingerprint: `fingerprint-${modelId}`,
  kind: "sentence",
  text: `Evidence ${modelId}.`,
  rawSnapshot: `Evidence ${modelId}.`,
  memberships: [{ resultId: "result", rank: 1, score: 1 }],
  spans: [
    {
      documentId: "knowledge",
      sectionId: "section",
      chunkId: `chunk-${modelId}`,
      parseAttempt: 1,
      revision: {
        markdownSha256: "markdown",
        imageManifestSha256: null,
        mappingSchemaVersion: 2,
      },
      source: { start: 0, end: 8, text: "Evidence" },
      rendered: { start: 0, end: 8, text: "Evidence" },
    },
  ],
});

describe("reference v2 protocol", () => {
  it("parses one canonical multi-id tag and persists only known unique ids", () => {
    const diagnostics = {} as CitationParseDiagnostics;
    const parsed = new ChatService().parseAnswer(
      'Fact.<cite ids="2,2,5,999"/>',
      [unit(2), unit(5)],
      diagnostics,
    );

    expect(parsed.parts).toEqual([
      {
        type: "claim",
        text: "Fact.",
        reference_ids: parsed.references.map((reference) => reference.id),
      },
    ]);
    expect(parsed.references).toHaveLength(2);
    expect(
      parsed.references.every((reference) => "version" in reference && reference.version === 2),
    ).toBe(true);
    expect(diagnostics).toMatchObject({
      malformedTagCount: 0,
      unknownIdCount: 1,
      duplicateIdCount: 1,
      unboundTagCount: 0,
      missingCitationCount: 0,
    });
  });
  it("does not persist a citation without a verifiable source span", () => {
    const diagnostics = {} as CitationParseDiagnostics;
    const unlocatable = { ...unit(1), spans: [], locatorFailure: "source_text_mismatch" as const };

    const parsed = new ChatService().parseAnswer(
      'Unsupported claim.<cite ids="1"/>',
      [unlocatable],
      diagnostics,
    );

    expect(parsed.parts).toEqual([{ type: "text", text: "Unsupported claim." }]);
    expect(parsed.references).toEqual([]);
    expect(diagnostics).toMatchObject({ unknownIdCount: 1, claim_part_count: 0 });
  });
  it("treats bracketed numbers as ordinary prose and detects the missing citation", () => {
    const diagnostics = {} as CitationParseDiagnostics;
    const output = "Fact.[46,47] Another [1] and [2, 3].";
    const parsed = new ChatService().parseAnswer(output, [unit(46), unit(47)], diagnostics);

    expect(parsed.parts).toEqual([{ type: "text", text: output }]);
    expect(parsed.references).toEqual([]);
    expect(diagnostics).toMatchObject({
      malformedTagCount: 0,
      unknownIdCount: 0,
      duplicateIdCount: 0,
      unboundTagCount: 0,
      missingCitationCount: 1,
    });
  });

  it("does not require a citation when no citation units are available", () => {
    const diagnostics = {} as CitationParseDiagnostics;

    const parsed = new ChatService().parseAnswer("General answer.", [], diagnostics);

    expect(parsed.parts).toEqual([{ type: "text", text: "General answer." }]);
    expect(parsed.references).toEqual([]);
    expect(diagnostics.missingCitationCount).toBe(0);
  });

  it("flags no-citable-units results as neutral noLocatableUnits, not a missing citation", () => {
    const diagnostics = {} as CitationParseDiagnostics;

    const parsed = new ChatService().parseAnswer("General answer.", [], diagnostics, 2);

    expect(parsed.references).toEqual([]);
    expect(parsed.parts).toEqual([{ type: "text", text: "General answer." }]);
    expect(diagnostics.missingCitationCount).toBe(0);
    expect(diagnostics.noLocatableUnits).toBe(true);
  });

  it("removes malformed protocol tags and marks them degraded", () => {
    const diagnostics = {} as CitationParseDiagnostics;
    const parsed = new ChatService().parseAnswer(
      'Visible.<cite ids="1, 2"/> Tail.<cite id="1"/>',
      [unit(1), unit(2)],
      diagnostics,
    );

    expect(parsed.parts.map((part) => part.text).join("")).toBe("Visible. Tail.");
    expect(parsed.references).toEqual([]);
    expect(diagnostics.malformedTagCount).toBe(2);
    expect(diagnostics.missingCitationCount).toBe(0);
  });
  it("removes malformed paired citations with their leaked payload", () => {
    const diagnostics = {} as CitationParseDiagnostics;
    const parsed = new ChatService().parseAnswer(
      'Before <cite ids="87,88">87,88</cite> after.',
      [unit(87), unit(88)],
      diagnostics,
    );

    expect(parsed.parts.map((part) => part.text).join("")).toBe("Before  after.");
    expect(parsed.references).toEqual([]);
    expect(diagnostics.malformedTagCount).toBe(2);
  });
  it("preserves text after an unclosed malformed citation during parsing", () => {
    const diagnostics = {} as CitationParseDiagnostics;
    const parsed = new ChatService().parseAnswer("Before <cite>ordinary answer", [], diagnostics);

    expect(parsed.parts.map((part) => part.text).join("")).toBe("Before ordinary answer");
    expect(diagnostics.malformedTagCount).toBe(1);
  });

  it("does not persist a known reference when its tag has no adjacent claim", () => {
    const diagnostics = {} as CitationParseDiagnostics;
    const parsed = new ChatService().parseAnswer('<cite ids="1"/>', [unit(1)], diagnostics);

    expect(parsed.references).toEqual([]);
    expect(parsed.parts).toEqual([]);
    expect(diagnostics.unboundTagCount).toBe(1);
  });

  it("never leaks a cite candidate across arbitrary stream boundaries", () => {
    const filter = new CitationStreamFilter();
    const visible = ["Before <", "ci", 'te ids="1,2"', "/> after"].map((chunk) =>
      filter.push(chunk),
    );

    expect(visible.join("") + filter.finish()).toBe("Before  after");
    expect(filter.output()).toBe('Before <cite ids="1,2"/> after');
  });

  it("hides malformed paired citation payload across stream boundaries", () => {
    const filter = new CitationStreamFilter();
    const visible = ["Before <ci", 'te ids="87,88">87,', "88</ci", "te> after"].map((chunk) =>
      filter.push(chunk),
    );

    expect(visible.join("") + filter.finish()).toBe("Before  after");
    expect(filter.output()).toBe('Before <cite ids="87,88">87,88</cite> after');
  });

  it("preserves ordinary text after an unclosed malformed citation", () => {
    const filter = new CitationStreamFilter();

    expect(filter.push("Before <cite>ordinary answer")).toBe("Before ");
    expect(filter.finish()).toBe("ordinary answer");
  });

  it("drops incomplete citation candidates at stream end", () => {
    for (const chunks of [
      ["Before <"],
      ["Before <ci"],
      ["Before <cite"],
      ['Before <cite ids="1"'],
      ["Before </cite"],
    ]) {
      const filter = new CitationStreamFilter();
      expect(chunks.map((chunk) => filter.push(chunk)).join("") + filter.finish()).toBe("Before ");
    }
  });
});
