import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  principal: { userId: "user-1", sessionId: "app-session-1", tokenProvider: {} },
  requirePrincipal: vi.fn(),
  getWorkspaceService: vi.fn(),
  scope: vi.fn(),
  beginTurn: vi.fn(),
  streamAnswer: vi.fn(),
  chatConstructor: vi.fn(),
}));

vi.mock("@/server/auth/principal", () => ({
  requirePrincipal: fixture.requirePrincipal,
  getPrincipalWorkspaceService: fixture.getWorkspaceService,
}));
vi.mock("@/server/sessions/service", () => ({
  SessionNotFoundError: class SessionNotFoundError extends Error {},
  SessionService: class {
    scope = fixture.scope;
    beginTurn = fixture.beginTurn;
  },
}));
vi.mock("@/server/chat/service", () => ({
  ChatTurnStateError: class ChatTurnStateError extends Error {},
  ChatService: class {
    constructor(sessions: unknown, workspaceService: unknown) {
      fixture.chatConstructor(sessions, workspaceService);
    }
    streamAnswer = fixture.streamAnswer;
  },
}));

import { AuthSessionError } from "@/server/auth/session";
import { POST } from "./messages";

const sessionId = "00000000-0000-4000-8000-000000000001";
const idempotencyKey = "00000000-0000-4000-8000-000000000002";

