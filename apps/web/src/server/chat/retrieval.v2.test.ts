import { describe, expect, it } from "vitest";
import { buildRetrievalContext, projectCitationUnits } from "./retrieval";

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
    expect(context.results[0]?.unitIds).toEqual([1, 2]);
    expect(context.uncitableContexts).toEqual([
      { resultId: "result-1", rank: 1, score: 1, text: "Gamma." },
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
