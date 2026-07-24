import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { CardService } from "@/server/cards/service";
import { logger, runWithLogContext } from "@/server/logging";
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
    return Response.json({ success: true, data: new CardService().list(workspaceId) });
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
      const card = new CardService().create(workspaceId, input.content);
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
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
