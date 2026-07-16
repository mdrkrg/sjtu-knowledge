import { mockActor } from "@/server/auth/mock-actor";
import {
  errorResponse,
  parseJson,
  parseTenantId,
  updateWorkspaceSchema,
} from "@/server/validation";
import { WorkspaceService } from "@/server/workspaces/service";
export async function GET({
  params,
  request,
}: {
  params: { tenantId: string };
  request: Request;
}): Promise<Response> {
  try {
    return Response.json({
      success: true,
      data: new WorkspaceService().get(parseTenantId(params.tenantId), mockActor(request)),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function PUT({
  params,
  request,
}: {
  params: { tenantId: string };
  request: Request;
}): Promise<Response> {
  try {
    const input = await parseJson(request, updateWorkspaceSchema);
    return Response.json({
      success: true,
      data: new WorkspaceService().update(
        parseTenantId(params.tenantId),
        input,
        mockActor(request),
      ),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
export async function DELETE({
  params,
  request,
}: {
  params: { tenantId: string };
  request: Request;
}): Promise<Response> {
  try {
    new WorkspaceService().delete(parseTenantId(params.tenantId), mockActor(request));
    return Response.json({ success: true, message: "Workspace deleted successfully" });
  } catch (error) {
    return errorResponse(error);
  }
}
