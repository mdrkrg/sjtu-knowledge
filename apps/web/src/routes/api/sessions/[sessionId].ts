import { logger, runWithLogContext } from "@/server/logging";
import { authorizeSession } from "@/server/sessions/access";
import { SessionService } from "@/server/sessions/service";
import { errorResponse, parseJson, parseUuid, updateSessionSchema } from "@/server/validation";

export async function GET({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    return Response.json(await authorizeSession(parseUuid(params.sessionId)));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function PATCH({
  params,
  request,
}: {
  params: { sessionId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, updateSessionSchema);
    const sessionId = parseUuid(params.sessionId);
    const authorized = await authorizeSession(sessionId);
    return runWithLogContext(
      { workspace_id: authorized.workspace_id, session_id: sessionId },
      () => {
        const startedAt = performance.now();
        const session = new SessionService().rename(sessionId, input.title);
        logger.info("session.renamed", {
          title_chars: Array.from(input.title).length,
          duration_ms: performance.now() - startedAt,
        });
        return Response.json(session);
      },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function DELETE({ params }: { params: { sessionId: string } }): Promise<Response> {
  try {
    const sessionId = parseUuid(params.sessionId);
    await authorizeSession(sessionId);
    new SessionService().delete(sessionId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
