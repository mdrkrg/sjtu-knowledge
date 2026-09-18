import { describeError, type Grant } from "@sjtu-knowledge/provisioning-core";
import type { DaemonDeps } from "./deps.ts";
import {
  DELETE_WORKSPACE_OPERATION,
  PipelineStep,
  REMOVE_TEACHER_MEMBER_OPERATION,
} from "./pipeline/steps.ts";
import { syntheticEmail } from "./roster/sweep.ts";

const LIMIT = 100;

/** Converge Portal course-management commands into WeKnora side effects. */
export async function runCourseManagement(deps: DaemonDeps): Promise<void> {
  await convergePauses(deps);
  await convergeRevocations(deps);
  await convergeDeletions(deps);
  await convergeSyncRequests(deps);
}

async function convergePauses(deps: DaemonDeps): Promise<void> {
  for (const grant of await deps.grants.claimActiveForManagement(LIMIT, new Date())) {
    if (!grant.syncPausedAt || grant.syncPauseAppliedAt || !grant.tenantId || !grant.dsId) continue;
    try {
      await deps.weknora.pauseDataSource(grant.tenantId, grant.dsId);
      await deps.grants.update({
        ...grant,
        syncPauseAppliedAt: new Date(),
        lastSyncError: null,
        updatedAt: new Date(),
      });
    } catch (error) {
      // Pause is a level-triggered convergence: the grant keeps syncPausedAt
      // set and syncPauseAppliedAt null, so the next poll retries. Record the
      // reason on the grant instead of enqueuing a dlq entry that has no
      // replay handler and would park immediately as "unreplayable".
      await deps.grants.update({
        ...grant,
        lastSyncError: describeError(error),
        updatedAt: new Date(),
      });
    }
  }
}

async function convergeRevocations(deps: DaemonDeps): Promise<void> {
  for (const teacher of await deps.courseTeachers.listRevoking(LIMIT, new Date())) {
    const grant = await deps.grants.getByCourseId(teacher.courseId);
    if (!grant?.tenantId) continue;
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
      await deps.dlq.enqueue({
        courseId: teacher.courseId,
        // Diagnosed on the dlq but deliberately not replayable: the
        // convergence loop above owns the retry (see STATE_DRIVEN_OPERATIONS).
        operation: REMOVE_TEACHER_MEMBER_OPERATION,
        payload: { courseId: teacher.courseId, teacherEmail: teacher.teacherEmail },
        error: describeError(error),
      });
    }
  }
}

async function convergeDeletions(deps: DaemonDeps): Promise<void> {
  for (const grant of await deps.grants.claimDeleting(LIMIT, new Date())) {
    try {
      await deleteWorkspace(deps, grant);
    } catch (error) {
      await failDeletion(deps, grant, error);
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
  await deps.grants.update({
    ...grant,
    // Deletion convergence lands in its own terminal state so it never
    // merges with the recoverable course-completion archive.
    status: "purged",
    lastSyncError: null,
    updatedAt: new Date(),
  });
}

async function failDeletion(deps: DaemonDeps, grant: Grant, error: unknown): Promise<void> {
  const message = describeError(error);
  await deps.grants.update({
    ...grant,
    status: "delete_error",
    lastSyncError: message,
    updatedAt: new Date(),
  });
  await deps.dlq.enqueue({
    courseId: grant.courseId,
    operation: DELETE_WORKSPACE_OPERATION,
    payload: { courseId: grant.courseId },
    error: message,
  });
}

async function convergeSyncRequests(deps: DaemonDeps): Promise<void> {
  const grants = await deps.grants.claimActiveForSweep(LIMIT);
  for (const grant of grants) {
    if (!grant.syncRequestedAt || !grant.tenantId || !grant.dsId) continue;
    try {
      const token = await deps.tokens.get(grant.activeSyncTeacherEmail);
      if (!token) throw new Error(`no token for ${grant.activeSyncTeacherEmail}`);
      await deps.weknora.putCredentials(grant.tenantId, grant.dsId, {
        access_token: await deps.vault.decrypt(token.encryptedAccessToken),
        refresh_token: await deps.vault.decrypt(token.encryptedRefreshToken),
      });
      await deps.weknora.resumeDataSource(grant.tenantId, grant.dsId);
      await deps.weknora.triggerSync(grant.tenantId, grant.dsId);
      await deps.grants.update({ ...grant, syncRequestedAt: null, updatedAt: new Date() });
    } catch (error) {
      await deps.dlq.enqueue({
        courseId: grant.courseId,
        operation: PipelineStep.triggerSync,
        payload: { courseId: grant.courseId },
        error: describeError(error),
      });
    }
  }
}
