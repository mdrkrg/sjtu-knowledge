import type { IncomingMessage, ServerResponse } from "node:http";
import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { type ChatEvent, ChatService, ChatTurnStateError } from "@/server/chat/service";
import { SessionNotFoundError, SessionService } from "@/server/sessions/service";
import {
  chatRequestSchema,
  errorResponse,
  idempotencyKeySchema,
  parseJson,
  parseUuid,
  parseWorkspaceId,
} from "@/server/validation";
import { chatErrorMessage } from "@/shared/chat-errors";

interface NativeRequestEvent {
  node?: { req?: IncomingMessage; res?: ServerResponse };
}

function observeClientDisconnect(
  request: Request,
  nativeEvent?: NativeRequestEvent,
): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const requestMessage = nativeEvent?.node?.req;
  const responseMessage = nativeEvent?.node?.res;
  const abort = () => controller.abort();
  const close = () => {
    if (!responseMessage?.writableFinished) abort();
  };
  request.signal.addEventListener("abort", abort, { once: true });
  requestMessage?.once("aborted", abort);
  responseMessage?.once("close", close);
  responseMessage?.once("error", abort);
  if (
    request.signal.aborted ||
    requestMessage?.aborted ||
    (responseMessage?.destroyed && !responseMessage.writableFinished)
  )
    abort();
  return {
    signal: controller.signal,
    cleanup: () => {
      request.signal.removeEventListener("abort", abort);
      requestMessage?.off("aborted", abort);
      responseMessage?.off("close", close);
      responseMessage?.off("error", abort);
    },
  };
}

function chatErrorResponse(error: unknown): Response {
  const auth = authErrorResponse(error);
  if (auth) return auth;
  if (
    error instanceof SessionNotFoundError ||
    (error instanceof Error && error.message.startsWith("Workspace not found:"))
  )
    return Response.json(
      {
        success: false,
        error: { code: "SESSION_NOT_FOUND", message: "Session not found", retryable: false },
      },
      { status: 404 },
    );
  if (error instanceof ChatTurnStateError)
    return Response.json(
      {
        success: false,
        error: { code: error.code, message: error.message, retryable: error.retryable },
      },
      { status: 409 },
    );
  return errorResponse(error);
}

function repeatedTurnResponse(status: "pending" | "streaming" | "failed" | "cancelled"): Response {
  const active = status === "pending" || status === "streaming";
  return Response.json(
    {
      success: false,
      error: {
        code: active ? "TURN_IN_PROGRESS" : "TURN_FAILED",
        message: active ? "Turn already in progress" : "Turn cannot be replayed",
        retryable: active,
        details: { status },
      },
    },
    { status: 409 },
  );
}

export async function POST({
  params,
  request,
  nativeEvent,
}: {
  params: { sessionId: string };
  request: Request;
  nativeEvent?: NativeRequestEvent;
}): Promise<Response> {
  const disconnect = observeClientDisconnect(request, nativeEvent);
  let streamOwnsDisconnect = false;
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const sessionId = parseUuid(params.sessionId);
    const sessions = new SessionService();
    const scope = await sessions.scope(sessionId, principal.userId);
    const workspaceId = parseWorkspaceId(scope.workspace_id);
    const workspaceService = await getPrincipalWorkspaceService(principal, workspaceId);
    const key = request.headers.get("Idempotency-Key");
    if (!key || !idempotencyKeySchema.safeParse(key).success)
      return Response.json(
        {
          success: false,
          error: {
            code: "INVALID_IDEMPOTENCY_KEY",
            message: "Idempotency-Key must be a UUID",
            retryable: false,
          },
        },
        { status: 400 },
      );
    const input = await parseJson(request, chatRequestSchema);
    const turn = await sessions.beginTurn(
      sessionId,
      principal.userId,
      workspaceId,
      key,
      input.message,
    );
    if (turn.replay && turn.status !== "completed") return repeatedTurnResponse(turn.status);

    const abortController = new AbortController();
    let cancelled = false;
    const onAbort = () => {
      cancelled = true;
      abortController.abort();
    };
    if (disconnect.signal.aborted) onAbort();
    else disconnect.signal.addEventListener("abort", onAbort, { once: true });
    const iterator = new ChatService(sessions, workspaceService).streamAnswer({
      sessionId,
      userId: principal.userId,
      turnId: turn.turnId,
      message: input.message,
      knowledgeBaseId: input.knowledge_base_id,
      knowledgeBaseIds: input.knowledge_base_ids,
      knowledgeIds: input.knowledge_ids,
      tagIds: input.tag_ids,
      mentionedItems: input.mentioned_items,
      signal: abortController.signal,
    });
    let first: IteratorResult<ChatEvent>;
    try {
      first = await iterator.next();
    } catch (error) {
      disconnect.signal.removeEventListener("abort", onAbort);
      throw error;
    }

    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const finish = () => {
          if (closed) return;
          closed = true;
          if (timer) clearInterval(timer);
          disconnect.signal.removeEventListener("abort", onAbort);
          disconnect.cleanup();
          if (!cancelled) controller.close();
        };
        const emit = (event: ChatEvent): void => {
          if (!closed && !cancelled)
            controller.enqueue(
              encoder.encode(`event: ${event.name}\ndata: ${JSON.stringify(event.data)}\n\n`),
            );
        };
        timer = setInterval(() => {
          if (!closed && !cancelled) controller.enqueue(encoder.encode(": ping\n\n"));
        }, 15_000);
        void (async () => {
          try {
            if (!first.done) emit(first.value);
            while (!first.done && !cancelled) {
              const next = await iterator.next();
              if (next.done) break;
              emit(next.value);
            }
          } catch (error) {
            if (!(error instanceof DOMException && error.name === "AbortError"))
              emit({
                name: "error",
                data: {
                  turn_id: turn.turnId,
                  code: "provider_error",
                  message: chatErrorMessage("provider_error"),
                  retryable: true,
                },
              });
          } finally {
            finish();
          }
        })();
      },
      async cancel() {
        cancelled = true;
        abortController.abort();
        if (timer) clearInterval(timer);
        disconnect.signal.removeEventListener("abort", onAbort);
        disconnect.cleanup();
        closed = true;
        await iterator.return(undefined);
      },
    });
    streamOwnsDisconnect = true;
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return chatErrorResponse(error);
  } finally {
    if (!streamOwnsDisconnect) disconnect.cleanup();
  }
}
