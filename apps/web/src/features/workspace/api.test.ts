import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDocument, listSessions, streamChat } from "./api";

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
    await expect(fetchDocument("1", "zookeeper")).resolves.toMatchObject({ id: "zookeeper" });
  });

  it("lists sessions through the encoded workspace query helper", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([])));
    vi.stubGlobal("fetch", fetchMock);
    await listSessions("10001");
    const request = (fetchMock.mock.calls as unknown as [Request][])[0]?.[0];
    expect(request).toBeInstanceOf(Request);
    if (!request) throw new Error("Expected a session request");
    expect(request.url).toContain("/api/sessions?workspace_id=10001");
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
      { message: "Hi" },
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

  it("ignores ping blocks and rejects a stream without a terminal event", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(': ping\n\nevent: delta\ndata: {"text":"Hi"}\n\n'));
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(stream)),
    );
    await expect(
      streamChat(
        "session",
        { message: "Hi" },
        {
          start: () => undefined,
          title: () => undefined,
          delta: () => undefined,
          complete: () => undefined,
          error: () => undefined,
        },
      ),
    ).rejects.toThrow("聊天流在完成前中断。");
  });

  it("ignores events after a terminal event", async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'event: complete\ndata: {"id":"a","role":"assistant","parts":[],"references":[]}\n\nevent: delta\ndata: {"text":"ignored"}\n\n',
          ),
        );
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(stream)),
    );
    const events: string[] = [];
    await streamChat(
      "session",
      { message: "Hi" },
      {
        start: () => events.push("start"),
        title: () => events.push("title"),
        delta: () => events.push("delta"),
        complete: () => events.push("complete"),
        error: () => events.push("error"),
      },
    );
    expect(events).toEqual(["complete"]);
  });
});
