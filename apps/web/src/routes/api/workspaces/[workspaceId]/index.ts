import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import {
  errorResponse,
  parseJson,
  parseWorkspaceId,
  updateWorkspaceSchema,
} from "@/server/validation";
import { getWorkspaceManagerForPrincipal } from "@/server/weknora/client";

interface RouteInput {
  params: { workspaceId: string };
  request: Request;
}

export async function PUT({ params, request }: RouteInput): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const input = await parseJson(request, updateWorkspaceSchema);
    const manager = getWorkspaceManagerForPrincipal(principal);
    await manager.updateWorkspace(workspaceId, input);
    return Response.json({ success: true, data: null });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}

export async function DELETE({ params, request }: RouteInput): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const manager = getWorkspaceManagerForPrincipal(principal);
    await manager.deleteWorkspace(workspaceId);
    return Response.json({ success: true, data: null });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
