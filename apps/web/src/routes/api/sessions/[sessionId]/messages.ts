import { ChatService } from "@/server/chat/service";
import { getDocument } from "@/server/documents/catalog";
import { SessionService } from "@/server/sessions/service";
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
    input.document_ids.forEach(getDocument);
    new SessionService().get(sessionId);
    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const emit = (name: string, data: unknown): void =>
          controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`));
        timer = setInterval(() => controller.enqueue(encoder.encode(": ping\n\n")), 15_000);
        void (async () => {
          try {
            for await (const event of new ChatService().streamAnswer(
              sessionId,
              input.message,
              input.document_ids,
            ))
              emit(event.name, event.data);
          } finally {
            if (timer) clearInterval(timer);
            controller.close();
          }
        })();
      },
      cancel() {
        if (timer) clearInterval(timer);
      },
    });
    request.signal.addEventListener("abort", () => {
      if (timer) clearInterval(timer);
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
