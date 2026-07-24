import { requireCsrf } from "@/server/auth/csrf";
import { requirePrincipal } from "@/server/auth/principal";
import { authErrorResponse } from "@/server/auth/session";
import { logger, runWithLogContext } from "@/server/logging";
import { errorResponse, parseJson, switchWorkspaceSchema } from "@/server/validation";
import { getWorkspaceServiceForPrincipal } from "@/server/weknora/client";
import type { WorkspaceRecord } from "@/shared/contracts";

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    requireCsrf(request);
    const principal = await requirePrincipal(request);
    const { workspace_id: workspaceId } = await parseJson(request, switchWorkspaceSchema);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      const startedAt = performance.now();
      const service = await getWorkspaceServiceForPrincipal(principal, workspaceId);
      const current = await service.authMe();
      if (!current.tenant || current.tenant.id !== workspaceId)
        throw new Error(`Workspace not found: ${workspaceId}`);
      const membership = current.memberships.find(({ tenant_id }) => tenant_id === workspaceId);
      if (!membership) throw new Error(`Workspace not found: ${workspaceId}`);
      const workspace: WorkspaceRecord = {
        id: String(current.tenant.id),
        name: current.tenant.name,
        description: current.tenant.description,
        status: current.tenant.status,
        role: membership.role,
        business: current.tenant.business,
        storageQuota: current.tenant.storage_quota,
        storageUsed: current.tenant.storage_used,
        createdAt: current.tenant.created_at,
        updatedAt: current.tenant.updated_at,
      };
      logger.info("workspace.switched", { duration_ms: performance.now() - startedAt });
      return Response.json({ success: true, data: workspace });
    });
  } catch (error) {
    const authResponse = authErrorResponse(error);
    if (authResponse) return authResponse;
    if (error instanceof Error && error.message.startsWith("Workspace not found:"))
      return Response.json(
        {
          success: false,
          error: { code: "WORKSPACE_NOT_FOUND", message: error.message, retryable: false },
        },
        { status: 404 },
      );
    return errorResponse(error);
  }
}
