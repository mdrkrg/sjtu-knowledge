import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { errorResponse, parseWorkspaceId, ValidationError } from "@/server/validation";

export async function DELETE({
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
    await (await getPrincipalWorkspaceService(principal, workspaceId)).deleteKnowledgeFile(
      params.knowledgeBaseId,
      params.documentId,
    );
    return new Response(null, { status: 204 });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
