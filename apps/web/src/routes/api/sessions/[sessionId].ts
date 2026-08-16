import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { logger, runWithLogContext } from "@/server/logging";
import { SessionNotFoundError, SessionService } from "@/server/sessions/service";
import {
  errorResponse,
  parseJson,
  parseUuid,
  parseWorkspaceId,
  updateSessionSchema,
  ValidationError,
} from "@/server/validation";

function parsePositiveInteger(
  value: string | null,
  name: string,
  maximum?: number,
): number | undefined {
  if (value === null) return undefined;
  if (!/^[1-9]\d*$/.test(value)) throw new ValidationError(`Invalid ${name}`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || (maximum !== undefined && parsed > maximum))
    throw new ValidationError(`Invalid ${name}`);
  return parsed;
}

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

async function authorizeOwnedSession(
  principal: Awaited<ReturnType<typeof requirePrincipal>>,
  sessionId: string,
): Promise<{ sessions: SessionService; workspaceId: number }> {
  const sessions = new SessionService();
  const scope = await sessions.scope(sessionId, principal.userId);
  const workspaceId = parseWorkspaceId(scope.workspace_id);
  await getPrincipalWorkspaceService(principal, workspaceId);
  return { sessions, workspaceId };
}

export async function GET({
  params,
  request,
}: {
  params: { sessionId: string };
  request: Request;
}): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const sessionId = parseUuid(params.sessionId);
    const { sessions } = await authorizeOwnedSession(principal, sessionId);
    const query = new URL(request.url).searchParams;
    if (query.has("user_id") || query.has("workspace_id"))
      throw new ValidationError("Invalid session query");
    const messageLimit =
      parsePositiveInteger(query.get("message_limit"), "message limit", 200) ?? 50;
    const beforeSequence = parsePositiveInteger(query.get("before_sequence"), "before sequence");
    const detail = await sessions.get(sessionId, principal.userId, messageLimit, beforeSequence);
    return Response.json({ success: true, data: detail });
  } catch (error) {
    return sessionErrorResponse(error);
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
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const sessionId = parseUuid(params.sessionId);
    const { sessions, workspaceId } = await authorizeOwnedSession(principal, sessionId);
    const input = await parseJson(request, updateSessionSchema);
    return await runWithLogContext(
      { workspace_id: String(workspaceId), session_id: sessionId },
      async () => {
        const startedAt = performance.now();
        const session = await sessions.rename(sessionId, principal.userId, input.title);
        logger.info("session.renamed", {
          title_chars: Array.from(input.title).length,
          duration_ms: performance.now() - startedAt,
        });
        return Response.json({ success: true, data: session });
      },
    );
  } catch (error) {
    return sessionErrorResponse(error);
  }
}

export async function DELETE({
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
    const { sessions } = await authorizeOwnedSession(principal, sessionId);
    await sessions.delete(sessionId, principal.userId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return sessionErrorResponse(error);
  }
}
