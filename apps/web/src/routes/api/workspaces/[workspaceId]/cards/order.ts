import { CardService } from "@/server/cards/service";
import { errorResponse, parseJson, parseUuid, reorderCardsSchema } from "@/server/validation";

export async function PUT({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, reorderCardsSchema);
    return Response.json(new CardService().reorder(parseUuid(params.workspaceId), input.card_ids));
  } catch (error) {
    return errorResponse(error);
  }
}
