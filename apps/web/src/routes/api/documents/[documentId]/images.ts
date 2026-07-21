import { getDocumentImage } from "@/server/documents/image-proxy";
import { errorResponse, parseWorkspaceId } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";

export { getDocumentImage } from "@/server/documents/image-proxy";

export async function GET({
  params,
  request,
}: {
  params: { documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    const query = new URL(request.url).searchParams;
    const filePath = query.get("file_path");
    if (!filePath) return new Response(null, { status: 404 });
    const workspaceId = parseWorkspaceId(query.get("workspace_id") ?? "");
    return await getDocumentImage(
      params.documentId,
      filePath,
      workspaceId,
      await getWorkspaceService(workspaceId),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
