import { SessionService } from "@/server/sessions/service";
import { createSessionSchema, errorResponse, parseJson, parseTenantId } from "@/server/validation";
export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const workspaceId = new URL(request.url).searchParams.get("workspace_id");
    if (!workspaceId) throw new Error("Invalid tenant ID");
    return Response.json(new SessionService().list(parseTenantId(workspaceId)));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const input = await parseJson(request, createSessionSchema);
    return Response.json(
      new SessionService().create(
        parseTenantId(input.workspace_id),
        input.title,
        input.workflow_id,
      ),
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
