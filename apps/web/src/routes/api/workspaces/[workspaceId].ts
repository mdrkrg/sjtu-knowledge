import { errorResponse, parseJson, parseUuid, updateWorkspaceSchema } from "@/server/validation";
import { WorkspaceService } from "@/server/workspaces/service";

export async function PATCH({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, updateWorkspaceSchema);
    return Response.json(new WorkspaceService().rename(parseUuid(params.workspaceId), input.name));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function DELETE({ params }: { params: { workspaceId: string } }): Promise<Response> {
  try {
    new WorkspaceService().delete(parseUuid(params.workspaceId));
    return new Response(null, { status: 204 });
  } catch (error) {
    return errorResponse(error);
  }
}
