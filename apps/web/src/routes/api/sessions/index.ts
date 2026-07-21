import { SessionService } from "@/server/sessions/service";
import { createSessionSchema, errorResponse, parseJson, parseTenantId } from "@/server/validation";
import { ensureLocalWorkspace } from "@/server/workspaces/persistence";
export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const workspaceId = parseTenantId(new URL(request.url).searchParams.get("workspace_id") ?? "");
    await ensureLocalWorkspace(workspaceId);
    return Response.json(new SessionService().list(workspaceId));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const input = await parseJson(request, createSessionSchema);
    const workspaceId = parseTenantId(input.workspace_id);
    await ensureLocalWorkspace(workspaceId);
    return Response.json(new SessionService().create(workspaceId, input.title, input.workflow_id), {
      status: 201,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
