import { describeError, type Enrollment, type Grant } from "@sjtu-knowledge/provisioning-core";
import {
  CanvasApiError,
  type CanvasEnrollment,
  collectEnrollmentPages,
  isForbidden,
} from "../canvas.ts";
import { backfillCanvasCourseRefs } from "../canvas-refs.ts";
import type { DaemonDeps } from "../deps.ts";
import {
  ADD_MEMBER_OPERATION,
  MEMBERSHIP_OPERATIONS,
  PipelineStep,
  REMOVE_MEMBER_OPERATION,
} from "../pipeline/steps.ts";
import { type TokenRetryOutcome, withTeacherTokenRetry } from "../tokens/refresh.ts";

/**
 * Sweep every active course: run health checks, refresh the roster, and
 * converge membership. One failing course does not stop the others.
 */
export async function runRosterSweep(deps: DaemonDeps): Promise<void> {
  const grants = await deps.grants.claimActiveForSweep(100);
  for (const grant of grants) {
    try {
      await sweepCourse(deps, grant);
    } catch (error) {
      await deps.rosterLog.append(grant.courseId, "failed", describeError(error));
    }
  }
}

/**
 * Health checks and roster convergence for one course. Reauthorizes the
 * course when the primary teacher leaves or credentials fail, archives it
 * when the course is gone or no longer active, and otherwise converges the
 * local enrollments against Canvas.
 */
export async function sweepCourse(deps: DaemonDeps, grant: Grant): Promise<void> {
  // Re-read the grant so a concurrent fan-out or archive is never
  // overwritten by this run.
  const current = (await deps.grants.getByCourseId(grant.courseId)) ?? grant;
  if (current.status !== "active") return;
  const sweepStartedAt = new Date();
  // Any Canvas refresh in this run makes the current datasource sync log
  // stale: it failed with the old token and has not synced the fresh one yet.
  let refreshedInRun = false;

  // The first Canvas read loads the primary teacher's token; a missing or
  // unusable token reauthorizes the course from inside the retry helper.
  const course = await checkCourse(deps, current);
  if (!course.proceed) return;
  refreshedInRun ||= course.refreshed;
  await projectContentSync(deps, current);

  // One Canvas teacher list read serves both the primary-teacher health
  // check and teacher-membership convergence.
  const teachers = await retryHealthCall(deps, current, (accessToken) =>
    deps.canvas.listTeachers(current.courseId, accessToken),
  );
  if (teachers.kind === "reauthorized") return;
  refreshedInRun ||= teachers.refreshed;
  if (!(await checkPrimaryTeacher(deps, current, teachers.value))) return;

  // Run before the teacher convergence so any membership DLQ entry enqueued
  // below already finds the identity on the grant when it is replayed.
  const backfillErrors = await backfillPrimaryTeacherSisUserId(deps, current, teachers.value);
  const teacherErrors = await convergeCourseTeachers(deps, current, teachers.value);

  const pull = await pullRoster(deps, current);
  if (pull.kind === "reauthorized") {
    // Reauthorization supersedes this run, but teacher member and backfill
    // failures from above would otherwise be dropped; surface them.
    const errors = [...teacherErrors, ...backfillErrors];
    if (errors.length > 0) {
      await deps.rosterLog.append(current.courseId, "failed", errors.join("; "));
    }
    return;
  }
  refreshedInRun ||= pull.refreshed;

  // A sync failure logged before a credential refresh or a still-owed
  // credential push is stale: the datasource has not synced the fresh token
  // yet. Act on the log only when this run neither refreshed nor owes a push.
  if (
    !refreshedInRun &&
    !hasPendingCredentialPush(current) &&
    (await hasCredentialFailure(deps, current))
  ) {
    await reauthorizeWithLog(deps, current, "credentials rejected by datasource sync");
    return;
  }

  const outcome = await convergeRoster(deps, current, pull.items);
  if (outcome.removalsAuthoritative) {
    // This roster read is authoritative for the course, so any membership
    // operation recorded before it is superseded: replaying an add would
    // resurrect a student this sweep saw leave (and vice versa). Retire those;
    // entries this run enqueued for unresolved students are newer and kept.
    // A fail-closed read is not authoritative, so its queued removals survive
    // until a later healthy sweep.
    try {
      await deps.dlq.deleteByCourse(current.courseId, MEMBERSHIP_OPERATIONS, sweepStartedAt);
    } catch {
      // Best-effort cleanup: a stale entry only costs one extra idempotent
      // replay, so a cleanup failure must not fail the sweep.
    }
  }
  const sweepErrors = [...teacherErrors, ...backfillErrors];
  const error = [...sweepErrors, outcome.error].filter((part) => part !== null).join("; ");
  await deps.rosterLog.append(
    current.courseId,
    error === "" ? "success" : "partial",
    error || null,
  );
}

