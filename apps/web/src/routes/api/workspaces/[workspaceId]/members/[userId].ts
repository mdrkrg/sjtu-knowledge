import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import {
  errorResponse,
  parseJson,
  parseWorkspaceId,
  ValidationError,
  workspaceMemberRoleSchema,
} from "@/server/validation";
import { getWorkspaceManagerForPrincipal } from "@/server/weknora/client";

interface RouteInput {
  params: { workspaceId: string; userId: string };
  request: Request;
}

const memberId = (value: string): string => {
  const id = value.trim();
  if (!id) throw new ValidationError("Invalid member ID");
  return id;
};

export async function PUT({ params, request }: RouteInput): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const { role } = await parseJson(request, workspaceMemberRoleSchema);
    await getWorkspaceManagerForPrincipal(principal).updateWorkspaceMemberRole(
      workspaceId,
      memberId(params.userId),
      role,
    );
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
    await getWorkspaceManagerForPrincipal(principal).removeWorkspaceMember(
      workspaceId,
      memberId(params.userId),
    );
    return new Response(null, { status: 204 });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
