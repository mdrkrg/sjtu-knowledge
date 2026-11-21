import type { Grant, GrantsRepository } from "@sjtu-knowledge/provisioning-core";
import type { CanvasCourse } from "./canvas.ts";

/** Missing Canvas metadata must not erase a previously observed routing or display ID. */
export async function backfillCanvasCourseRefs(
  grants: Pick<GrantsRepository, "update">,
  grant: Grant,
  course: CanvasCourse,
): Promise<Grant> {
  const ltiContextId = course.ltiContextId ?? grant.ltiContextId;
  const sisCourseId = course.sisCourseId ?? grant.sisCourseId;
  if (ltiContextId === grant.ltiContextId && sisCourseId === grant.sisCourseId) return grant;
  const updated = { ...grant, ltiContextId, sisCourseId, updatedAt: new Date() };
  await grants.update(updated);
  return updated;
}