/** Terminal course states that archive the grant; everything else stays live. */
const ARCHIVED_COURSE_STATES = new Set(["completed", "deleted"]);

async function checkCourse(
  deps: DaemonDeps,
  grant: Grant,
): Promise<{ proceed: boolean; refreshed: boolean }> {
  const outcome = await retryHealthCall(deps, grant, async (accessToken) => {
    try {
      return await deps.canvas.getCourse(grant.courseId, accessToken);
    } catch (error) {
      if (error instanceof CanvasApiError && error.status === 404) {
        await archiveCourse(deps, grant, "course not found");
        return null;
      }
      throw error;
    }
  });
  if (outcome.kind === "reauthorized") return { proceed: false, refreshed: false };
  const course = outcome.value;
  if (course === null) return { proceed: false, refreshed: outcome.refreshed };
  // Keep the local grant in sync so a following archiveCourse write cannot
  // clobber the just-captured context id or SIS course id with a stale copy.
  grant = await backfillCanvasCourseRefs(deps.grants, grant, course);
  // Unpublished is a transient pre-live state: provisioning, syncs, and the
  // roster stay active so nothing is needed when the course is published.
  if (ARCHIVED_COURSE_STATES.has(course.workflowState)) {
    await archiveCourse(deps, grant, `course not available: ${course.workflowState}`);
    return { proceed: false, refreshed: outcome.refreshed };
  }
  return { proceed: true, refreshed: outcome.refreshed };
}

async function archiveCourse(deps: DaemonDeps, grant: Grant, reason: string): Promise<void> {
  if (grant.dsId !== null && grant.tenantId !== null) {
    await deps.weknora.pauseDataSource(grant.tenantId, grant.dsId);
    // Erase the teacher credential copy WeKnora holds; the local vault copy
    // is retired later by token retention. Both calls are idempotent, so a
    // failure keeps the grant active and the next sweep retries the archive.
    await deps.weknora.clearCredentials(grant.tenantId, grant.dsId);
  }
  await deps.grants.update({
    ...grant,
    status: "archived",
    lastSyncError: reason,
    updatedAt: new Date(),
  });
  await deps.rosterLog.append(grant.courseId, "failed", reason);
}

async function checkPrimaryTeacher(
  deps: DaemonDeps,
  grant: Grant,
  teachers: CanvasEnrollment[],
): Promise<boolean> {
  if (teachers.some((teacher) => teacher.email === grant.activeSyncTeacherEmail)) return true;
  await reauthorizeWithLog(deps, grant, "primary teacher no longer enrolled");
  return false;
}

type PullOutcome =
  | { kind: "items"; items: CanvasEnrollment[]; refreshed: boolean }
  | { kind: "reauthorized" };

/**
 * Run a Canvas call with the teacher's token. A 401 refreshes the token and
 * retries once; a failed refresh or a second 401 reauthorizes the course. A
 * 403 is a scope or permission failure that a refresh cannot fix, so it
 * reauthorizes directly.
 */
async function retryHealthCall<T>(
  deps: DaemonDeps,
  grant: Grant,
  action: (accessToken: string) => Promise<T>,
): Promise<{ kind: "value"; value: T; refreshed: boolean } | { kind: "reauthorized" }> {
  let outcome: TokenRetryOutcome<T>;
  try {
    outcome = await withTeacherTokenRetry(deps, grant.activeSyncTeacherEmail, action);
  } catch (error) {
    if (isForbidden(error)) {
      await reauthorizeWithLog(deps, grant, "canvas read forbidden (scope or permission)");
      return { kind: "reauthorized" };
    }
    throw error;
  }
  if (outcome.kind === "unavailable") {
    const reason =
      outcome.reason === "no_token"
        ? "no token stored for primary teacher"
        : outcome.reason === "refresh_failed"
          ? "token refresh failed"
          : "token still rejected after refresh";
    await reauthorizeWithLog(deps, grant, reason);
    return { kind: "reauthorized" };
  }
  return outcome;
}

async function pullRoster(deps: DaemonDeps, grant: Grant): Promise<PullOutcome> {
  const outcome = await retryHealthCall(deps, grant, (accessToken) =>
    fetchAllPages(deps, grant.courseId, accessToken),
  );
  if (outcome.kind === "reauthorized") return { kind: "reauthorized" };
  return { kind: "items", items: outcome.value, refreshed: outcome.refreshed };
}

