import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import {
  errorResponse,
  parseJson,
  parseWorkspaceId,
  parseWorkspacePage,
  parseWorkspacePageSize,
  workspaceInvitationSchema,
} from "@/server/validation";
import { getWorkspaceManagerForPrincipal } from "@/server/weknora/client";

interface RouteInput {
  params: { workspaceId: string };
  request: Request;
}

export async function GET({ params, request }: RouteInput): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const search = new URL(request.url).searchParams;
    const data = await getWorkspaceManagerForPrincipal(principal).listWorkspaceInvitations(
      workspaceId,
      {
        page: parseWorkspacePage(search.get("page")),
        page_size: parseWorkspacePageSize(search.get("page_size")),
        include_terminal: search.get("include_terminal") === "true",
      },
    );
    return Response.json({ success: true, data });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}

export async function POST({ params, request }: RouteInput): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const input = await parseJson(request, workspaceInvitationSchema);
    const data = await getWorkspaceManagerForPrincipal(principal).inviteWorkspaceMember(
      workspaceId,
      input,
    );
    return Response.json({ success: true, data }, { status: 201 });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
