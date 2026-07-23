import { logger, runWithLogContext } from "@/server/logging";
import { authorizeSession } from "@/server/sessions/access";
import { SessionService } from "@/server/sessions/service";
import { errorResponse, parseUuid } from "@/server/validation";

export async function POST({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    const sessionId = parseUuid(params.sessionId);
    const authorized = await authorizeSession(sessionId);
    return runWithLogContext(
      { workspace_id: authorized.workspace_id, session_id: sessionId },
      () => {
        const startedAt = performance.now();
        const forked = new SessionService().fork(sessionId);
        logger.info("session.forked", {
          forked_session_id: forked.id,
          message_count: forked.message_count,
          duration_ms: performance.now() - startedAt,
        });
        return Response.json(forked, { status: 201 });
      },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
