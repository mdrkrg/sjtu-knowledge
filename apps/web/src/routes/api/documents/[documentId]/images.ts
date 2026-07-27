import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { getDocumentImage } from "@/server/documents/image-proxy";
import { errorResponse, parseOptionalAttempt, parseWorkspaceId } from "@/server/validation";

export async function GET({
  params,
  request,
}: {
  params: { documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const query = new URL(request.url).searchParams;
    const filePath = query.get("file_path");
    if (!filePath) return new Response(null, { status: 404 });
    const workspaceId = parseWorkspaceId(query.get("workspace_id") ?? "");
    const attempt = parseOptionalAttempt(query);
    return await getDocumentImage(
      params.documentId,
      filePath,
      await getPrincipalWorkspaceService(principal, workspaceId),
      attempt,
    );
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Workspace not found:"))
      return Response.json(
        {
          success: false,
          error: { code: "WORKSPACE_NOT_FOUND", message: error.message, retryable: false },
        },
        { status: 404 },
      );
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