function fetchAllPages(
  deps: DaemonDeps,
  courseId: number,
  accessToken: string,
): Promise<CanvasEnrollment[]> {
  return collectEnrollmentPages((page) => deps.canvas.listEnrollments(courseId, page, accessToken));
}

async function projectContentSync(deps: DaemonDeps, grant: Grant): Promise<void> {
  if (grant.dsId === null || grant.tenantId === null) return;
  const latest = (await deps.weknora.listSyncLogs(grant.tenantId, grant.dsId, 1))[0];
  if (latest === undefined || latest.status === "canceled") return;
  await deps.contentSyncLog.append(
    grant.courseId,
    latest.status,
    latest.errorMessage,
    latest.startedAt,
    latest.finishedAt,
  );
}

/** Whether the daemon still owes the datasource a fresh credential push. */
function hasPendingCredentialPush(grant: Grant): boolean {
  return grant.credentialPushNextRetryAt !== null && grant.credentialPushExhaustedAt === null;
}

const CREDENTIAL_FAIL_MSG = /token|credential|401/i;

async function hasCredentialFailure(deps: DaemonDeps, grant: Grant): Promise<boolean> {
  if (grant.dsId === null || grant.tenantId === null) return false;
  const logs = await deps.weknora.listSyncLogs(grant.tenantId, grant.dsId, 1);
  const latest = logs[0];
  if (latest === undefined || latest.errorMessage === null || latest.errorMessage === "") {
    return false;
  }
  return latest.status === "failed" && CREDENTIAL_FAIL_MSG.test(latest.errorMessage);
}

async function reauthorizeWithLog(deps: DaemonDeps, grant: Grant, reason: string): Promise<void> {
  await fanOutReauthorize(deps, grant.activeSyncTeacherEmail, reason);
  await deps.rosterLog.append(grant.courseId, "failed", reason);
}

async function fanOutReauthorize(
  deps: DaemonDeps,
  teacherEmail: string,
  reason: string,
): Promise<void> {
  const grants = await deps.grants.listByActiveSyncTeacher(teacherEmail);
  for (const grant of grants) {
    if (grant.status !== "active") continue;
    await deps.grants.update({
      ...grant,
      status: "reauthorize",
      lastSyncError: reason,
      updatedAt: new Date(),
    });
  }
}

/** Create the student, add them to the tenant as a viewer, and record them. */
export async function ensureStudentActive(
  deps: DaemonDeps,
  grant: Grant,
  sisUserId: string,
  email: string | null,
  localBySisUserId?: ReadonlyMap<string, Enrollment>,
): Promise<{ userId: string }> {
  const tenantId = grant.tenantId;
  if (tenantId === null) throw new Error("grant has no tenant mapping");
  const accountEmail = syntheticEmail(sisUserId);
  const existing = localBySisUserId
    ? localBySisUserId.get(sisUserId)
    : (await deps.enrollments.listByCourse(grant.courseId)).find(
        (row) => row.studentSisUserId === sisUserId,
      );
  await deps.weknora.ensureUser(accountEmail, sisUserId);
  const member = await deps.weknora.addMember(tenantId, { email: accountEmail, role: "viewer" });
  await deps.enrollments.upsert({
    courseId: grant.courseId,
    studentSisUserId: sisUserId,
    studentEmail: email ?? existing?.studentEmail ?? null,
    weknoraUserId: member.userId,
    status: "active",
    updatedAt: new Date(),
  });
  return member;
}

/**
 * Pre-create the teacher account under the deterministic sis identity and
 * add it to the course tenant as an admin. Callers resolve the teacher's
 * sis id (consent-time grant field or the Canvas teacher list).
 */
export async function ensureTeacherMember(
  deps: DaemonDeps,
  tenantId: string,
  teacherSisUserId: string,
): Promise<void> {
  const accountEmail = syntheticEmail(teacherSisUserId);
  await deps.weknora.ensureUser(accountEmail, teacherSisUserId);
  await deps.weknora.addMember(tenantId, { email: accountEmail, role: "admin" });
}

/**
 * Reserved domain of the deterministic LTI account identity: the WeKnora
 * account for a Canvas user is `<sis_user_id>@users.lti.invalid` with
 * username = sis_user_id. The domain must match WeKnora's
 * LTI_PLACEHOLDER_DOMAIN.
 */
const LTI_ACCOUNT_EMAIL_DOMAIN = "users.lti.invalid";

