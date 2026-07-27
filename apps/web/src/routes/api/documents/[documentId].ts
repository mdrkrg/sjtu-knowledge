import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { getDocument } from "@/server/documents/catalog";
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
    const workspaceId = parseWorkspaceId(query.get("workspace_id") ?? "");
    const attempt = parseOptionalAttempt(query);
    const service = await getPrincipalWorkspaceService(principal, workspaceId);
    return Response.json({
      success: true,
      data: await getDocument(params.documentId, service, attempt),
    });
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
