import { requireCsrf } from "@/server/auth/csrf";
import { getPrincipalWorkspaceService, requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import {
  createKnowledgeBaseSchema,
  errorResponse,
  parseJson,
  parseWorkspaceId,
} from "@/server/validation";

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    const service = await getPrincipalWorkspaceService(principal, workspaceId);
    return Response.json(await service.listKnowledgeBases());
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(
      new URL(request.url).searchParams.get("workspace_id") ?? "",
    );
    const input = await parseJson(request, createKnowledgeBaseSchema);
    return Response.json(
      await (await getPrincipalWorkspaceService(principal, workspaceId)).createKnowledgeBase(input),
      {
        status: 201,
      },
    );
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
