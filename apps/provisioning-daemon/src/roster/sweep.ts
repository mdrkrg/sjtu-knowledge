import type { Enrollment, Grant } from "@sjtu-knowledge/provisioning-core";
import { CanvasApiError, type CanvasEnrollment } from "../canvas.ts";
import type { DaemonDeps } from "../deps.ts";
import { messageOf } from "../errors.ts";
import { backfillLtiContextId } from "../lti.ts";
import { PipelineStep } from "../pipeline/steps.ts";
import { refreshTeacherToken } from "../tokens/refresh.ts";
import { pushPendingLtiBindings } from "./bindings.ts";

function isUnauthorized(error: unknown): error is CanvasApiError {
  return error instanceof CanvasApiError && error.status === 401;
}

/**
 * Load the primary teacher's stored token into the canvas client so reads
 * start authenticated. Without it every run would 401 once and force an
 * OAuth refresh before the first read, racing the datasource syncs that
 * share the same refresh token.
 */
async function loadTeacherToken(deps: DaemonDeps, teacherEmail: string): Promise<boolean> {
  const stored = await deps.tokens.get(teacherEmail);
  if (stored === null) return false;
  deps.canvas.setAccessToken(await deps.vault.decrypt(stored.encryptedAccessToken));
  return true;
}

/**
 * Sweep every active course: run health checks, refresh the roster, and
 * converge membership, then push any pending LTI bindings. One failing
 * course does not stop the others.
 */
export async function runRosterSweep(
  deps: DaemonDeps,
  options: { ltiRegistrationId?: number } = {},
): Promise<void> {
  const grants = await deps.grants.claimActiveForSweep(100);
  for (const grant of grants) {
    try {
      await sweepCourse(deps, grant);
    } catch (error) {
      await deps.rosterLog.append(grant.courseId, "failed", messageOf(error));
    }
  }
  await pushPendingLtiBindings(deps, options.ltiRegistrationId ?? null);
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

  if (!(await loadTeacherToken(deps, current.activeSyncTeacherEmail))) {
    await reauthorizeWithLog(deps, current, "no token stored for primary teacher");
    return;
  }

  if (!(await checkCourse(deps, current))) return;
  await projectContentSync(deps, current);
  if (!(await checkPrimaryTeacher(deps, current))) return;

  const teacherErrors = await convergeCourseTeachers(deps, current);

  const pull = await pullRoster(deps, current);
  if (pull.kind === "reauthorized") {
    // Reauthorization supersedes this run, but teacher member failures from
    // the convergence above would otherwise be dropped; surface them.
    if (teacherErrors.length > 0) {
      await deps.rosterLog.append(current.courseId, "failed", teacherErrors.join("; "));
    }
    return;
  }

  // A sync failure logged before the refresh just re-pushed credentials is
  // stale; only act on it when no refresh happened in this run.
  if (!pull.refreshed && (await hasCredentialFailure(deps, current))) {
    await reauthorizeWithLog(deps, current, "credentials rejected by datasource sync");
    return;
  }

  const outcome = await convergeRoster(deps, current, pull.items);
  const teachersFailed = teacherErrors.length > 0;
  const error = teachersFailed
    ? [...teacherErrors, outcome.error].filter((part) => part !== null).join("; ")
    : outcome.error;
  await deps.rosterLog.append(
    current.courseId,
    teachersFailed || outcome.status === "partial" ? "partial" : "success",
    error,
  );
}

/** Terminal course states that archive the grant; everything else stays live. */
const ARCHIVED_COURSE_STATES = new Set(["completed", "deleted"]);

