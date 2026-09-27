import {
  describeError,
  type Grant,
  type ManagementFailure,
} from "@sjtu-knowledge/provisioning-core";
import type { DaemonDeps } from "./deps.ts";
import { syntheticEmail } from "./roster/sweep.ts";

const LIMIT = 100;

/**
 * Retry budget for the course-management converge loops. Attempts are counted
 * on the entity, back off exponentially, and stop at the cap with an
 * exhaustion marker instead of retrying forever.
 */
export interface ManagementRetryPolicy {
  maxAttempts: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
}

/** The retry state to record after one failed attempt (attempts starts at 1). */
export function nextFailure(
  attempts: number,
  error: string,
  policy: ManagementRetryPolicy,
  now: Date,
): ManagementFailure {
  if (attempts >= policy.maxAttempts) {
    return { attempts, error, nextRetryAt: null, exhaustedAt: now };
  }
  // The first retry waits the base delay; later ones double up to the cap.
  const delay = Math.min(policy.baseBackoffMs * 2 ** (attempts - 1), policy.maxBackoffMs);
  return { attempts, error, nextRetryAt: new Date(now.getTime() + delay), exhaustedAt: null };
}

/** Converge Portal course-management commands into WeKnora side effects. */
export async function runCourseManagement(
  deps: DaemonDeps,
  policy: ManagementRetryPolicy,
): Promise<void> {
  const now = new Date();
  await convergePauses(deps, policy, now);
  await convergeRevocations(deps, policy, now);
  await convergeDeletions(deps, policy, now);
  await convergeSyncRequests(deps, policy, now);
  await convergeCredentialPushes(deps, policy, now);
}

async function convergePauses(
  deps: DaemonDeps,
  policy: ManagementRetryPolicy,
  now: Date,
): Promise<void> {
  for (const grant of await deps.grants.claimActiveForManagement(LIMIT, now)) {
    if (!grant.syncPausedAt || grant.syncPauseAppliedAt || !grant.tenantId || !grant.dsId) continue;
    try {
      await deps.weknora.pauseDataSource(grant.tenantId, grant.dsId);
      await deps.grants.markPauseApplied(grant.courseId);
    } catch (error) {
      // Pause is a level-triggered convergence: the grant keeps syncPausedAt
      // set and syncPauseAppliedAt null, so the next due poll retries. The
      // failure is recorded on the grant, not in the dlq.
      await deps.grants.recordOperationFailure(
        grant.courseId,
        "pause",
        nextFailure(grant.syncPauseAttempts + 1, describeError(error), policy, now),
      );
    }
  }
}

async function convergeRevocations(
  deps: DaemonDeps,
  policy: ManagementRetryPolicy,
  now: Date,
): Promise<void> {
  for (const teacher of await deps.courseTeachers.listRevoking(LIMIT, now)) {
    const grant = await deps.grants.getByCourseId(teacher.courseId);
    if (!grant?.tenantId || grant.status === "purged") {
      // Nothing external holds this membership (never provisioned, or the
      // workspace was deleted), so the revocation is already complete.
      await deps.courseTeachers.updateStatus(teacher.courseId, teacher.teacherEmail, "revoked");
      continue;
    }
    try {
      const members = await deps.weknora.listMembers(grant.tenantId);
      // Teacher memberships are addressed by the deterministic account
      // email when the teacher's sis id is known (the active sync teacher
      // via the grant); the real email matches accounts created before the
      // identity rekey.
      const teacherSisUserId =
        teacher.teacherEmail === grant.activeSyncTeacherEmail
          ? grant.activeSyncTeacherSisUserId
          : null;
      const memberEmails = new Set<string>([teacher.teacherEmail]);
      if (teacherSisUserId !== null) memberEmails.add(syntheticEmail(teacherSisUserId));
      const member = members.find((candidate) => memberEmails.has(candidate.email));
      const enrollment = (await deps.enrollments.listByCourse(teacher.courseId)).find(
        (candidate) =>
          candidate.status === "active" &&
          (candidate.studentEmail === teacher.teacherEmail ||
            (teacherSisUserId !== null && candidate.studentSisUserId === teacherSisUserId)),
      );
      if (member && enrollment) {
        await deps.weknora.addMember(grant.tenantId, {
          email: member.email,
          role: "viewer",
        });
      } else if (member) {
        await deps.weknora.removeMember(grant.tenantId, member.userId);
      }
      await deps.courseTeachers.updateStatus(teacher.courseId, teacher.teacherEmail, "revoked");
    } catch (error) {
      await deps.courseTeachers.recordRevokeFailure(
        teacher.courseId,
        teacher.teacherEmail,
        nextFailure(teacher.revokeAttempts + 1, describeError(error), policy, now),
      );
    }
  }
}

