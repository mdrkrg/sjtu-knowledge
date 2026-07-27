import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { CardService } from "@/server/cards/service";
import { logger, runWithLogContext } from "@/server/logging";
import {
  errorResponse,
  parseJson,
  parseWorkspaceId,
  reorderCardsSchema,
} from "@/server/validation";

export async function PUT({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const input = await parseJson(request, reorderCardsSchema);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      const startedAt = performance.now();
      const workspace = await getPrincipalWorkspaceService(principal, workspaceId);
      await workspace.requireWriteAccess();
      const cards = new CardService().reorder(workspaceId, input.card_ids);
      logger.info("card.reordered", {
        card_count: input.card_ids.length,
        duration_ms: performance.now() - startedAt,
      });
      return Response.json({ success: true, data: cards });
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
