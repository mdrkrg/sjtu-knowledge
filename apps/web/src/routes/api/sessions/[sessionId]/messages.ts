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
}: {
  params: { sessionId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const sessionId = parseUuid(params.sessionId);
    const sessions = new SessionService();
    const scope = sessions.scope(sessionId, principal.userId);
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
    const turn = sessions.beginTurn(sessionId, principal.userId, workspaceId, key, input.message);
    if (turn.replay && turn.status !== "completed") return repeatedTurnResponse(turn.status);

    const abortController = new AbortController();
    let cancelled = false;
    const onAbort = () => {
      cancelled = true;
      abortController.abort();
    };
    request.signal.addEventListener("abort", onAbort, { once: true });
    const iterator = new ChatService(sessions, workspaceService).streamAnswer({
      sessionId,
      userId: principal.userId,
      turnId: turn.turnId,
      message: input.message,
      knowledgeIds: input.knowledge_ids,
      signal: abortController.signal,
    });
    let first: IteratorResult<ChatEvent>;
    try {
      first = await iterator.next();
    } catch (error) {
      request.signal.removeEventListener("abort", onAbort);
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
          request.signal.removeEventListener("abort", onAbort);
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
                  message: error instanceof Error ? error.message : String(error),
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
        request.signal.removeEventListener("abort", onAbort);
        closed = true;
        await iterator.return(undefined);
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return chatErrorResponse(error);
  }
}