async function convergeDeletions(
  deps: DaemonDeps,
  policy: ManagementRetryPolicy,
  now: Date,
): Promise<void> {
  for (const grant of await deps.grants.claimDeleting(LIMIT, now)) {
    try {
      await deleteWorkspace(deps, grant);
    } catch (error) {
      await deps.grants.recordOperationFailure(
        grant.courseId,
        "delete",
        nextFailure(grant.deleteAttempts + 1, describeError(error), policy, now),
      );
    }
  }
}

export async function deleteWorkspace(deps: DaemonDeps, grant: Grant): Promise<void> {
  // The knowledge base must go first: WeKnora stops its datasource schedules
  // and in-flight syncs when the KB is deleted, while tenant deletion alone
  // cascades to nothing and would orphan a still-scheduled datasource.
  if (grant.kbId && grant.tenantId) {
    await deps.weknora.deleteKnowledgeBase(grant.tenantId, grant.kbId);
  }
  if (grant.tenantId) await deps.weknora.deleteTenant(grant.tenantId);
  // Mark the roster left before the terminal purge: the tenant is gone, so a
  // later rebuild must re-add the students rather than match stale active rows
  // and skip them. A failure here leaves the grant in deleting/delete_error so
  // the next run retries the idempotent deletion instead of purging stale rows.
  await deps.enrollments.markLeftForCourse(grant.courseId);
  // Deletion convergence lands in its own terminal state so it never
  // merges with the recoverable course-completion archive.
  await deps.grants.markPurged(grant.courseId);
  // The workspace is gone, so any teacher revocation still converging has
  // nothing left to remove.
  await deps.courseTeachers.resolveRevocationsForCourse(grant.courseId);
}

async function convergeSyncRequests(
  deps: DaemonDeps,
  policy: ManagementRetryPolicy,
  now: Date,
): Promise<void> {
  for (const grant of await deps.grants.claimDueSyncRequests(LIMIT, now)) {
    if (!grant.syncRequestedAt || !grant.tenantId || !grant.dsId) continue;
    try {
      const token = await deps.tokens.get(grant.activeSyncTeacherEmail);
      if (!token) throw new Error(`no token for ${grant.activeSyncTeacherEmail}`);
      await deps.weknora.putCredentials(grant.tenantId, grant.dsId, {
        access_token: await deps.vault.decrypt(token.encryptedAccessToken),
        refresh_token: await deps.vault.decrypt(token.encryptedRefreshToken),
      });
      // The push accepted the same fresh credentials the credential-push
      // convergence retries, so its budget is spent: leaving an exhaustion
      // marker behind would report a failed push that actually succeeded.
      await deps.grants.clearCredentialPushRetry(grant.courseId);
      await deps.weknora.resumeDataSource(grant.tenantId, grant.dsId);
      await deps.weknora.triggerSync(grant.tenantId, grant.dsId);
      await deps.grants.clearSyncRequest(grant.courseId);
    } catch (error) {
      await deps.grants.recordOperationFailure(
        grant.courseId,
        "sync_request",
        nextFailure(grant.syncRequestAttempts + 1, describeError(error), policy, now),
      );
    }
  }
}

async function convergeCredentialPushes(
  deps: DaemonDeps,
  policy: ManagementRetryPolicy,
  now: Date,
): Promise<void> {
  for (const grant of await deps.grants.claimDueCredentialPushes(LIMIT, now)) {
    if (!grant.tenantId || !grant.dsId) continue;
    try {
      const token = await deps.tokens.get(grant.activeSyncTeacherEmail);
      if (!token) throw new Error(`no token for ${grant.activeSyncTeacherEmail}`);
      await deps.weknora.putCredentials(grant.tenantId, grant.dsId, {
        access_token: await deps.vault.decrypt(token.encryptedAccessToken),
        refresh_token: await deps.vault.decrypt(token.encryptedRefreshToken),
      });
      await deps.grants.clearCredentialPushRetry(grant.courseId);
    } catch (error) {
      await deps.grants.recordOperationFailure(
        grant.courseId,
        "credential_push",
        nextFailure(
          grant.credentialPushAttempts + 1,
          `credential push failed: ${describeError(error)}`,
          policy,
          now,
        ),
      );
    }
  }
}
