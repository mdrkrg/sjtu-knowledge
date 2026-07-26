import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { errorResponse, parsePositiveId, parseWorkspaceId } from "@/server/validation";
import { getWorkspaceManagerForPrincipal } from "@/server/weknora/client";

export async function DELETE({
  params,
  request,
}: {
  params: { workspaceId: string; invitationId: string };
  request: Request;
}): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const invitationId = parsePositiveId(params.invitationId, "invitation ID");
    await getWorkspaceManagerForPrincipal(principal).revokeWorkspaceInvitation(
      workspaceId,
      invitationId,
    );
    return new Response(null, { status: 204 });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
