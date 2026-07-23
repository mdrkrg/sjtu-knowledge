import { CardService } from "@/server/cards/service";
import { logger, runWithLogContext } from "@/server/logging";
import { createCardSchema, errorResponse, parseJson, parseWorkspaceId } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";
export async function GET({ params }: { params: { workspaceId: string } }): Promise<Response> {
  try {
    const workspaceId = parseWorkspaceId(params.workspaceId);
    await getWorkspaceService(workspaceId);
    return Response.json(new CardService().list(workspaceId));
  } catch (error) {
    return errorResponse(error);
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
    const input = await parseJson(request, createCardSchema);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      const startedAt = performance.now();
      await getWorkspaceService(workspaceId);
      const card = new CardService().create(workspaceId, input.content);
      logger.info("card.created", {
        card_id: card.id,
        position: card.position,
        content_chars: Array.from(input.content).length,
        duration_ms: performance.now() - startedAt,
      });
      return Response.json(card, { status: 201 });
    });
  } catch (error) {
    return errorResponse(error);
  }
}
