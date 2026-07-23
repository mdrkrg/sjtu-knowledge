import { errorResponse, parseWorkspaceId, ValidationError } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";

export async function PUT({
  request,
  params,
}: {
  request: Request;
  params: { knowledgeBaseId: string };
}) {
  try {
    if (!params.knowledgeBaseId) throw new ValidationError("Invalid knowledge base ID");
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    const service = await getWorkspaceService(workspaceId);
    return Response.json(await service.toggleKnowledgeBasePin(params.knowledgeBaseId));
  } catch (error) {
    return errorResponse(error);
  }
}
