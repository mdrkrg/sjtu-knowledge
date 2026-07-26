import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import {
  errorResponse,
  parseJson,
  parseWorkspaceId,
  workspaceInviteLinkSchema,
} from "@/server/validation";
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
    const input = await parseJson(request, workspaceInviteLinkSchema);
    const data = await getWorkspaceManagerForPrincipal(principal).createWorkspaceInviteLink(
      workspaceId,
      input,
    );
    return Response.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
