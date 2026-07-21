import { getDocument } from "@/server/documents/catalog";
import { errorResponse, parseTenantId } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";

export async function GET({
  params,
  request,
}: {
  params: { documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    const workspaceId = parseTenantId(new URL(request.url).searchParams.get("workspace_id") ?? "");
    return Response.json(
      await getDocument(params.documentId, workspaceId, await getWorkspaceService(workspaceId)),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
