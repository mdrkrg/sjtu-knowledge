import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { CardService, CardSourceUnavailableError } from "@/server/cards/service";
import { logger, runWithLogContext } from "@/server/logging";
import { SessionService } from "@/server/sessions/service";
import { createCardSchema, errorResponse, parseJson, parseWorkspaceId } from "@/server/validation";

export async function GET({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    await getPrincipalWorkspaceService(principal, workspaceId);
    return Response.json({
      success: true,
      data: await new CardService().list(workspaceId, principal.userId),
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Workspace not found:"))
      return Response.json(
        {
          success: false,
          error: { code: "WORKSPACE_NOT_FOUND", message: error.message, retryable: false },
        },
        { status: 404 },
      );
    return authErrorResponse(error) ?? errorResponse(error);
  }
}

function createErrorResponse(error: unknown): Response | undefined {
  if (error instanceof CardSourceUnavailableError)
    return Response.json(
      {
        success: false,
        error: {
          code: "CARD_SOURCE_UNAVAILABLE",
          message: error.message,
          retryable: false,
        },
      },
      { status: 404 },
    );
  return undefined;
}

export async function POST({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const input = await parseJson(request, createCardSchema);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      const startedAt = performance.now();
      await getPrincipalWorkspaceService(principal, workspaceId);
      await new SessionService().requireMessageSource({
        sessionId: input.source_session_id,
        messageId: input.source_message_id,
        userId: principal.userId,
        workspaceId,
      });
      const card = await new CardService().create(
        workspaceId,
        principal.userId,
        input.content,
        input.source_session_id,
        input.source_message_id,
      );
      logger.info("card.created", {
        card_id: card.id,
        position: card.position,
        content_chars: Array.from(input.content).length,
        duration_ms: performance.now() - startedAt,
      });
      return Response.json({ success: true, data: card }, { status: 201 });
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Workspace not found:"))
      return Response.json(
        {
          success: false,
          error: { code: "WORKSPACE_NOT_FOUND", message: error.message, retryable: false },
        },
        { status: 404 },
      );
    return authErrorResponse(error) ?? createErrorResponse(error) ?? errorResponse(error);
  }
}
