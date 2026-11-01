import { afterEach, describe, expect, it, vi } from "vitest";
import { bindPageSession, pageSessionEnded, resetPageSession } from "@/lib/session-context";
import type { StreamHandlers } from "@/shared/contracts";
import {
  fetchDocument,
  getKnowledgeFileStatus,
  listSessions,
  streamChat,
  uploadKnowledgeFile,
  WorkspaceRequestError,
} from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  resetPageSession();
});

const completeEvent =
  'event: complete\ndata: {"id":"a","role":"assistant","parts":[],"references":[]}\n\n';

const noopHandlers: StreamHandlers = {
  start: () => undefined,
  title: () => undefined,
  delta: () => undefined,
  complete: () => undefined,
  error: () => undefined,
};

/** The chat stream uses its own fetch, so the request has to be captured here. */
function captureStreamRequests(): Request[] {
  const requests: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(
        input instanceof Request
          ? input
          : new Request(new URL(String(input), "http://localhost"), init),
      );
      return new Response(completeEvent);
    }),
  );
  return requests;
}

describe("workspace API", () => {
  it("fetches a document through the shared Ky client", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            success: true,
            data: { id: "zookeeper", name: "ZooKeeper", sections: [] },
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDocument("1", "zookeeper")).resolves.toMatchObject({ id: "zookeeper" });
  });

  it("lists sessions through the encoded workspace query helper", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ success: true, data: { items: [], next_cursor: null } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    bindPageSession("course-session");
    await listSessions("10001");
    const request = (fetchMock.mock.calls as unknown as [Request][])[0]?.[0];
    expect(request).toBeInstanceOf(Request);
    if (!request) throw new Error("Expected a session request");
    expect(request.url).toContain("/api/sessions?workspace_id=10001&limit=30");
    expect(request.headers.get("X-App-Session-Id")).toBe("course-session");
  });

  it("stops the page once the session it bound to is replaced", async () => {
    bindPageSession("course-session");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            success: false,
            error: {
              code: "AUTH_SESSION_REPLACED",
              message: "Page session replaced",
              retryable: false,
            },
          },
          { status: 403 },
        ),
      ),
    );

    await expect(listSessions("10001")).rejects.toMatchObject({
      status: 403,
      code: "AUTH_SESSION_REPLACED",
    });
    expect(pageSessionEnded()).toBe(true);
  });

  it("stops the page when the session it bound to expired", async () => {
    bindPageSession("course-session");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            success: false,
            error: { code: "AUTH_EXPIRED", message: "Authentication expired", retryable: false },
          },
          { status: 401 },
        ),
      ),
    );

    await expect(listSessions("10001")).rejects.toMatchObject({ status: 401 });
    expect(pageSessionEnded()).toBe(true);
  });

  it("keeps an unbound page on a 401 so its first check can render the gate", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            success: false,
            error: { code: "AUTH_REQUIRED", message: "Authentication required", retryable: false },
          },
          { status: 401 },
        ),
      ),
    );

    await expect(listSessions("10001")).rejects.toMatchObject({ status: 401 });
    expect(pageSessionEnded()).toBe(false);
  });

  it("keeps a bound page running for a 403 that leaves the session intact", async () => {
    bindPageSession("course-session");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            success: false,
            error: { code: "CSRF_REJECTED", message: "Request origin rejected", retryable: false },
          },
          { status: 403 },
        ),
      ),
    );

    await expect(listSessions("10001")).rejects.toMatchObject({ status: 403 });
    expect(pageSessionEnded()).toBe(false);
  });

  it("binds streamed chat requests to the page session", async () => {
    const requests = captureStreamRequests();
    bindPageSession("course-session");

    await streamChat("session", { message: "Hi", knowledge_ids: [] }, noopHandlers, "turn-1");

    expect(requests[0]?.headers.get("X-App-Session-Id")).toBe("course-session");
  });

  it("parses split SSE blocks from the message endpoint", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('event: start\ndata: {"message_id":"m"}\n\nevent: ti'));
        controller.enqueue(
          encoder.encode(
            'tle\ndata: {"title":"ZooKeeper 协调机制"}\n\nevent: delta\ndata: {"text":"Hi"}\n\nevent: warning\ndata: {"malformed_tag_count":2,"unknown_id_count":3,"duplicate_id_count":4,"unbound_tag_count":5,"missing_citation_count":6}\n\nevent: complete\ndata: {"id":"a","role":"assistant","parts":[],"references":[]}\n\n',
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
    const handlers: StreamHandlers = {
      start: () => events.push("start"),
      title: ({ title }) => events.push(title),
      delta: ({ text }) => events.push(text),
      warning: ({
        malformed_tag_count,
        unknown_id_count,
        duplicate_id_count,
        unbound_tag_count,
        missing_citation_count,
      }) =>
        events.push(
          `warning:${malformed_tag_count}/${unknown_id_count}/${duplicate_id_count}/${unbound_tag_count}/${missing_citation_count}`,
        ),
      complete: () => events.push("complete"),
      error: () => events.push("error"),
    };
    await streamChat(
      "session",
      { message: "Hi" },
      handlers,
      "9f7a8ca2-6ca4-4c40-8b58-18f18e0bc9ed",
    );
    expect(events).toEqual(["start", "ZooKeeper 协调机制", "Hi", "warning:2/3/4/5/6", "complete"]);
  });

  it("serializes multiple and empty knowledge scopes exactly", async () => {
    const requests = captureStreamRequests();

    await streamChat(
      "session",
      { message: "Scoped", knowledge_ids: ["a", "b"] },
      noopHandlers,
      "turn-1",
    );
    await streamChat("session", { message: "Empty", knowledge_ids: [] }, noopHandlers, "turn-2");

    await expect(requests[0]?.clone().json()).resolves.toEqual({
      message: "Scoped",
      knowledge_ids: ["a", "b"],
    });
    await expect(requests[1]?.clone().json()).resolves.toEqual({
      message: "Empty",
      knowledge_ids: [],
    });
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
        } satisfies StreamHandlers,
        "9f7a8ca2-6ca4-4c40-8b58-18f18e0bc9ed",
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
      } satisfies StreamHandlers,
      "9f7a8ca2-6ca4-4c40-8b58-18f18e0bc9ed",
    );
    expect(events).toEqual(["complete"]);
  });

  it("uploads an original File as multipart without the default timeout", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ success: true, data: { id: "doc" } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    await uploadKnowledgeFile("10001", "kb/a", file);
    const request = (fetchMock.mock.calls as unknown as [Request][])[0]?.[0];
    expect(request?.url).toContain("/api/knowledge-bases/kb%2Fa/documents?workspace_id=10001");
    expect(request?.method).toBe("POST");
    expect(request?.headers.get("content-type")).toContain("multipart/form-data");
  });

  it("checks an encoded knowledge status route", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ success: true, data: { id: "doc" } })),
    );
    vi.stubGlobal("fetch", fetchMock);
    await getKnowledgeFileStatus("10001", "kb/a", "doc/a");
    const request = (fetchMock.mock.calls as unknown as [Request][])[0]?.[0];
    expect(request?.url).toContain(
      "/api/knowledge-bases/kb%2Fa/documents/doc%2Fa/status?workspace_id=10001",
    );
  });

  it("localizes failed chat streams instead of showing server text", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { success: false, error: { code: "BUSY", message: "Session is busy", retryable: true } },
          { status: 409 },
        ),
      ),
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
        "turn-1",
      ),
    ).rejects.toEqual(new WorkspaceRequestError(409, "操作与当前状态冲突，请刷新后重试。", "BUSY"));
  });

  it("maps chat transport failures to Chinese copy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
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
        "turn-1",
      ),
    ).rejects.toEqual(new WorkspaceRequestError(0, "网络异常，请稍后重试。", "NETWORK_ERROR"));
  });

  it("maps non-JSON chat errors through the HTTP status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("upstream", { status: 502, statusText: "Bad Gateway" })),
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
        "turn-1",
      ),
    ).rejects.toEqual(new WorkspaceRequestError(502, "服务暂时不可用，请稍后重试。"));
  });

  it("rejects a successful stream response without a body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 204 })),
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
        "turn-1",
      ),
    ).rejects.toThrow("连接中断，请重试。");
  });

  it("dispatches terminal error events and rejects unknown SSE events", async () => {
    const respond = (body: string) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(body)),
      );
    const errors: string[] = [];
    const handlers: StreamHandlers = {
      start: () => undefined,
      title: () => undefined,
      delta: () => undefined,
      complete: () => undefined,
      error: ({ message }) => errors.push(message),
    };
    respond('event: error\ndata: {"message":"Provider failed"}\n\n');
    await streamChat("session", { message: "Hi" }, handlers, "turn-1");
    expect(errors).toEqual(["Provider failed"]);

    respond('event: mystery\ndata: {"value":1}\n\n');
    await expect(streamChat("session", { message: "Hi" }, handlers, "turn-2")).rejects.toThrow(
      "回答服务响应异常，请重试。",
    );
  });
});
