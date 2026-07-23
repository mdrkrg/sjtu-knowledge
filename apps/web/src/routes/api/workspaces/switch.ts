import { logger, runWithLogContext } from "@/server/logging";
import { errorResponse, parseJson, switchWorkspaceSchema } from "@/server/validation";
import { getWorkspaceService } from "@/server/weknora/client";
import type { WorkspaceRecord } from "@/shared/contracts";

export async function POST({ request }: { request: Request }): Promise<Response> {
  try {
    const { workspace_id: workspaceId } = await parseJson(request, switchWorkspaceSchema);
    return await runWithLogContext({ workspace_id: String(workspaceId) }, async () => {
      const startedAt = performance.now();
      const service = await getWorkspaceService(workspaceId);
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
      return Response.json(workspace);
    });
  } catch (error) {
    return errorResponse(error);
  }
}
