import { describe, expect, it } from "vitest";
import { WeKnoraClient } from "./index.js";

function json(data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function mockClient(responder: (request: Request) => Response | Promise<Response>) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.signal?.aborted) {
      throw new DOMException("The operation was aborted", "AbortError");
    }
    const request = new Request(input, init);
    requests.push(request);
    return responder(request);
  };
  return {
    requests,
    client: new WeKnoraClient({ baseUrl: "https://weknora.test/", apiKey: "test-key", fetch }),
  };
}

describe("SearchApi.retrieve", () => {
  it("posts the complete enhanced retrieval request and unwraps stable results", async () => {
    const data = {
      rewrite_query: "login authentication failure",
      intent: "kb_search" as const,
      results: [
        {
          id: "chunk-1",
          content: "Check the identity provider configuration.",
          knowledge_id: "knowledge-1",
          chunk_index: 2,
          knowledge_title: "Login guide",
          start_at: 20,
          end_at: 59,
          score: 0.94,
          match_type: "vector" as const,
          sub_chunk_id: [],
          metadata: { owner: "platform" },
          chunk_type: "text",
          parent_chunk_id: "",
          image_info: "",
          knowledge_filename: "login.md",
          knowledge_source: "file",
          knowledge_channel: "api",
          chunk_metadata: { generated_questions: ["How do I fix login?"] },
          matched_content: "",
          knowledge_description: "Authentication troubleshooting",
          knowledge_base_id: "kb-1",
          content_segments: [
            {
              text: "Check the configured identity provider.\n![Settings](local://login.png)",
              chunk_id: "chunk-1",
              knowledge_id: "knowledge-1",
              source_start: 20,
              source_end: 94,
              chunk_type: "parent_text",
            },
            {
              text: "Confirm the callback URL before continuing.",
              chunk_id: "chunk-2",
              knowledge_id: "knowledge-1",
              source_start: 95,
              source_end: 138,
              chunk_type: "parent_text",
            },
          ],
        },
      ],
    };
    const { client, requests } = mockClient(() => json({ success: true, data }));
    const input = {
      query: "why does login fail?",
      knowledge_base_id: "kb-1",
      knowledge_base_ids: ["kb-1", "kb-2"],
      knowledge_ids: ["knowledge-1"],
      tag_ids: ["tag-1"],
      mentioned_items: [
        {
          id: "tag-2",
          name: "Troubleshooting",
          type: "tag" as const,
          kb_id: "kb-2",
          kb_name: "Operations",
        },
      ],
      enable_query_understand: true,
      enable_query_expansion: false,
      chat_model_id: "model-1",
      rerank_model_id: "rerank-model-1",
      history: [
        { role: "user" as const, content: "Where is the login page?" },
        { role: "assistant" as const, content: "It is under Account." },
      ],
    };

    const result = await client.search.retrieve(input, {
      headers: { "X-Request-ID": "req-1" },
      timeout: 130_000,
    });

    expect(result).toEqual(data);
    expect(result.results[0]?.content_segments).toEqual(data.results[0]?.content_segments);
    expect(result.results[0]?.content).not.toBe(
      result.results[0]?.content_segments?.map((segment) => segment.text).join(""),
    );
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe("https://weknora.test/api/v1/knowledge-retrieve");
    expect(requests[0]?.headers.get("X-Request-ID")).toBe("req-1");
    await expect(requests[0]?.json()).resolves.toEqual(input);
  });

  it("preserves no-retrieval intents and empty results", async () => {
    const { client } = mockClient(() =>
      json({
        success: true,
        data: { rewrite_query: "hello", intent: "greeting", results: [] },
      }),
    );

    await expect(
      client.search.retrieve({ query: "hello", knowledge_base_id: "kb-1" }),
    ).resolves.toEqual({ rewrite_query: "hello", intent: "greeting", results: [] });
  });

  it("forwards an aborted request signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const { client } = mockClient(() => json({ success: true, data: {} }));

    const error = await client.search
      .retrieve({ query: "q", knowledge_base_id: "kb-1" }, { signal: controller.signal })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).name).toBe("AbortError");
  });
});
