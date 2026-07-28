import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnswerConfigurationError,
  AnswerGenerationTimeoutError,
  CITATION_SYSTEM_PROMPT,
  CitationStreamFilter,
  getAnswerGenerator,
  getTitleGenerator,
  serializeGenerationInput,
  TITLE_SYSTEM_PROMPT,
} from "./generator";

const retrieval = {
  units: [
    {
      modelId: 12,
      fingerprint: "fingerprint-12",
      kind: "sentence" as const,
      text: "<evidence>",
      rawSnapshot: "<evidence>",
      memberships: [{ resultId: "result<&\"'", rank: 1, score: 1 }],
      spans: [],
    },
  ],
  results: [{ resultId: "result<&\"'", rank: 1, score: 1, unitIds: [12] }],
  uncitableContexts: [{ resultId: "uncitable<&\"'", rank: 2, score: 0.5, text: "<background>" }],
};

const emptyRetrieval = { units: [], results: [], uncitableContexts: [] };

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_MODEL;
  delete process.env.OPENAI_BASE_URL;
  delete process.env.OPENAI_GENERATION_TIMEOUT_MS;
  delete process.env.OPENAI_GENERATION_IDLE_TIMEOUT_MS;
  delete process.env.OPENAI_TITLE_MODEL;
  delete process.env.OPENAI_TITLE_TIMEOUT_MS;
  vi.useRealTimers();
});

describe("answer generator", () => {
  it("escapes dynamic generation input and serializes one unit registry", () => {
    const serialized = serializeGenerationInput({
      query: "<x>&\"'",
      history: [{ role: "user", content: "<history>" }],
      retrieval,
    });

    expect(serialized).toBe(
      '<query>&lt;x&gt;&amp;&quot;&apos;</query>\n<history><message role="user">&lt;history&gt;</message></history>\n<retrieval><units><unit id="12" kind="sentence">&lt;evidence&gt;</unit></units><results><result id="result&lt;&amp;&quot;&apos;" rank="1" score="1"><unit-ref id="12"/></result></results><uncitable-contexts><context result-id="uncitable&lt;&amp;&quot;&apos;" rank="2" score="0.5">&lt;background&gt;</context></uncitable-contexts></retrieval>',
    );
  });

  it("uses the canonical multi-id citation prompt and filters split tags", () => {
    expect(CITATION_SYSTEM_PROMPT).toContain('<cite ids="1,2"/>');
    expect(CITATION_SYSTEM_PROMPT).toContain("unique positive unit IDs in first-use order");
    expect(CITATION_SYSTEM_PROMPT).toContain("Citation output is valid only in this exact form");
    expect(CITATION_SYSTEM_PROMPT).toContain("Never expose unit IDs in visible prose");
    expect(CITATION_SYSTEM_PROMPT).toContain(
      "Before returning the answer, replace any other citation notation",
    );

    const filter = new CitationStreamFilter();
    expect(filter.push("Claim <ci")).toBe("Claim ");
    expect(filter.push('te ids="12"/> tail')).toBe(" tail");
    expect(filter.finish()).toBe("");
    expect(filter.output()).toBe('Claim <cite ids="12"/> tail');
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
      history: [],
      retrieval: emptyRetrieval,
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

  it.each([
    ["", undefined],
    ["1000", undefined],
    ["10000.5", undefined],
    [" 10000", undefined],
    ["10000", "20000"],
  ])("rejects invalid timeout configuration %j/%j", (absolute, idle) => {
    process.env.OPENAI_API_KEY = "secret";
    process.env.OPENAI_MODEL = "model";
    process.env.OPENAI_GENERATION_TIMEOUT_MS = absolute;
    if (idle !== undefined) process.env.OPENAI_GENERATION_IDLE_TIMEOUT_MS = idle;
    expect(() => getAnswerGenerator()).toThrow(AnswerConfigurationError);
  });

  it("times out while waiting for provider response headers", async () => {
    vi.useFakeTimers();
    process.env.OPENAI_API_KEY = "secret";
    process.env.OPENAI_MODEL = "model";
    process.env.OPENAI_GENERATION_TIMEOUT_MS = "10000";
    process.env.OPENAI_GENERATION_IDLE_TIMEOUT_MS = "1000";
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    const pending = getAnswerGenerator()
      .stream({ query: "q", history: [], retrieval: emptyRetrieval })
      [Symbol.asyncIterator]()
      .next();
    void pending.catch(() => undefined);

    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).rejects.toMatchObject({ kind: "idle", timeoutMs: 1000 });
  });

  it("resets idle timeout on bytes but enforces the absolute timeout", async () => {
    vi.useFakeTimers();
    process.env.OPENAI_API_KEY = "secret";
    process.env.OPENAI_MODEL = "model";
    process.env.OPENAI_GENERATION_TIMEOUT_MS = "10000";
    process.env.OPENAI_GENERATION_IDLE_TIMEOUT_MS = "1000";
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
      cancel,
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status: 200 })));
    const iterator = getAnswerGenerator()
      .stream({ query: "q", history: [], retrieval: emptyRetrieval })
      [Symbol.asyncIterator]();
    const pending = iterator.next();
    void pending.catch(() => undefined);

    for (let elapsed = 0; elapsed < 9000; elapsed += 900) {
      await vi.advanceTimersByTimeAsync(900);
      streamController?.enqueue(new TextEncoder().encode(": keepalive\n\n"));
      await Promise.resolve();
    }
    await vi.advanceTimersByTimeAsync(1000);

    await expect(pending).rejects.toBeInstanceOf(AnswerGenerationTimeoutError);
    await expect(pending).rejects.toMatchObject({ kind: "absolute", timeoutMs: 10000 });
    expect(cancel).toHaveBeenCalled();
  });

  it("preserves caller cancellation as AbortError", async () => {
    process.env.OPENAI_API_KEY = "secret";
    process.env.OPENAI_MODEL = "model";
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    const pending = getAnswerGenerator()
      .stream({ query: "q", history: [], retrieval: emptyRetrieval }, { signal: controller.signal })
      [Symbol.asyncIterator]()
      .next();
    void pending.catch(() => undefined);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
  it("generates a deterministic title with the optional title model", async () => {
    process.env.OPENAI_API_KEY = "secret";
    process.env.OPENAI_MODEL = "answer-model";
    process.env.OPENAI_TITLE_MODEL = "title-model";
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "  TypeScript 类型收窄  \n" } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      getTitleGenerator().generate({ query: "如何收窄类型？", answer: "使用类型守卫。" }),
    ).resolves.toBe("  TypeScript 类型收窄  \n");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          model: "title-model",
          stream: false,
          temperature: 0,
          messages: [
            { role: "system", content: TITLE_SYSTEM_PROMPT },
            {
              role: "user",
              content:
                "<user-input>如何收窄类型？</user-input>\n<assistant-answer>使用类型守卫。</assistant-answer>",
            },
          ],
        }),
      }),
    );
  });

  it("uses a ten-second title deadline by default", async () => {
    vi.useFakeTimers();
    process.env.OPENAI_API_KEY = "secret";
    process.env.OPENAI_MODEL = "model";
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => undefined)),
    );
    const pending = getTitleGenerator().generate({ query: "q", answer: "a" });
    void pending.catch(() => undefined);

    await vi.advanceTimersByTimeAsync(10_000);

    await expect(pending).rejects.toMatchObject({ kind: "absolute", timeoutMs: 10_000 });
  });
});
