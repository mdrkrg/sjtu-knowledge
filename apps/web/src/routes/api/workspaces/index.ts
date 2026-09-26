import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { createWorkspaceSchema, errorResponse, parseJson } from "@/server/validation";
import {
  getWorkspaceDirectoryForPrincipal,
  getWorkspaceManagerForPrincipal,
} from "@/server/weknora/client";
import type { WorkspaceBootstrap } from "@/shared/contracts";

export async function GET({ request }: { request: Request }): Promise<Response> {
  try {
    const principal = await requirePrincipal(request);
    const directory = await getWorkspaceDirectoryForPrincipal(principal);
    const data: WorkspaceBootstrap = { ...directory, authMethod: principal.authMethod };
    return Response.json({ success: true, data });
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const input = await parseJson(request, createWorkspaceSchema);
    const manager = getWorkspaceManagerForPrincipal(principal);
    const workspaceId = await manager.createWorkspace(input);
    return Response.json(
      {
        success: true,
        data: { workspaceId: String(workspaceId), activeWorkspaceId: String(workspaceId) },
      },
      { status: 201 },
    );
  } catch (error) {
    return authErrorResponse(error) ?? errorResponse(error);
  }
}