function request(origin = "http://localhost", body: unknown = { message: "ZooKeeper" }): Request {
  return new Request(`http://localhost/api/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: "sjtu_session=test-session-token",
      Origin: origin,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
}

function nativeEvent() {
  const req = Object.assign(new EventEmitter(), { aborted: false });
  const res = Object.assign(new EventEmitter(), { destroyed: false, writableFinished: false });
  return { req, res, event: { node: { req, res } } as never };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_PUBLIC_ORIGIN = "http://localhost";
  fixture.requirePrincipal.mockResolvedValue(fixture.principal);
  fixture.getWorkspaceService.mockResolvedValue({ workspace: "service" });
  fixture.scope.mockReturnValue({ id: sessionId, workspace_id: "10001" });
  fixture.beginTurn.mockReturnValue({
    turnId: "00000000-0000-4000-8000-000000000003",
    userMessage: {},
    replay: false,
    status: "pending",
  });
});

describe("session message SSE route", () => {
  it("uses principal ownership, membership, idempotency, and the current ChatService interface", async () => {
    fixture.streamAnswer.mockImplementation(async function* () {
      yield {
        name: "start",
        data: {
          turn_id: "00000000-0000-4000-8000-000000000003",
          message_id: "message-1",
        },
      };
    });

    const response = await POST({ params: { sessionId }, request: request() });
    expect(response.status).toBe(200);
    expect(fixture.scope).toHaveBeenCalledWith(sessionId, "user-1");
    expect(fixture.getWorkspaceService).toHaveBeenCalledWith(fixture.principal, 10001);
    expect(fixture.beginTurn).toHaveBeenCalledWith(
      sessionId,
      "user-1",
      10001,
      idempotencyKey,
      "ZooKeeper",
    );
    expect(fixture.chatConstructor).toHaveBeenCalledWith(
      expect.objectContaining({ scope: fixture.scope, beginTurn: fixture.beginTurn }),
      { workspace: "service" },
    );
    expect(fixture.streamAnswer).toHaveBeenCalledWith({
      sessionId,
      userId: "user-1",
      turnId: "00000000-0000-4000-8000-000000000003",
      message: "ZooKeeper",
      knowledgeIds: undefined,
      signal: expect.any(AbortSignal),
    });
  });

  it("aborts the ChatService stream when the reader cancels", async () => {
    let receivedSignal: AbortSignal | undefined;
    fixture.streamAnswer.mockImplementation(async function* (input: { signal?: AbortSignal }) {
      receivedSignal = input.signal;
      yield {
        name: "start",
        data: {
          turn_id: "00000000-0000-4000-8000-000000000003",
          message_id: "message-1",
        },
      };
      await new Promise<void>((resolve) =>
        input.signal?.addEventListener("abort", () => resolve()),
      );
    });

    const response = await POST({ params: { sessionId }, request: request() });
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await vi.waitFor(() => expect(receivedSignal?.aborted).toBe(true));
  });

  it("aborts generation when the native connection closes before start", async () => {
    let receivedSignal: AbortSignal | undefined;
    fixture.streamAnswer.mockImplementation(async function* (input: { signal?: AbortSignal }) {
      receivedSignal = input.signal;
      await new Promise<void>((resolve) => {
        if (input.signal?.aborted) resolve();
        else input.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      yield* [];
    });
    const native = nativeEvent();

    const responsePromise = POST({
      params: { sessionId },
      request: request(),
      nativeEvent: native.event,
    });
    await vi.waitFor(() => expect(receivedSignal).toBeDefined());
    native.res.emit("close");
    const response = await responsePromise;

    expect(receivedSignal?.aborted).toBe(true);
    await response.body?.cancel();
  });

  it("aborts generation when the native connection closes after start", async () => {
    let receivedSignal: AbortSignal | undefined;
    fixture.streamAnswer.mockImplementation(async function* (input: { signal?: AbortSignal }) {
      receivedSignal = input.signal;
      yield {
        name: "start",
        data: {
          turn_id: "00000000-0000-4000-8000-000000000003",
          message_id: "message-1",
        },
      };
      await new Promise<void>((resolve) =>
        input.signal?.addEventListener("abort", () => resolve(), { once: true }),
      );
    });
    const native = nativeEvent();
    const response = await POST({
      params: { sessionId },
      request: request(),
      nativeEvent: native.event,
    });
    const reader = response.body?.getReader();
    await reader?.read();

    native.res.emit("close");

    await vi.waitFor(() => expect(receivedSignal?.aborted).toBe(true));
    await reader?.cancel();
  });

  it("emits the current terminal provider error event when the producer throws", async () => {
    fixture.streamAnswer.mockImplementation(async function* () {
      yield {
        name: "start",
        data: {
          turn_id: "00000000-0000-4000-8000-000000000003",
          message_id: "message-1",
        },
      };
      throw new Error("upstream failed");
    });

    const response = await POST({ params: { sessionId }, request: request() });
    expect(await response.text()).toBe(
      'event: start\ndata: {"turn_id":"00000000-0000-4000-8000-000000000003","message_id":"message-1"}\n\nevent: error\ndata: {"turn_id":"00000000-0000-4000-8000-000000000003","code":"provider_error","message":"回答服务暂时不可用，请稍后重试。","retryable":true}\n\n',
    );
  });

  it("forwards explicit multiple and empty knowledge scopes", async () => {
    fixture.streamAnswer.mockImplementation(async function* () {
      yield {
        name: "complete",
        data: {
          turn_id: "00000000-0000-4000-8000-000000000003",
          id: "message-2",
          role: "assistant",
          parts: [{ type: "text", text: "ok" }],
          references: [],
        },
      };
    });

    await (
      await POST({
        params: { sessionId },
        request: request("http://localhost", { message: "Scoped", knowledge_ids: ["a", "b"] }),
      })
    ).text();
    await (
      await POST({
        params: { sessionId },
        request: request("http://localhost", { message: "Empty", knowledge_ids: [] }),
      })
    ).text();

    expect(fixture.streamAnswer).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ message: "Scoped", knowledgeIds: ["a", "b"] }),
    );
    expect(fixture.streamAnswer).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ message: "Empty", knowledgeIds: [] }),
    );
  });
  it("forwards document and scoped tag filters", async () => {
    fixture.streamAnswer.mockImplementation(async function* () {
      yield {
        name: "complete",
        data: {
          turn_id: "00000000-0000-4000-8000-000000000003",
          id: "message-scope",
          role: "assistant",
          parts: [{ type: "text", text: "ok" }],
          references: [],
        },
      };
    });

    await (
      await POST({
        params: { sessionId },
        request: request("http://localhost", {
          message: "Scoped tags",
          knowledge_base_ids: ["kb-a", "kb-b"],
          mentioned_items: [{ id: "tag-a", type: "tag", kb_id: "kb-a" }],
        }),
      })
    ).text();

    expect(fixture.streamAnswer).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Scoped tags",
        knowledgeBaseIds: ["kb-a", "kb-b"],
        mentionedItems: [{ id: "tag-a", type: "tag", kb_id: "kb-a" }],
      }),
    );
  });

  it.each([
    null,
    "a",
    [1],
    [""],
    ["   "],
  ])("rejects invalid knowledge scope %# before opening SSE", async (knowledgeIds) => {
    const response = await POST({
      params: { sessionId },
      request: request("http://localhost", { message: "Invalid", knowledge_ids: knowledgeIds }),
    });

    expect(response.status).toBe(400);
    expect(fixture.streamAnswer).not.toHaveBeenCalled();
  });

  it("rejects lost workspace membership before creating a turn", async () => {
    fixture.getWorkspaceService.mockRejectedValue(new Error("Workspace not found: 10001"));
    const response = await POST({ params: { sessionId }, request: request() });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      success: false,
      error: { code: "SESSION_NOT_FOUND", message: "Session not found", retryable: false },
    });
    expect(fixture.beginTurn).not.toHaveBeenCalled();
    expect(fixture.streamAnswer).not.toHaveBeenCalled();
  });

  it("checks CSRF and authentication before path or body validation", async () => {
    const csrf = await POST({
      params: { sessionId: "invalid" },
      request: request("http://evil.example", { message: "" }),
    });
    expect(csrf.status).toBe(403);
    await expect(csrf.json()).resolves.toMatchObject({
      success: false,
      error: { code: "CSRF_REJECTED" },
    });
    expect(fixture.requirePrincipal).not.toHaveBeenCalled();
    expect(fixture.scope).not.toHaveBeenCalled();

    fixture.requirePrincipal.mockRejectedValue(new AuthSessionError("AUTH_REQUIRED"));
    const auth = await POST({
      params: { sessionId: "invalid" },
      request: request("http://localhost", { message: "" }),
    });
    expect(auth.status).toBe(401);
    await expect(auth.json()).resolves.toMatchObject({
      success: false,
      error: { code: "AUTH_REQUIRED" },
    });
    expect(fixture.scope).not.toHaveBeenCalled();
  });
});
