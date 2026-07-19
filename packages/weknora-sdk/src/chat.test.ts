import { describe, expect, it } from "vitest";
import { type StatelessChatEvent, WeKnoraApiError, WeKnoraClient } from "./index.js";

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function sse(events: Array<{ event: string; data: unknown }>, init?: ResponseInit): Response {
  const body = `${events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}`).join("\n\n")}\n\n`;
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
    ...init,
  });
}

function mockClient(responder: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return responder(request);
  };
  return {
    requests,
    client: new WeKnoraClient({ baseUrl: "https://weknora.test/", apiKey: "test-key", fetch }),
  };
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iter) items.push(item);
  return items;
}

const RAG_EVENTS: Array<{ event: string; data: unknown }> = [
  { event: "agent_query", data: { request_id: "req-1", query: "what is RAG?" } },
  {
    event: "tool_call",
    data: {
      tool_call_id: "tc-1",
      tool_name: "knowledge_search",
      arguments: { knowledge_base_ids: ["kb-1"] },
    },
  },
  {
    event: "tool_result",
    data: {
      tool_call_id: "tc-1",
      tool_name: "knowledge_search",
      output: { chunks_found: 2, total_duration_ms: 150 },
      references: [
        {
          id: "chunk-1",
          content: "RAG is...",
          knowledge_id: "k-1",
          knowledge_title: "RAG Doc",
          knowledge_filename: "rag.pdf",
          knowledge_base_id: "kb-1",
          chunk_index: 0,
          start_at: 0,
          end_at: 100,
          score: 0.95,
          match_type: "hybrid",
        },
        {
          id: "chunk-2",
          content: "Retrieval...",
          knowledge_id: "k-2",
          knowledge_title: "Retrieval",
          knowledge_filename: "ret.pdf",
          knowledge_base_id: "kb-1",
          chunk_index: 1,
          start_at: 0,
          end_at: 50,
          score: 0.88,
          match_type: "vector",
        },
      ],
    },
  },
  { event: "answer", data: { delta: "RAG" } },
  { event: "answer", data: { delta: " stands for Retrieval" } },
  { event: "answer", data: { delta: "" } },
  {
    event: "final_answer",
    data: {
      content: "RAG stands for Retrieval",
      done: true,
      references: [
        {
          id: "chunk-1",
          content: "RAG is...",
          knowledge_id: "k-1",
          knowledge_title: "RAG Doc",
          knowledge_filename: "rag.pdf",
          knowledge_base_id: "kb-1",
          chunk_index: 0,
          start_at: 0,
          end_at: 100,
          score: 0.95,
          match_type: "hybrid",
        },
        {
          id: "chunk-2",
          content: "Retrieval...",
          knowledge_id: "k-2",
          knowledge_title: "Retrieval",
          knowledge_filename: "ret.pdf",
          knowledge_base_id: "kb-1",
          chunk_index: 1,
          start_at: 0,
          end_at: 50,
          score: 0.88,
          match_type: "vector",
        },
      ],
    },
  },
  {
    event: "complete",
    data: {
      request_id: "req-1",
      model_id: "gpt-4o",
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      elapsed_ms: 500,
    },
  },
];

const PURE_CHAT_EVENTS: Array<{ event: string; data: unknown }> = [
  { event: "agent_query", data: { request_id: "req-2", query: "hello" } },
  { event: "answer", data: { delta: "Hi there" } },
  { event: "final_answer", data: { content: "Hi there", done: true, references: [] } },
  {
    event: "complete",
    data: {
      request_id: "req-2",
      model_id: "gpt-4o",
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      elapsed_ms: 200,
    },
  },
];

describe("ChatApi", () => {
  describe("stateless() — request", () => {
    it("POSTs to /knowledge-chat-stateless with query in body", async () => {
      const { client, requests } = mockClient(() => sse(PURE_CHAT_EVENTS));

      const stream = await client.chat.stateless({ query: "hello" });
      await collect(stream);

      expect(requests[0]?.method).toBe("POST");
      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/knowledge-chat-stateless");
      await expect(requests[0]?.json()).resolves.toMatchObject({ query: "hello" });
    });

    it("sends all optional fields in the request body", async () => {
      const { client, requests } = mockClient(() => sse(PURE_CHAT_EVENTS));
      const input = {
        query: "test query",
        knowledge_base_ids: ["kb-1", "kb-2"],
        knowledge_ids: ["k-1", "k-2"],
        summary_model_id: "gpt-4o",
        web_search_enabled: true,
        history: [
          { role: "user" as const, content: "previous question" },
          { role: "assistant" as const, content: "previous answer" },
        ],
        images: [{ data: "data:image/png;base64,iVBOR..." }],
        attachment_uploads: [{ data: "...base64...", file_name: "notes.docx", file_size: 307200 }],
        system_prompt: "Answer concisely.",
        tag_ids: ["tag-1", "tag-2"],
      };

      const stream = await client.chat.stateless(input);
      await collect(stream);

      await expect(requests[0]?.json()).resolves.toEqual(input);
    });

    it("authenticates with X-API-Key", async () => {
      const { client, requests } = mockClient(() => sse(PURE_CHAT_EVENTS));
      const stream = await client.chat.stateless({ query: "hi" });
      await collect(stream);
      expect(requests[0]?.headers.get("X-API-Key")).toBe("test-key");
    });

    it("authenticates with Bearer token", async () => {
      const requests: Request[] = [];
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        requests.push(request);
        return sse(PURE_CHAT_EVENTS);
      };
      const client = new WeKnoraClient({
        baseUrl: "https://weknora.test/",
        token: "my-token",
        fetch,
      });

      const stream = await client.chat.stateless({ query: "hi" });
      await collect(stream);

      expect(requests[0]?.headers.get("Authorization")).toBe("Bearer my-token");
    });

    it("sets Accept: text/event-stream header", async () => {
      const { client, requests } = mockClient(() => sse(PURE_CHAT_EVENTS));
      const stream = await client.chat.stateless({ query: "hi" });
      await collect(stream);
      expect(requests[0]?.headers.get("Accept")).toBe("text/event-stream");
    });

    it("forwards AbortSignal via RequestOptions", async () => {
      const controller = new AbortController();
      controller.abort();
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        if (request.signal.aborted) {
          throw new DOMException("The operation was aborted.", "AbortError");
        }
        return sse(PURE_CHAT_EVENTS);
      };
      const client = new WeKnoraClient({
        baseUrl: "https://weknora.test/",
        apiKey: "test-key",
        fetch,
      });

      const err = await client.chat
        .stateless({ query: "hi" }, { signal: controller.signal })
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(Error);
      expect((err as Error).name).toBe("AbortError");
    });
  });

  describe("stateless() — HTTP errors", () => {
    it("throws WeKnoraApiError on 400 (empty query)", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "bad_request", error: "query is empty" }, { status: 400 }),
      );
      const err = await client.chat.stateless({ query: "" }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 400, code: "bad_request" });
    });

    it("throws WeKnoraApiError on 401 (unauthenticated)", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "unauthorized", error: "missing token" }, { status: 401 }),
      );
      const err = await client.chat.stateless({ query: "hi" }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 401, code: "unauthorized" });
    });

    it("throws WeKnoraApiError on 403 (nonexistent model)", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "forbidden", error: "model not found" }, { status: 403 }),
      );
      const err = await client.chat
        .stateless({ query: "hi", summary_model_id: "nonexistent" })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 403 });
    });

    it("throws WeKnoraApiError on 413 (body too large)", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "request body too large" }, { status: 413 }),
      );
      const err = await client.chat.stateless({ query: "hi" }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 413 });
    });

    it("throws WeKnoraApiError on 429 (rate limit)", async () => {
      const { client } = mockClient(() =>
        json({ success: false, code: "rate_limited", error: "too many requests" }, { status: 429 }),
      );
      const err = await client.chat.stateless({ query: "hi" }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 429, code: "rate_limited" });
    });
  });

  describe("stateless() — SSE events", () => {
    it("yields pure chat event sequence", async () => {
      const { client } = mockClient(() => sse(PURE_CHAT_EVENTS));
      const stream = await client.chat.stateless({ query: "hello" });
      const events = await collect(stream);
      expect(events.map((e) => e.type)).toEqual([
        "agent_query",
        "answer",
        "final_answer",
        "complete",
      ]);
    });

    it("omits tool_call and tool_result in pure chat mode", async () => {
      const { client } = mockClient(() => sse(PURE_CHAT_EVENTS));
      const stream = await client.chat.stateless({ query: "hello" });
      const events = await collect(stream);
      expect(events.filter((e) => e.type === "tool_call" || e.type === "tool_result")).toHaveLength(
        0,
      );
    });

    it("yields full RAG event sequence", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      const events = await collect(stream);
      expect(events.map((e) => e.type)).toEqual([
        "agent_query",
        "tool_call",
        "tool_result",
        "answer",
        "answer",
        "answer",
        "final_answer",
        "complete",
      ]);
    });

    it("agent_query event carries request_id and query", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      const events = await collect(stream);
      const agentQuery = events[0];
      expect(agentQuery?.type).toBe("agent_query");
      expect(agentQuery?.data).toMatchObject({ request_id: "req-1", query: "what is RAG?" });
    });

    it("complete event carries usage, elapsed_ms, and model_id", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      const events = await collect(stream);
      const complete = events.find((e) => e.type === "complete");
      expect(complete?.data).toMatchObject({
        request_id: "req-1",
        model_id: "gpt-4o",
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
        elapsed_ms: 500,
      });
    });

    it("tool_result event carries tool_call_id, tool_name, output, and references", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      const events = await collect(stream);
      const toolResult = events.find((e) => e.type === "tool_result");
      expect(toolResult?.data).toMatchObject({
        tool_call_id: "tc-1",
        tool_name: "knowledge_search",
        output: { chunks_found: 2, total_duration_ms: 150 },
      });
      const data = toolResult?.data as { references: unknown[] };
      expect(data.references).toHaveLength(2);
    });

    it("yields answer deltas as separate events", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      const events = await collect(stream);
      const answers = events.filter((e) => e.type === "answer");
      expect(answers).toHaveLength(3);
      expect(answers.map((a) => (a.data as { delta: string }).delta)).toEqual([
        "RAG",
        " stands for Retrieval",
        "",
      ]);
    });

    it("empty delta keepalive is yielded", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      const events = await collect(stream);
      const emptyDelta = events.find(
        (e) => e.type === "answer" && (e.data as { delta: string }).delta === "",
      );
      expect(emptyDelta).toBeDefined();
    });

    it("sets requestId after consuming agent_query", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      expect(stream.requestId).toBeNull();
      for await (const event of stream) {
        expect(event.type).toBe("agent_query");
        break;
      }
      expect(stream.requestId).toBe("req-1");
    });

    it("final_answer references match tool_result references", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      const events = await collect(stream);
      const toolResult = events.find((e) => e.type === "tool_result");
      const finalAnswer = events.find((e) => e.type === "final_answer");
      expect(toolResult).toBeDefined();
      expect(finalAnswer).toBeDefined();
      if (!toolResult || !finalAnswer) throw new Error("missing events");
      const toolRefs = (toolResult.data as { references: unknown[] }).references;
      const finalRefs = (finalAnswer.data as { references: unknown[] }).references;
      expect(finalRefs).toEqual(toolRefs);
    });
  });

  describe("stateless() — SSE line endings", () => {
    it("parses CRLF (\\r\\n) line endings", async () => {
      const body = `${RAG_EVENTS.map((e) => `event: ${e.event}\r\ndata: ${JSON.stringify(e.data)}`).join("\r\n\r\n")}\r\n\r\n`;
      const { client } = mockClient(
        () => new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
      );
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      const events = await collect(stream);
      expect(events.map((e) => e.type)).toEqual([
        "agent_query",
        "tool_call",
        "tool_result",
        "answer",
        "answer",
        "answer",
        "final_answer",
        "complete",
      ]);
    });

    it("parses mixed LF and CRLF line endings", async () => {
      const events: Array<{ event: string; data: unknown }> = [
        { event: "agent_query", data: { request_id: "req-mix", query: "test" } },
        { event: "answer", data: { delta: "hi" } },
        { event: "final_answer", data: { content: "hi", done: true, references: [] } },
        {
          event: "complete",
          data: {
            request_id: "req-mix",
            model_id: "m",
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            elapsed_ms: 10,
          },
        },
      ];
      const sep = (i: number): string => (i % 2 === 0 ? "\n" : "\r\n");
      const body = events
        .map((e, i) => `event: ${e.event}${sep(i)}data: ${JSON.stringify(e.data)}`)
        .join(sep(0) + sep(0));
      const { client } = mockClient(
        () => new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
      );
      const stream = await client.chat.stateless({ query: "test" });
      const collected = await collect(stream);
      expect(collected.map((e) => e.type)).toEqual([
        "agent_query",
        "answer",
        "final_answer",
        "complete",
      ]);
    });
  });

  describe("stateless() — in-stream error", () => {
    it("yields error event with code, message, and request_id", async () => {
      const events: Array<{ event: string; data: unknown }> = [
        { event: "agent_query", data: { request_id: "req-err", query: "test" } },
        {
          event: "error",
          data: { code: "MODEL_UNAVAILABLE", message: "model is down", request_id: "req-err" },
        },
      ];
      const { client } = mockClient(() => sse(events));
      const stream = await client.chat.stateless({ query: "test" });
      const collected = await collect(stream);
      expect(collected).toHaveLength(2);
      expect(collected[1]).toMatchObject({
        type: "error",
        data: { code: "MODEL_UNAVAILABLE", message: "model is down", request_id: "req-err" },
      });
    });

    it("closes stream after error without complete event", async () => {
      const events: Array<{ event: string; data: unknown }> = [
        { event: "agent_query", data: { request_id: "req-err", query: "test" } },
        {
          event: "error",
          data: { code: "STREAM_INTERRUPTED", message: "connection lost", request_id: "req-err" },
        },
      ];
      const { client } = mockClient(() => sse(events));
      const stream = await client.chat.stateless({ query: "test" });
      const collected = await collect(stream);
      expect(collected.some((e) => e.type === "complete")).toBe(false);
    });
  });

  describe("stateless() — handle.stop()", () => {
    it("throws if requestId is null (before agent_query consumed)", async () => {
      const { client } = mockClient(() => sse(RAG_EVENTS));
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      expect(stream.requestId).toBeNull();
      const err = await stream.stop().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
    });

    it("POSTs to /stop with requestId after agent_query consumed", async () => {
      const { client, requests } = mockClient((req) => {
        if (req.url.endsWith("/stop")) return json({ success: true });
        return sse(RAG_EVENTS);
      });
      const stream = await client.chat.stateless({ query: "what is RAG?" });
      for await (const event of stream) {
        if (event.type === "agent_query") break;
      }
      await stream.stop();
      const stopReq = requests.find((r) => r.url.endsWith("/stop"));
      expect(stopReq?.method).toBe("POST");
      expect(stopReq?.url).toBe("https://weknora.test/api/v1/knowledge-chat-stateless/stop");
      await expect(stopReq?.json()).resolves.toEqual({ request_id: "req-1" });
    });

    it("delivers final_answer and complete after stop() without break (spec §6.3)", async () => {
      const events: Array<{ event: string; data: unknown }> = [
        { event: "agent_query", data: { request_id: "req-stop", query: "test" } },
        { event: "answer", data: { delta: "partial" } },
        { event: "final_answer", data: { content: "partial", done: true, references: [] } },
        {
          event: "complete",
          data: {
            request_id: "req-stop",
            model_id: "gpt-4o",
            usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
            elapsed_ms: 50,
          },
        },
      ];
      const { client, requests } = mockClient((req) => {
        if (req.url.endsWith("/stop")) return json({ success: true });
        return sse(events);
      });
      const stream = await client.chat.stateless({ query: "test" });

      const received: StatelessChatEvent[] = [];
      for await (const event of stream) {
        received.push(event);
        if (event.type === "answer") {
          await stream.stop();
        }
      }

      expect(received.map((e) => e.type)).toEqual([
        "agent_query",
        "answer",
        "final_answer",
        "complete",
      ]);
      expect(requests.some((r) => r.url.endsWith("/stop"))).toBe(true);
    });
  });

  describe("stopStateless()", () => {
    it("POSTs to /knowledge-chat-stateless/stop with request_id in body", async () => {
      const { client, requests } = mockClient(() => json({ success: true }));
      await client.chat.stopStateless({ request_id: "req-abc" });
      expect(requests[0]?.method).toBe("POST");
      expect(requests[0]?.url).toBe("https://weknora.test/api/v1/knowledge-chat-stateless/stop");
      await expect(requests[0]?.json()).resolves.toEqual({ request_id: "req-abc" });
    });

    it("returns void on 200", async () => {
      const { client } = mockClient(() => json({ success: true }));
      const result = await client.chat.stopStateless({ request_id: "req-abc" });
      expect(result).toBeUndefined();
    });

    it("returns void on 200 even for unknown request_id (idempotent)", async () => {
      const { client } = mockClient(() => json({ success: true }));
      const result = await client.chat.stopStateless({ request_id: "nonexistent" });
      expect(result).toBeUndefined();
    });

    it("throws WeKnoraApiError on non-OK", async () => {
      const { client } = mockClient(() =>
        json({ success: false, error: "internal error" }, { status: 500 }),
      );
      const err = await client.chat
        .stopStateless({ request_id: "req-abc" })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(WeKnoraApiError);
      expect(err).toMatchObject({ status: 500 });
    });
  });
});
