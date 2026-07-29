import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { deleteUserCardsBestEffort } from "@/server/cards/cleanup";
import { errorResponse, parseWorkspaceId } from "@/server/validation";
import { getWorkspaceManagerForPrincipal } from "@/server/weknora/client";

export async function POST({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const manager = getWorkspaceManagerForPrincipal(principal);
    await manager.leaveWorkspace(workspaceId);
    deleteUserCardsBestEffort(workspaceId, principal.userId, "leave_workspace");
    return Response.json({ success: true, data: null });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
