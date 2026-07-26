import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import {
  errorResponse,
  parseWorkspaceId,
  parseWorkspacePage,
  parseWorkspacePageSize,
} from "@/server/validation";
import { getWorkspaceManagerForPrincipal } from "@/server/weknora/client";

export async function GET({
  params,
  request,
}: {
  params: { workspaceId: string };
  request: Request;
}): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const workspaceId = parseWorkspaceId(params.workspaceId);
    const search = new URL(request.url).searchParams;
    const page = parseWorkspacePage(search.get("page"));
    const pageSize = parseWorkspacePageSize(search.get("page_size"));
    const q = search.get("q")?.trim() || undefined;
    const data = await getWorkspaceManagerForPrincipal(principal).listWorkspaceMembers(
      workspaceId,
      { page, page_size: pageSize, q },
    );
    return Response.json({ success: true, data });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
