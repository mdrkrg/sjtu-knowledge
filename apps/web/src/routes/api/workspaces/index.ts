import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { errorResponse } from "@/server/validation";
import { getWorkspaceDirectoryForPrincipal } from "@/server/weknora/client";

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const directory = await getWorkspaceDirectoryForPrincipal(principal);
    return Response.json({ success: true, data: directory });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
