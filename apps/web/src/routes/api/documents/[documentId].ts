import { getDocument } from "@/server/documents/catalog";
import { errorResponse, parseWorkspaceId } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";

export async function GET({
  params,
  request,
}: {
  params: { documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    const service = await getWorkspaceService(workspaceId);
    return Response.json(await getDocument(params.documentId, service));
  } catch (error) {
    return errorResponse(error);
  }
}
