import { requirePrincipal } from "@/server/auth/principal";
import { createRequestWeKnoraManager } from "@/server/weknora/client";
import { authRouteError, authSessionResponse } from "./_shared";

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const manager = createRequestWeKnoraManager(principal);
    const directory = await manager.getWorkspaceDirectory();
    return Response.json(
      authSessionResponse({
        user: directory.user,
        workspaces: directory.workspaces,
        expiresAt: principal.expiresAt,
        absoluteExpiresAt: principal.absoluteExpiresAt,
        sessionId: principal.sessionId,
      }),
      // The binding is per session: a replayed response would pin the page to an id it no longer owns.
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return authRouteError(error);
  }
}
