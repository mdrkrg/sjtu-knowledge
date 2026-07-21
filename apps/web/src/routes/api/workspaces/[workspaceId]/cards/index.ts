import { CardService } from "@/server/cards/service";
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
    await getWorkspaceService(workspaceId);
    return Response.json(new CardService().create(workspaceId, input.content), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
