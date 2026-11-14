import { afterEach, describe, expect, it } from "vitest";
import { resetDocumentArtifactCacheForTests } from "../documents/catalog";
import { buildRetrievalContext, projectCitationUnits } from "./retrieval";

afterEach(resetDocumentArtifactCacheForTests);

describe("citation unit projection", () => {
  it("covers mixed semantic structures without a sentence limit", () => {
    const content = [
      "# Heading without punctuation",
      "Natural sentence. 第二句。",
      "- list item",
      "| A | B |",
      "```ts",
      "const value = 1",
      "```",
      ...Array.from({ length: 61 }, (_, index) => `Sentence ${index + 1}.`),
    ].join("\n");

    const units = projectCitationUnits(content);

    expect(units.length).toBeGreaterThan(61);
    expect(units.some((unit) => unit.kind === "structure" && unit.text.includes("Heading"))).toBe(
      true,
    );
    expect(units.some((unit) => unit.kind === "sentence" && unit.text === "第二句。")).toBe(true);
    expect(units.at(-1)?.text).toBe("Sentence 61.");
  });

  it("preserves semantic operators while projecting Markdown syntax", () => {
    const content = [
      "> quoted evidence",
      "commitIndex > lastApplied.",
      "T >= currentTerm.",
      "A --> B",
      "Use **strong** [label](https://example.test).",
    ].join("\n");

    const units = projectCitationUnits(content);

    expect(units.map((unit) => unit.text)).toEqual([
      "quoted evidence",
      "commitIndex > lastApplied.",
      "T >= currentTerm.",
      "A --> B",
      "Use strong label.",
    ]);
    expect(
      units.map((unit) => content.slice(unit.relativeCodeUnitStart, unit.relativeCodeUnitEnd)),
    ).toEqual(units.map((unit) => unit.raw));
  });

  it("preserves code text and non-delimiter operators", () => {
    const units = projectCitationUnits("Use `_a_` and a ** b ** c.\n```txt\n*a*\n```");

    expect(units.map((unit) => unit.text)).toEqual(["Use _a_ and a ** b ** c.", "*a*"]);
  });

  it("skips complete image expressions without leaking destinations", () => {
    const units = projectCitationUnits(
      "Before. ![Architecture](local://private/report.png) After.",
    );

    expect(units.map((unit) => unit.text)).toEqual(["Before.", "After."]);
    expect(units.some((unit) => unit.text.includes("local://"))).toBe(false);
    expect(projectCitationUnits("![Architecture](local://private/report.png)")).toEqual([]);
  });

  it("never joins semantic text across segment boundaries", () => {
    const first = projectCitationUnits("First half");
    const second = projectCitationUnits(" finishes here.");

    expect(first.map((unit) => unit.text)).toEqual(["First half"]);
    expect(second.map((unit) => unit.text)).toEqual(["finishes here."]);
  });

  it("locates each segment from its absolute source range and isolates failures", async () => {
    const markdown = "Alpha. Beta. Gamma.";
    const segments = [
      { text: "Alpha.", chunk_id: "chunk-a", source_start: 0, source_end: 6 },
      { text: "Beta.", chunk_id: "chunk-b", source_start: 7, source_end: 12 },
      { text: "Gamma.", chunk_id: "chunk-c", source_start: 99, source_end: 105 },
    ].map((segment) => ({
      ...segment,
      knowledge_id: "knowledge-1",
      chunk_type: "text",
    }));
    const result = {
      id: "result-1",
      knowledge_id: "knowledge-1",
      content: "provider merge must not be cited",
      score: 1,
      match_type: "vector",
      sub_chunk_id: [],
      content_segments: segments,
    };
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
          getArtifact: async (_: string, type: string) => ({
            knowledge_id: "knowledge-1",
            content: type === "markdown" ? markdown : "{}",
            parse_attempt: 3,
          }),
          getChunk: async (id: string) => ({ id, knowledge_id: "knowledge-1" }),
        },
      },
    };

    const context = await buildRetrievalContext(
      [result as never],
      new Set(["knowledge-1"]),
      service as never,
    );

    expect(context.units.map((unit) => unit.text)).toEqual(["Alpha.", "Beta."]);
    expect(context.units.map((unit) => unit.spans[0]?.source)).toEqual([
      { start: 0, end: 6, text: "Alpha." },
      { start: 7, end: 12, text: "Beta." },
    ]);
    expect(context.units.map((unit) => unit.spans[0]?.parseAttempt)).toEqual([3, 3]);
    expect(context.results[0]?.unitIds).toEqual([1, 2]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-1", rank: 1, score: 1, text: "Gamma." },
    ]);
  });
  it("keeps explicit zero-range segments as uncitable context without source lookup", async () => {
    const getArtifact = async () => {
      throw new Error("zero-range segments must not load source artifacts");
    };
    const result = {
      id: "result-generated",
      knowledge_id: "knowledge-1",
      content: "Generated projection.",
      score: 0.8,
      match_type: "unknown",
      sub_chunk_id: [],
      content_segments: [
        {
          text: "Generated evidence without a trustworthy source range.",
          chunk_id: "chunk-generated",
          knowledge_id: "knowledge-1",
          source_start: 0,
          source_end: 0,
          chunk_type: "summary",
        },
      ],
    };
    const service = {
      workspaceId: 1,
      client: {
        knowledge: {
          getArtifact,
          getChunk: async () => ({ id: "chunk-generated", knowledge_id: "knowledge-1" }),
        },
      },
    };

    const context = await buildRetrievalContext(
      [result as never],
      new Set(["knowledge-1"]),
      service as never,
    );

    expect(context.units).toEqual([]);
    expect(context.results[0]?.unitIds).toEqual([]);
    expect(context.uncitableContexts).toEqual([
      {
        resultId: "result-generated",
        rank: 1,
        score: 0.8,
        text: "Generated evidence without a trustworthy source range.",
      },
    ]);
  });

  it("treats pruned result content and parent source segments as independent projections", async () => {
    const firstSegment = [
      "# 瀑布模型",
      "瀑布模型要求按顺序完成软件生命周期的各个阶段。",
      "![阶段图](local://private/waterfall.png)",
      "阶段依次推进。",
    ].join("\n");
    const secondSegment = "评审通过后才能进入下一阶段。";
    const markdown = `${firstSegment}\n${secondSegment}`;
    const result = {
      id: "result-1",
      knowledge_id: "knowledge-1",
      content: "瀑布模型要求生命周期阶段依次推进。",
      score: 1,
      match_type: "vector",
      sub_chunk_id: ["chunk-a", "chunk-b"],
      content_segments: [
        {
          text: firstSegment,
          chunk_id: "chunk-a",
          knowledge_id: "knowledge-1",
          source_start: 0,
          source_end: firstSegment.length,
          chunk_type: "parent_text",
        },
        {
          text: secondSegment,
          chunk_id: "chunk-b",
          knowledge_id: "knowledge-1",
          source_start: firstSegment.length + 1,
          source_end: markdown.length,
          chunk_type: "parent_text",
        },
      ],
    };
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
          getArtifact: async (_: string, type: string) => ({
            knowledge_id: "knowledge-1",
            content: type === "markdown" ? markdown : "{}",
            parse_attempt: 1,
          }),
          getChunk: async (id: string) => ({ id, knowledge_id: "knowledge-1" }),
        },
      },
    };

    const context = await buildRetrievalContext(
      [result as never],
      new Set(["knowledge-1"]),
      service as never,
    );

    expect(result.content).not.toBe(
      result.content_segments.map((segment) => segment.text).join(""),
    );
    expect(context.units.map((unit) => unit.text)).toEqual([
      "瀑布模型",
      "瀑布模型要求按顺序完成软件生命周期的各个阶段。",
      "阶段依次推进。",
      "评审通过后才能进入下一阶段。",
    ]);
    expect(context.units.some((unit) => unit.text.includes("local://"))).toBe(false);
    expect(context.units.map((unit) => unit.spans[0]?.source.text)).toEqual([
      "瀑布模型",
      "瀑布模型要求按顺序完成软件生命周期的各个阶段。",
      "阶段依次推进。",
      "评审通过后才能进入下一阶段。",
    ]);
    expect(context.results[0]?.unitIds).toEqual([1, 2, 3, 4]);
    expect(context.uncitableContexts).toEqual([]);
    expect(context.snapshots[0]?.content).toBe(result.content);
  });

  it("converts rune ranges before locating supplementary-plane evidence", async () => {
    const prefix = "😀𠮷 prefix\n";
    const segmentText = "Before 😀. After evidence.";
    const markdown = `${prefix}${segmentText}`;
    const sourceStart = [...prefix].length;
    const result = {
      id: "result-unicode",
      knowledge_id: "knowledge-unicode",
      content: "Short projection.",
      score: 1,
      match_type: "vector",
      sub_chunk_id: ["chunk-unicode"],
      content_segments: [
        {
          text: segmentText,
          chunk_id: "chunk-unicode",
          knowledge_id: "knowledge-unicode",
          source_start: sourceStart,
          source_end: sourceStart + [...segmentText].length,
          chunk_type: "parent_text",
        },
      ],
    };
    const service = {
      workspaceId: 1,
      client: {
        knowledgeBases: { list: async () => [{ id: "kb-1", tenant_id: 1 }] },
        knowledge: {
          get: async () => ({
            id: "knowledge-unicode",
            title: "Unicode",
            tenant_id: 1,
            knowledge_base_id: "kb-1",
          }),
          getArtifact: async (_: string, type: string) => ({
            knowledge_id: "knowledge-unicode",
            content: type === "markdown" ? markdown : "{}",
            parse_attempt: 1,
          }),
          getChunk: async () => ({ id: "chunk-unicode", knowledge_id: "knowledge-unicode" }),
        },
      },
    };

    const context = await buildRetrievalContext(
      [result as never],
      new Set(["knowledge-unicode"]),
      service as never,
    );

    expect(context.units.map((unit) => unit.text)).toEqual(["Before 😀.", "After evidence."]);
    expect(context.units.map((unit) => unit.spans[0]?.source)).toEqual([
      {
        start: prefix.length,
        end: prefix.length + "Before 😀.".length,
        text: "Before 😀.",
      },
      {
        start: prefix.length + "Before 😀. ".length,
        end: markdown.length,
        text: "After evidence.",
      },
    ]);
    expect(context.uncitableContexts).toEqual([]);
  });

  it("rejects invalid rune ranges without guessing", async () => {
    const markdown = "😀 Exact evidence.";
    const ranges = [
      [-1, 1],
      [2, 1],
      [0.5, 2],
      [0, [...markdown].length + 1],
    ];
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
          getArtifact: async (_: string, type: string) => ({
            knowledge_id: "knowledge-1",
            content: type === "markdown" ? markdown : "{}",
          }),
          getChunk: async (id: string) => ({ id, knowledge_id: "knowledge-1" }),
        },
      },
    };
    const results = ranges.map(([source_start, source_end], index) => ({
      id: `result-${index}`,
      knowledge_id: "knowledge-1",
      content: "",
      score: 1,
      match_type: "vector",
      sub_chunk_id: [`chunk-${index}`],
      content_segments: [
        {
          text: "Exact evidence.",
          chunk_id: `chunk-${index}`,
          knowledge_id: "knowledge-1",
          source_start,
          source_end,
          chunk_type: "text",
        },
      ],
    }));

    const context = await buildRetrievalContext(
      results as never,
      new Set(["knowledge-1"]),
      service as never,
    );

    expect(context.units).toEqual([]);
    expect(context.uncitableContexts.map((item) => item.resultId)).toEqual([
      "result-0",
      "result-1",
      "result-2",
      "result-3",
    ]);
  });
  it("keeps missing segments as complete uncitable context", async () => {
    const result = {
      id: "result-1",
      knowledge_id: "knowledge-1",
      content: "Complete provider context <unsafe>.",
      score: 0.5,
      match_type: "vector",
      sub_chunk_id: [],
    };
    const context = await buildRetrievalContext([result as never], new Set(["knowledge-1"]), {
      client: { knowledge: {} },
    } as never);

    expect(context.units).toEqual([]);
    expect(context.results[0]?.unitIds).toEqual([]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-1", rank: 1, score: 0.5, text: result.content },
    ]);
  });
});
