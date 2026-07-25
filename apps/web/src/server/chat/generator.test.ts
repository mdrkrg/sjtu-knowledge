import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnswerConfigurationError,
  AnswerGenerationTimeoutError,
  CitationStreamFilter,
  getAnswerGenerator,
  serializeGenerationInput,
} from "./generator";

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_MODEL;
  delete process.env.OPENAI_BASE_URL;
  delete process.env.OPENAI_GENERATION_TIMEOUT_MS;
  delete process.env.OPENAI_GENERATION_IDLE_TIMEOUT_MS;
  vi.useRealTimers();
});

describe("answer generator", () => {
  it("escapes dynamic generation input", () => {
    expect(
      serializeGenerationInput({
        query: "<x>&\"'",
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
    ).toContain("<retrieved_chunks><chunk>&lt;retrieved&gt;</chunk></retrieved_chunks>");
    expect(
      serializeGenerationInput({
        query: "q",
        history: [],
        retrievedChunks: [{ chunkId: "not-a-citation-id", text: "context", score: 1 }],
        sentences: [
          {
            id: 12,
            chunkId: "chunk",
            documentId: "doc",
            sectionId: "section",
            text: "evidence",
            start: 0,
            end: 8,
            score: 1,
          },
        ],
      }),
    ).not.toContain("not-a-citation-id");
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
      .stream({ query: "q", history: [], retrievedChunks: [], sentences: [] })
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
      .stream({ query: "q", history: [], retrievedChunks: [], sentences: [] })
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
      .stream(
        { query: "q", history: [], retrievedChunks: [], sentences: [] },
        { signal: controller.signal },
      )
      [Symbol.asyncIterator]()
      .next();
    void pending.catch(() => undefined);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
