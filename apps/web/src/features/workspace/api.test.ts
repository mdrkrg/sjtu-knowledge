import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDocument, streamChat } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("workspace API", () => {
  it("fetches a document through the shared Ky client", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "zookeeper", name: "ZooKeeper", sections: [] }), {
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDocument("zookeeper")).resolves.toMatchObject({ id: "zookeeper" });
  });

  it("parses split SSE blocks from the message endpoint", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('event: start\ndata: {"message_id":"m"}\n\nevent: ti'));
        controller.enqueue(
          encoder.encode(
            'tle\ndata: {"title":"ZooKeeper 协调机制"}\n\nevent: delta\ndata: {"text":"Hi"}\n\nevent: complete\ndata: {"id":"a","role":"assistant","parts":[],"references":[]}\n\n',
          ),
        );
        controller.close();
      },
    });
    const fetchMock = vi.fn(
      async () => new Response(stream, { headers: { "Content-Type": "text/event-stream" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const events: string[] = [];
    await streamChat(
      "session",
      { message: "Hi", document_ids: ["zookeeper"] },
      {
        start: () => events.push("start"),
        title: ({ title }) => events.push(title),
        delta: ({ text }) => events.push(text),
        complete: () => events.push("complete"),
        error: () => events.push("error"),
      },
    );
    expect(events).toEqual(["start", "ZooKeeper 协调机制", "Hi", "complete"]);
  });
});
