import { eq } from "drizzle-orm";
import { getDatabase } from "../db/client";
import { workspaces } from "../db/schema";
import { getWorkspaceService } from "../weknora/client";

export async function ensureLocalWorkspace(workspaceId: number): Promise<void> {
  const service = await getWorkspaceService(workspaceId);
  const current = await service.authMe();
  if (current.tenant?.id !== workspaceId) throw new Error(`Workspace not found: ${workspaceId}`);

  const { db } = getDatabase();
  db.insert(workspaces)
    .values({
      id: current.tenant.id,
      name: current.tenant.name,
      description: current.tenant.description,
      status: current.tenant.status,
      createdAt: current.tenant.created_at,
      updatedAt: current.tenant.updated_at,
    })
    .onConflictDoUpdate({
      target: workspaces.id,
      set: {
        name: current.tenant.name,
        description: current.tenant.description,
        status: current.tenant.status,
        createdAt: current.tenant.created_at,
        updatedAt: current.tenant.updated_at,
      },
      where: eq(workspaces.id, current.tenant.id),
    })
    .run();
}
