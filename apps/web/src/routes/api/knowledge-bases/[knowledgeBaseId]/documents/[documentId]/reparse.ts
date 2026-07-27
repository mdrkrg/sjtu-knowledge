import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { errorResponse, parseWorkspaceId, ValidationError } from "@/server/validation";

export async function POST({
  params,
  request,
}: {
  params: { knowledgeBaseId: string; documentId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    if (!params.knowledgeBaseId.trim()) throw new ValidationError("Invalid knowledge base ID");
    if (!params.documentId.trim()) throw new ValidationError("Invalid document ID");
    const status = await (
      await getPrincipalWorkspaceService(principal, workspaceId)
    ).reparseKnowledgeFile(params.knowledgeBaseId, params.documentId);
    return Response.json({ success: true, data: status });
  } catch (error) {
    const authResponse = authErrorResponse(error);
    if (authResponse) return authResponse;
    if (
      error instanceof Error &&
      (error.message.startsWith("Workspace not found:") ||
        error.message.startsWith("Knowledge base not found:") ||
        error.message.startsWith("Document not found:"))
    )
      return Response.json(
        {
          success: false,
          error: { code: "DOCUMENT_NOT_FOUND", message: "Document not found", retryable: false },
        },
        { status: 404 },
      );
    return errorResponse(error);
  }
}
