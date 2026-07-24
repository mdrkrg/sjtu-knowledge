import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnswerConfigurationError,
  CitationStreamFilter,
  getAnswerGenerator,
  serializeGenerationInput,
} from "./generator";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_MODEL;
  delete process.env.OPENAI_BASE_URL;
});

describe("answer generator", () => {
  it("escapes dynamic generation input", () => {
    expect(
      serializeGenerationInput({
        query: "<x>&\"'",
        rewriteQuery: "rewrite",
        intent: "kb_search",
        history: [{ role: "user", content: "<history>" }],
        retrievedChunks: [{ chunkId: "chunk<&\"'", text: "<retrieved>", score: 1 }],
        sentences: [
          {
            id: 12,
            chunkId: "chunk",
            documentId: "doc",
            sectionId: "section",
            text: "<evidence>",
            start: 0,
            end: 10,
            score: 1,
          },
        ],
      }),
    ).toContain(
      '<retrieved_chunks><chunk id="chunk&lt;&amp;&quot;&apos;">&lt;retrieved&gt;</chunk></retrieved_chunks>',
    );
  });
  it("filters cite tags split across arbitrary chunks", () => {
    const filter = new CitationStreamFilter();
    expect(filter.push("Claim <ci")).toBe("Claim ");
    expect(filter.push('te id="12"/> tail')).toBe(" tail");
    expect(filter.finish()).toBe("");
  });
  it("streams chat completion deltas and requires done marker", async () => {
    process.env.OPENAI_API_KEY = "secret";
    process.env.OPENAI_MODEL = "model";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const values: string[] = [];
    for await (const value of getAnswerGenerator().stream({
      query: "q",
      rewriteQuery: "r",
      intent: "kb_search",
      history: [],
      retrievedChunks: [],
      sentences: [],
    }))
      values.push(value);
    expect(values).toEqual(["hello"]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
  });
  it("classifies missing credentials without exposing values", () => {
    expect(() => getAnswerGenerator()).toThrow(AnswerConfigurationError);
    expect(() => getAnswerGenerator()).toThrow(
      "OPENAI_API_KEY and OPENAI_MODEL must be configured",
    );
  });
});
