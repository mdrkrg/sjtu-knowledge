import { createWorkspaceSchema, errorResponse, parseJson } from "@/server/validation";
import { WorkspaceService } from "@/server/workspaces/service";

export async function GET(): Promise<Response> {
  return Response.json(new WorkspaceService().list());
}
export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const input = await parseJson(request, createWorkspaceSchema);
    return Response.json(new WorkspaceService().create(input.name), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
