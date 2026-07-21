import { errorResponse, parseTenantId } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const workspaceId = parseTenantId(new URL(request.url).searchParams.get("workspace_id") ?? "");
    const service = await getWorkspaceService(workspaceId);
    return Response.json(await service.listKnowledgeCatalog());
  } catch (error) {
    return errorResponse(error);
  }
}