async function checkCourse(deps: DaemonDeps, grant: Grant): Promise<boolean> {
  const outcome = await retryHealthCall(deps, grant, async () => {
    try {
      return await deps.canvas.getCourse(grant.courseId);
    } catch (error) {
      if (error instanceof CanvasApiError && error.status === 404) {
        await archiveCourse(deps, grant, "course not found");
        return null;
      }
      throw error;
    }
  });
  if (outcome.kind === "reauthorized") return false;
  const course = outcome.value;
  if (course === null) return false;
  // Keep the local grant in sync so a following archiveCourse write cannot
  // clobber the just-captured context id with a stale copy.
  grant = (await backfillLtiContextId(deps, grant, course)) ?? grant;
  // Unpublished is a transient pre-live state: provisioning, syncs, and the
  // roster stay active so nothing is needed when the course is published.
  if (ARCHIVED_COURSE_STATES.has(course.workflowState)) {
    await archiveCourse(deps, grant, `course not available: ${course.workflowState}`);
    return false;
  }
  return true;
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

async function checkPrimaryTeacher(deps: DaemonDeps, grant: Grant): Promise<boolean> {
  const outcome = await retryHealthCall(deps, grant, () =>
    deps.canvas.listTeachers(grant.courseId),
  );
  if (outcome.kind === "reauthorized") return false;
  const teachers = outcome.value;
  if (teachers.some((teacher) => teacher.email === grant.activeSyncTeacherEmail)) return true;
  await reauthorizeWithLog(deps, grant, "primary teacher no longer enrolled");
  return false;
}

type PullOutcome =
  | { kind: "items"; items: CanvasEnrollment[]; refreshed: boolean }
  | { kind: "reauthorized" };

/**
 * Run a Canvas call with the teacher's token. A 401 refreshes the token and
 * retries once; a failed refresh or a second 401 reauthorizes the course.
 */
async function retryHealthCall<T>(
  deps: DaemonDeps,
  grant: Grant,
  action: () => Promise<T>,
): Promise<{ kind: "value"; value: T; refreshed: boolean } | { kind: "reauthorized" }> {
  try {
    return { kind: "value", value: await action(), refreshed: false };
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
  }
  const refreshed = await refreshTeacherToken(deps, grant.activeSyncTeacherEmail);
  if (!refreshed) {
    await reauthorizeWithLog(deps, grant, "token refresh failed");
    return { kind: "reauthorized" };
  }
  try {
    return { kind: "value", value: await action(), refreshed: true };
  } catch (error) {
    if (isUnauthorized(error)) {
      await reauthorizeWithLog(deps, grant, "token still rejected after refresh");
      return { kind: "reauthorized" };
    }
    throw error;
  }
}

async function pullRoster(deps: DaemonDeps, grant: Grant): Promise<PullOutcome> {
  const outcome = await retryHealthCall(deps, grant, () => fetchAllPages(deps, grant.courseId));
  if (outcome.kind === "reauthorized") return { kind: "reauthorized" };
  return { kind: "items", items: outcome.value, refreshed: outcome.refreshed };
}

/** Cap roster pages so a broken pagination Link header cannot loop forever. */
const MAX_ROSTER_PAGES = 50;

async function fetchAllPages(deps: DaemonDeps, courseId: number): Promise<CanvasEnrollment[]> {
  const items: CanvasEnrollment[] = [];
  let page: string | null = null;
  for (let pages = 0; ; pages++) {
    if (pages >= MAX_ROSTER_PAGES) {
      throw new Error(`roster pagination exceeded ${MAX_ROSTER_PAGES} pages`);
    }
    const result = await deps.canvas.listEnrollments(courseId, page);
    items.push(...result.items);
    page = result.nextPage;
    if (page === null) break;
  }
  return items;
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
  email: string,
  sisUserId: string | null = null,
): Promise<{ userId: string }> {
  const tenantId = grant.tenantId;
  if (tenantId === null) throw new Error("grant has no tenant mapping");
  const existing = (await deps.enrollments.listByCourse(grant.courseId)).find(
    (row) => row.studentEmail === email,
  );
  const username = usernameFromEmail(email);
  await deps.weknora.ensureUser(email, username);
  const member = await deps.weknora.addMember(tenantId, { email, role: "viewer" });
  await deps.enrollments.upsert({
    courseId: grant.courseId,
    studentEmail: email,
    studentSisUserId: sisUserId ?? existing?.studentSisUserId ?? null,
    weknoraUserId: member.userId,
    ltiBindingPushedAt: existing?.ltiBindingPushedAt ?? null,
    status: "active",
    updatedAt: new Date(),
  });
  return member;
}

/** Pre-create the teacher and add them to the course tenant as an admin. */
export async function ensureTeacherMember(
  deps: DaemonDeps,
  tenantId: string,
  teacherEmail: string,
): Promise<void> {
  await deps.weknora.ensureUser(teacherEmail, usernameFromEmail(teacherEmail));
  await deps.weknora.addMember(tenantId, { email: teacherEmail, role: "admin" });
}

function usernameFromEmail(email: string): string {
  return email.split("@")[0];
}

/**
 * Grant every pending teacher of an active course their admin membership.
 * Failures are enqueued for replay through the provisioning pipeline while
 * the teacher row stays pending; a non-empty result is a partial failure.
 */
async function convergeCourseTeachers(deps: DaemonDeps, grant: Grant): Promise<string[]> {
  const pending = await deps.courseTeachers.listPendingByCourse(grant.courseId);
  if (pending.length === 0) return [];
  const tenantId = grant.tenantId;
  if (tenantId === null) throw new Error("grant has no tenant mapping");
  const errors: string[] = [];
  for (const teacher of pending) {
    try {
      await ensureTeacherMember(deps, tenantId, teacher.teacherEmail);
    } catch (error) {
      const message = messageOf(error);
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

/** Remove the student's tenant membership and mark them left. */
export async function removeStudent(deps: DaemonDeps, grant: Grant, email: string): Promise<void> {
  const tenantId = grant.tenantId;
  if (tenantId === null) throw new Error("grant has no tenant mapping");
  const row = (await deps.enrollments.listByCourse(grant.courseId)).find(
    (candidate) => candidate.studentEmail === email,
  );
  let userId = row?.weknoraUserId ?? null;
  if (userId === null) {
    const members = await deps.weknora.listMembers(tenantId);
    userId = members.find((member) => member.email === email)?.userId ?? null;
  }
  if (userId !== null) {
    await deps.weknora.removeMember(tenantId, userId);
  }
  await deps.enrollments.upsert({
    courseId: grant.courseId,
    studentEmail: email,
    studentSisUserId: row?.studentSisUserId ?? null,
    weknoraUserId: row?.weknoraUserId ?? null,
    ltiBindingPushedAt: row?.ltiBindingPushedAt ?? null,
    status: "left",
    updatedAt: new Date(),
  });
}

function findLocalMatch(remoteItem: CanvasEnrollment, local: Enrollment[]): Enrollment | undefined {
  if (remoteItem.email !== undefined) {
    return local.find((row) => row.studentEmail === remoteItem.email);
  }
  if (remoteItem.sisUserId !== undefined) {
    return local.find((row) => row.studentSisUserId === remoteItem.sisUserId);
  }
  return undefined;
}

async function convergeRoster(
  deps: DaemonDeps,
  grant: Grant,
  remote: CanvasEnrollment[],
): Promise<{ status: "success" | "partial"; error: string | null }> {
  const activeLocal = (await deps.enrollments.listByCourse(grant.courseId)).filter(
    (row) => row.status === "active",
  );
  const errors: string[] = [];

  const matched = new Set<Enrollment>();
  for (const remoteItem of remote) {
    const match = findLocalMatch(remoteItem, activeLocal);
    if (match) matched.add(match);
  }

  for (const remoteItem of remote) {
    // The roster endpoint returns every enrollment type; only students get
    // tenant membership.
    if (remoteItem.type !== undefined && remoteItem.type !== "StudentEnrollment") continue;
    if (findLocalMatch(remoteItem, activeLocal)) continue;
    const email = remoteItem.email;
    if (email === undefined) {
      errors.push(
        remoteItem.sisUserId === undefined
          ? "enrollment missing identity (no email or sis user id)"
          : `enrollment with sis user id ${remoteItem.sisUserId} has no email`,
      );
      continue;
    }
    try {
      await ensureStudentActive(deps, grant, email, remoteItem.sisUserId ?? null);
    } catch (error) {
      const message = messageOf(error);
      errors.push(message);
      await deps.dlq.enqueue({
        courseId: grant.courseId,
        operation: "add_member",
        payload: { courseId: grant.courseId, email },
        error: message,
      });
    }
  }

  for (const row of activeLocal) {
    if (matched.has(row)) continue;
    try {
      await removeStudent(deps, grant, row.studentEmail);
    } catch (error) {
      const message = messageOf(error);
      errors.push(message);
      await deps.dlq.enqueue({
        courseId: grant.courseId,
        operation: "remove_member",
        payload: { courseId: grant.courseId, email: row.studentEmail },
        error: message,
      });
    }
  }

  return {
    status: errors.length > 0 ? "partial" : "success",
    error: errors.length > 0 ? errors.join("; ") : null,
  };
}
