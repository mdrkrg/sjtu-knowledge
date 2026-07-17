import { mockActor } from "@/server/auth/mock-actor";
import { createWorkspaceSchema, errorResponse, parseJson } from "@/server/validation";
import { WorkspaceService } from "@/server/workspaces/service";
export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    return Response.json({
      success: true,
      data: { items: new WorkspaceService().list(mockActor(request)) },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const input = await parseJson(request, createWorkspaceSchema);
    return Response.json(
      {
        success: true,
        data: new WorkspaceService().create(input.name, input.description, mockActor(request)),
      },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
