import { ChatService } from "@/server/chat/service";
import { authorizeSession } from "@/server/sessions/access";
import { chatRequestSchema, errorResponse, parseJson, parseUuid } from "@/server/validation";
export async function POST({
  params,
  request,
}: {
  params: { sessionId: string };
  request: Request;
}): Promise<Response> {
  try {
    const sessionId = parseUuid(params.sessionId);
    const input = await parseJson(request, chatRequestSchema);
    await authorizeSession(sessionId);
    const encoder = new TextEncoder();
    const abortController = new AbortController();
    let timer: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    let cancelled = false;
    const onAbort = () => {
      cancelled = true;
      abortController.abort();
    };
    request.signal.addEventListener("abort", onAbort, { once: true });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const finish = () => {
          if (closed) return;
          closed = true;
          if (timer) clearInterval(timer);
          request.signal.removeEventListener("abort", onAbort);
          if (!cancelled) controller.close();
        };
        const emit = (name: string, data: unknown): void => {
          if (!closed && !cancelled)
            controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`));
        };
        timer = setInterval(() => {
          if (!closed && !cancelled) controller.enqueue(encoder.encode(": ping\n\n"));
        }, 15_000);
        void (async () => {
          try {
            for await (const event of new ChatService().streamAnswer(
              sessionId,
              input.message,
              input.knowledge_ids,
              abortController.signal,
            ))
              emit(event.name, event.data);
          } catch (error) {
            if (!(error instanceof DOMException && error.name === "AbortError"))
              emit("error", {
                code: "provider_error",
                detail: error instanceof Error ? error.message : String(error),
              });
          } finally {
            finish();
          }
        })();
      },
      cancel() {
        cancelled = true;
        abortController.abort();
        if (timer) clearInterval(timer);
        request.signal.removeEventListener("abort", onAbort);
        closed = true;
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
    return errorResponse(error);
  }
}
