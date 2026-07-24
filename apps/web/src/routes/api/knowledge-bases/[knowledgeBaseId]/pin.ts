import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { errorResponse, parseWorkspaceId, ValidationError } from "@/server/validation";

export async function PUT({
  request,
  params,
}: {
  request: Request;
  params: { knowledgeBaseId: string };
}) {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    if (!params.knowledgeBaseId) throw new ValidationError("Invalid knowledge base ID");
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    const service = await getPrincipalWorkspaceService(principal, workspaceId);
    return Response.json(await service.toggleKnowledgeBasePin(params.knowledgeBaseId));
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
