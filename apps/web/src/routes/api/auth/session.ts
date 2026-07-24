import { requirePrincipal } from "@/server/auth/principal";
import { createRequestWeKnoraManager } from "@/server/weknora/client";
import { authRouteError, authSessionResponse } from "./_shared";

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const manager = createRequestWeKnoraManager(principal);
    const directory = await manager.getWorkspaceDirectory();
    return Response.json(
      authSessionResponse(
        directory.user,
        directory.workspaces,
        principal.expiresAt,
        principal.absoluteExpiresAt,
      ),
    );
  } catch (error) {
    return authRouteError(error);
  }
}
