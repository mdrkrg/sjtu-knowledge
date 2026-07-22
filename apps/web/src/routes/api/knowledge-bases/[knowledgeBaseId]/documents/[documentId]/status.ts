import { errorResponse, parseWorkspaceId, ValidationError } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";

export async function GET({
  params,
  request,
}: {
  params: { knowledgeBaseId: string; documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    if (!params.knowledgeBaseId.trim()) throw new ValidationError("Invalid knowledge base ID");
    if (!params.documentId.trim()) throw new ValidationError("Invalid document ID");
    const service = await getWorkspaceService(workspaceId);
    return Response.json(
      await service.getKnowledgeFileStatus(params.knowledgeBaseId, params.documentId),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
