import { CardService } from "@/server/cards/service";
import { errorResponse, parseJson, parseTenantId, reorderCardsSchema } from "@/server/validation";
import { ensureLocalWorkspace } from "@/server/workspaces/persistence";
export async function PUT({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    const workspaceId = parseTenantId(params.workspaceId);
    const input = await parseJson(request, reorderCardsSchema);
    await ensureLocalWorkspace(workspaceId);
    return Response.json(new CardService().reorder(workspaceId, input.card_ids));
  } catch (error) {
    return errorResponse(error);
  }
}
