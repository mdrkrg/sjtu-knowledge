import type { Grant } from "@sjtu-knowledge/provisioning-core";
import type { CanvasCourse } from "./canvas.ts";
import type { DaemonDeps } from "./deps.ts";

/**
 * Persist the Canvas LTI context id onto the grant whenever Canvas reports a
 * new value. This column is the routing key the web handoff resolves course
 * workspaces with, so it must be in place no later than the tenant mapping.
 * Returns the updated grant, or null when nothing changed.
 */
export async function backfillLtiContextId(
  deps: DaemonDeps,
  grant: Grant,
  course: CanvasCourse,
): Promise<Grant | null> {
  if (course.ltiContextId === undefined || course.ltiContextId === grant.ltiContextId) return null;
  const updated: Grant = {
    ...grant,
    ltiContextId: course.ltiContextId,
    updatedAt: new Date(),
  };
  await deps.grants.update(updated);
  return updated;
}
