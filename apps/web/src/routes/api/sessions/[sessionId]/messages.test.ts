import { describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  streamAnswer: vi.fn(),
  get: vi.fn(),
}));

vi.mock("@/server/chat/service", () => ({
  ChatService: class {
    streamAnswer = fixture.streamAnswer;
  },
}));
vi.mock("@/server/sessions/service", () => ({
  SessionService: class {
    get = fixture.get;
  },
}));

import { POST } from "./messages";

const sessionId = "00000000-0000-4000-8000-000000000001";

function request(): Request {
  return new Request(`http://localhost/api/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "ZooKeeper" }),
  });
}

describe("session message SSE route", () => {
  it("aborts the ChatService stream when the reader cancels", async () => {
    let receivedSignal: AbortSignal | undefined;
    fixture.get.mockReturnValue({ id: sessionId });
    fixture.streamAnswer.mockImplementation(async function* (_id, _message, signal) {
      receivedSignal = signal;
      yield { name: "start", data: { message_id: "message-1" } };
      await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve()));
    });

    const response = await POST({ params: { sessionId }, request: request() });
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await vi.waitFor(() => expect(receivedSignal?.aborted).toBe(true));
  });

  it("emits one terminal provider error when the producer throws", async () => {
    fixture.get.mockReturnValue({ id: sessionId });
    fixture.streamAnswer.mockImplementation(() => {
      throw new Error("upstream failed");
    });

    const response = await POST({ params: { sessionId }, request: request() });
    const body = await response.text();
    expect(body).toBe(
      'event: error\ndata: {"code":"provider_error","detail":"upstream failed"}\n\n',
    );
  });
});
