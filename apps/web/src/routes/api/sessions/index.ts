import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { logger, runWithLogContext } from "@/server/logging";
import { SessionService } from "@/server/sessions/service";
import {
  createSessionSchema,
  errorResponse,
  parseJson,
  parseWorkspaceId,
  ValidationError,
} from "@/server/validation";

function parseLimit(value: string | null): number {
  if (value === null) return 30;
  if (!/^[1-9]\d*$/.test(value)) throw new ValidationError("Invalid session limit");
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit > 100)
    throw new ValidationError("Invalid session limit");
  return limit;
}

function handleError(error: unknown): Response {
  return authErrorResponse(error) ?? errorResponse(error);
}

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const query = new URL(request.url).searchParams;
    if (query.has("user_id")) throw new ValidationError("Invalid session query");
    const workspaceId = parseWorkspaceId(query.get("workspace_id") ?? "");
    const limit = parseLimit(query.get("limit"));
    const rawCursor = query.get("cursor");
    const cursor = rawCursor === null ? undefined : rawCursor;
    await getPrincipalWorkspaceService(principal, workspaceId);
    const page = await new SessionService().list(workspaceId, principal.userId, limit, cursor);
    return Response.json({ success: true, data: page });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const input = await parseJson(request, createSessionSchema);
    const workspaceId = parseWorkspaceId(input.workspace_id);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      const startedAt = performance.now();
      await getPrincipalWorkspaceService(principal, workspaceId);
      const session = await new SessionService().create(
        workspaceId,
        principal.userId,
        input.title,
        input.workflow_id,
      );
      logger.info("session.created", {
        session_id: session.id,
        workflow_id: session.workflow_id,
        title_chars: Array.from(input.title).length,
        duration_ms: performance.now() - startedAt,
      });
      return Response.json({ success: true, data: session }, { status: 201 });
    });
  } catch (error) {
    return handleError(error);
  }
}