export function syntheticEmail(sisUserId: string): string {
  return `${sisUserId}@${LTI_ACCOUNT_EMAIL_DOMAIN}`;
}

/**
 * Grant every pending teacher of an active course their admin membership.
 * Failures are enqueued for replay through the provisioning pipeline while
 * the teacher row stays pending; a non-empty result is a partial failure.
 * A missing Canvas sis user id is not enqueued: replay consumes the same
 * missing key and cannot succeed either, so the sweep itself is the retry
 * mechanism and converges once Canvas supplies the id.
 */
async function convergeCourseTeachers(
  deps: DaemonDeps,
  grant: Grant,
  teachers: CanvasEnrollment[],
): Promise<string[]> {
  const pending = await deps.courseTeachers.listPendingByCourse(grant.courseId);
  if (pending.length === 0) return [];
  const tenantId = grant.tenantId;
  if (tenantId === null) throw new Error("grant has no tenant mapping");
  // Teacher accounts are keyed by the teacher's sis id; the authenticated
  // Canvas teacher list (fetched once per sweep by the caller) provides it
  // for every course teacher.
  const errors: string[] = [];
  const sisByTeacherEmail = new Map(
    teachers.flatMap((teacher) =>
      teacher.email !== undefined && teacher.sisUserId !== undefined
        ? [[teacher.email, teacher.sisUserId] as const]
        : [],
    ),
  );
  for (const teacher of pending) {
    const sisUserId = sisByTeacherEmail.get(teacher.teacherEmail);
    if (sisUserId === undefined) {
      // The sis id is the identity key; without it the teacher cannot be
      // keyed into WeKnora and the membership is deferred, not enqueued.
      // Every sweep retries the Canvas teacher list, so a later-supplied
      // id converges without a DLQ entry that could never replay.
      errors.push(
        `teacher ${teacher.teacherEmail} has no sis user id in Canvas; membership deferred`,
      );
      continue;
    }
    try {
      await ensureTeacherMember(deps, tenantId, sisUserId);
    } catch (error) {
      const message = describeError(error);
      errors.push(message);
      await deps.dlq.enqueue({
        courseId: grant.courseId,
        operation: PipelineStep.addTeacherMember,
        payload: { courseId: grant.courseId, teacherEmail: teacher.teacherEmail },
        error: message,
      });
      continue;
    }
    await deps.courseTeachers.updateStatus(grant.courseId, teacher.teacherEmail, "active");
  }
  return errors;
}

/**
 * Persist the primary teacher's Canvas sis id when consent never captured
 * one. Runs for every swept course, independent of pending teacher rows: a
 * course whose teacher row already converged still needs the grant column for
 * superseded-membership replays and for future sis-keyed comparisons. The
 * repository write is null-only and email-guarded, so a concurrent portal
 * capture is never overwritten from this sweep's snapshot. A failed write is
 * non-fatal and surfaces as a partial roster log.
 */
async function backfillPrimaryTeacherSisUserId(
  deps: DaemonDeps,
  grant: Grant,
  teachers: CanvasEnrollment[],
): Promise<string[]> {
  if (grant.activeSyncTeacherSisUserId !== null) return [];
  // The primary check above guarantees one entry carries the email; prefer
  // one that also carries the identity key, since Canvas may return several
  // enrollment rows for the same teacher.
  const sisUserId = teachers.find(
    (teacher) => teacher.email === grant.activeSyncTeacherEmail && teacher.sisUserId !== undefined,
  )?.sisUserId;
  if (sisUserId === undefined) return [];
  try {
    await deps.grants.backfillActiveSyncTeacherSisUserId(
      grant.courseId,
      grant.activeSyncTeacherEmail,
      sisUserId,
    );
  } catch (error) {
    return [`grant sis backfill failed: ${describeError(error)}`];
  }
  return [];
}

/** Remove the student's tenant membership and mark them left. */
export async function removeStudent(
  deps: DaemonDeps,
  grant: Grant,
  sisUserId: string,
  localBySisUserId?: ReadonlyMap<string, Enrollment>,
): Promise<void> {
  const tenantId = grant.tenantId;
  if (tenantId === null) throw new Error("grant has no tenant mapping");
  const row = localBySisUserId
    ? localBySisUserId.get(sisUserId)
    : (await deps.enrollments.listByCourse(grant.courseId)).find(
        (candidate) => candidate.studentSisUserId === sisUserId,
      );
  let userId = row?.weknoraUserId ?? null;
  if (userId === null) {
    const members = await deps.weknora.listMembers(tenantId);
    // The deterministic account email matches post-rekey accounts; the
    // stored display email matches accounts created before the rekey.
    userId =
      members.find(
        (member) =>
          member.email === syntheticEmail(sisUserId) || member.email === row?.studentEmail,
      )?.userId ?? null;
  }
  if (userId !== null) {
    await deps.weknora.removeMember(tenantId, userId);
  }
  await deps.enrollments.upsert({
    courseId: grant.courseId,
    studentSisUserId: sisUserId,
    studentEmail: row?.studentEmail ?? null,
    weknoraUserId: row?.weknoraUserId ?? null,
    status: "left",
    updatedAt: new Date(),
  });
}

