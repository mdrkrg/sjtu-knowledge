import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  streamAnswer: vi.fn(),
  authorize: vi.fn(),
}));

vi.mock("@/server/chat/service", () => ({
  ChatService: class {
    streamAnswer = fixture.streamAnswer;
  },
}));
vi.mock("@/server/sessions/access", () => ({ authorizeSession: fixture.authorize }));

import { POST } from "./messages";

const sessionId = "00000000-0000-4000-8000-000000000001";

function request(): Request {
  return new Request(`http://localhost/api/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "ZooKeeper" }),
  });
}

afterEach(() => vi.clearAllMocks());

describe("session message SSE route", () => {
  it("aborts the ChatService stream when the reader cancels", async () => {
    let receivedSignal: AbortSignal | undefined;
    fixture.authorize.mockResolvedValue({ id: sessionId, workspace_id: "10001" });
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
    fixture.authorize.mockResolvedValue({ id: sessionId, workspace_id: "10001" });
    fixture.streamAnswer.mockImplementation(() => {
      throw new Error("upstream failed");
    });

    const response = await POST({ params: { sessionId }, request: request() });
    const body = await response.text();
    expect(body).toBe(
      'event: error\ndata: {"code":"provider_error","detail":"upstream failed"}\n\n',
    );
  });

  it("rejects a persisted session before opening an SSE response after membership loss", async () => {
    fixture.authorize.mockRejectedValue(new Error("Workspace not found: 10001"));
    const response = await POST({ params: { sessionId }, request: request() });
    expect(response.status).toBe(404);
    expect(fixture.streamAnswer).not.toHaveBeenCalled();
  });
});
