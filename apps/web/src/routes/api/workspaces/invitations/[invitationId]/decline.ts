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
    await getWorkspaceManagerForPrincipal(principal).declineWorkspaceInvitation(
      parsePositiveId(params.invitationId, "invitation ID"),
    );
    return new Response(null, { status: 204 });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
