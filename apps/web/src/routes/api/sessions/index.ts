import { SessionService } from "@/server/sessions/service";
import { createSessionSchema, errorResponse, parseJson, parseUuid } from "@/server/validation";

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const workspaceId = new URL(request.url).searchParams.get("workspace_id");
    if (!workspaceId) return Response.json({ detail: "Invalid UUID" }, { status: 422 });
    return Response.json(new SessionService().list(parseUuid(workspaceId)));
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const input = await parseJson(request, createSessionSchema);
    return Response.json(
      new SessionService().create(input.workspace_id, input.title, input.workflow_id),
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
