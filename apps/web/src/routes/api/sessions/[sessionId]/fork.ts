import { z } from "zod";
import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { logger, runWithLogContext } from "@/server/logging";
import { SessionNotFoundError, SessionService } from "@/server/sessions/service";
import { errorResponse, parseJson, parseUuid, parseWorkspaceId } from "@/server/validation";

const forkSchema = z.object({ message_id: z.string() }).strict();
function sessionErrorResponse(error: unknown): Response {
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
  return errorResponse(error);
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
    const input = await parseJson(request, forkSchema);
    const messageId = parseUuid(input.message_id);
    const sessions = new SessionService();
    const scope = await sessions.scope(sessionId, principal.userId);
    await getPrincipalWorkspaceService(principal, parseWorkspaceId(scope.workspace_id));
    return runWithLogContext(
      { workspace_id: scope.workspace_id, session_id: sessionId },
      async () => {
        const startedAt = performance.now();
        const forked = await sessions.fork(sessionId, principal.userId, messageId);
        logger.info("session.forked", {
          forked_session_id: forked.id,
          message_count: forked.message_count,
          duration_ms: performance.now() - startedAt,
        });
        return Response.json({ success: true, data: forked }, { status: 201 });
      },
    );
  } catch (error) {
    return sessionErrorResponse(error);
  }
}
