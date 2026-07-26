import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { errorResponse, parsePositiveId } from "@/server/validation";
import { getWorkspaceManagerForPrincipal } from "@/server/weknora/client";

export async function POST({
  params,
  request,
}: {
  params: { invitationId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const manager = getWorkspaceManagerForPrincipal(principal);
    const membership = await manager.acceptWorkspaceInvitation(
      parsePositiveId(params.invitationId, "invitation ID"),
    );
    return Response.json({
      success: true,
      data: {
        workspaceId: String(membership.tenant_id),
        activeWorkspaceId: String(membership.tenant_id),
      },
    });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
