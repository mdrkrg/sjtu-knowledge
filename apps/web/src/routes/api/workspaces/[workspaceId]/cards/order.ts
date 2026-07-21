import { CardService } from "@/server/cards/service";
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
    await getWorkspaceService(workspaceId);
    return Response.json(new CardService().reorder(workspaceId, input.card_ids));
  } catch (error) {
    return errorResponse(error);
  }
}
