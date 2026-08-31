import type { DaemonDeps } from "../deps.ts";
import { WeKnoraBindingError } from "../weknora.ts";

const PUSH_LIMIT = 100;

/**
 * Push the LTI bindings of every active enrollment that has a SIS id and a
 * WeKnora user id but no successful push yet. This is the retry path for
 * failed pushes: ensureUser/addMember only run on roster changes, so the
 * convergence marker is what makes a failed push visible to later sweeps.
 *
 * Failures never abort the sweep. Deterministic rejections (unknown
 * registration, unknown or tenantless user) are marked as pushed and logged
 * so they do not retry forever; the marker resets when the SIS id changes.
 * Transient failures leave the marker empty for the next sweep.
 */
export async function pushPendingLtiBindings(
  deps: DaemonDeps,
  ltiRegistrationId: number | null,
): Promise<void> {
  if (ltiRegistrationId === null) return;
  const pending = (await deps.enrollments.listPendingLtiBindingPushes(PUSH_LIMIT)).filter(
    (row): row is typeof row & { studentSisUserId: string; weknoraUserId: string } =>
      row.studentSisUserId !== null && row.weknoraUserId !== null,
  );
  for (const row of pending) {
    try {
      await deps.weknora.pushLtiBinding(ltiRegistrationId, row.studentSisUserId, row.weknoraUserId);
    } catch (error) {
      const permanent = error instanceof WeKnoraBindingError && error.permanent;
      const message = `lti binding push for ${row.studentEmail} failed: ${error instanceof Error ? error.message : "unknown error"}`;
      if (permanent) {
        await deps.enrollments.markLtiBindingPushed(row.courseId, row.studentEmail, new Date());
      }
      await deps.rosterLog.append(row.courseId, "partial", message);
      continue;
    }
    await deps.enrollments.markLtiBindingPushed(row.courseId, row.studentEmail, new Date());
  }
}
