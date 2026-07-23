import { CardService } from "@/server/cards/service";
import { logger, runWithLogContext } from "@/server/logging";
import {
  errorResponse,
  parseJson,
  parseWorkspaceId,
  reorderCardsSchema,
} from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";
export async function PUT({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const input = await parseJson(request, reorderCardsSchema);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      const startedAt = performance.now();
      await getWorkspaceService(workspaceId);
      const cards = new CardService().reorder(workspaceId, input.card_ids);
      logger.info("card.reordered", {
        card_count: input.card_ids.length,
        duration_ms: performance.now() - startedAt,
      });
      return Response.json(cards);
    });
  } catch (error) {
    return errorResponse(error);
  }
}