function findLocalMatch(
  remoteItem: CanvasEnrollment,
  activeBySisUserId: ReadonlyMap<string, Enrollment>,
): Enrollment | undefined {
  if (remoteItem.sisUserId === undefined) return undefined;
  return activeBySisUserId.get(remoteItem.sisUserId);
}

async function convergeRoster(
  deps: DaemonDeps,
  grant: Grant,
  remote: CanvasEnrollment[],
): Promise<{
  status: "success" | "partial";
  error: string | null;
  /** Whether this read may retire queued membership operations. */
  removalsAuthoritative: boolean;
}> {
  // One read of the course's local rows serves matching, additions, and
  // removals; per-student lookups turned a 200-student course into 200+
  // queries.
  const localRows = await deps.enrollments.listByCourse(grant.courseId);
  const localBySisUserId = new Map(localRows.map((row) => [row.studentSisUserId, row] as const));
  const activeLocal = localRows.filter((row) => row.status === "active");
  const activeBySisUserId = new Map(activeLocal.map((row) => [row.studentSisUserId, row] as const));
  const errors: string[] = [];
  let removalsAuthoritative = true;

  const matched = new Set<string>();
  for (const remoteItem of remote) {
    const match = findLocalMatch(remoteItem, activeBySisUserId);
    if (match) matched.add(match.studentSisUserId);
  }

  for (const remoteItem of remote) {
    // The roster endpoint returns every enrollment type; only students get
    // tenant membership.
    if (remoteItem.type !== undefined && remoteItem.type !== "StudentEnrollment") continue;
    if (findLocalMatch(remoteItem, activeBySisUserId)) continue;
    const sisUserId = remoteItem.sisUserId;
    if (sisUserId === undefined) {
      // The email is display-only and cannot identify a WeKnora account, so
      // an enrollment without a sis id fails closed (known-gaps "无学工号的用户不入列、不建号、不授成员资格").
      errors.push(
        `enrollment missing sis user id (email: ${remoteItem.email ?? "none"}); not enrolled`,
      );
      continue;
    }
    try {
      await ensureStudentActive(deps, grant, sisUserId, remoteItem.email ?? null, localBySisUserId);
    } catch (error) {
      const message = describeError(error);
      errors.push(message);
      await deps.dlq.enqueue({
        courseId: grant.courseId,
        operation: ADD_MEMBER_OPERATION,
        payload: { courseId: grant.courseId, sisUserId, email: remoteItem.email ?? null },
        error: message,
      });
    }
  }

  // Symmetric fail-closed guard: a roster where student rows exist but none
  // carries a sis id is a data-quality fault (read_sis overridden off, SIS
  // import gap, or a broken endpoint), not evidence that everyone left.
  // Removing on it would revoke every membership before the partial log is
  // ever read. Empty and teacher-only rosters are roster truth, and a roster
  // with at least one identifiable row still converges removals normally.
  const studentRows = remote.filter(
    (item) => item.type === undefined || item.type === "StudentEnrollment",
  );
  if (studentRows.length > 0 && studentRows.every((item) => item.sisUserId === undefined)) {
    removalsAuthoritative = false;
    errors.push(
      `all ${studentRows.length} remote student rows lack sis user ids; removals deferred to the next sweep`,
    );
  } else {
    for (const row of activeLocal) {
      if (matched.has(row.studentSisUserId)) continue;
      try {
        await removeStudent(deps, grant, row.studentSisUserId, localBySisUserId);
      } catch (error) {
        const message = describeError(error);
        errors.push(message);
        await deps.dlq.enqueue({
          courseId: grant.courseId,
          operation: REMOVE_MEMBER_OPERATION,
          payload: { courseId: grant.courseId, sisUserId: row.studentSisUserId },
          error: message,
        });
      }
    }
  }

  return {
    status: errors.length > 0 ? "partial" : "success",
    error: errors.length > 0 ? errors.join("; ") : null,
    removalsAuthoritative,
  };
}
