import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { errorResponse } from "@/server/validation";
import { getWorkspaceManagerForPrincipal } from "@/server/weknora/client";

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const manager = getWorkspaceManagerForPrincipal(principal);
    const includeTerminal = new URL(request.url).searchParams.get("include_terminal") === "true";
    const [page, pendingCount] = await Promise.all([
      manager.listMyWorkspaceInvitations(includeTerminal),
      manager.countMyPendingWorkspaceInvitations(),
    ]);
    return Response.json({ success: true, data: { ...page, pendingCount } });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
