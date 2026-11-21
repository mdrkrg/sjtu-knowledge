import {
  clearedCredentialPushRetry,
  clearedDeleteRetry,
  clearedPauseRetry,
  clearedRevokeRetry,
  clearedSyncRequestRetry,
} from "@sjtu-knowledge/provisioning-core";
import type { DaemonDeps } from "./deps.ts";

export interface GrantInput {
  courseId: number;
  teacherEmail: string;
  teacherSisUserId: string | null;
  accessToken: string;
  refreshToken: string;
}

/**
 * Dev stand-in for the portal's authorization callback: record a pending
 * grant for one course with the teacher's Canvas credentials, encrypted
 * through the vault. Idempotent for grants in terminal states so a re-run
 * can resume or reauthorize a course.
 */
export async function recordGrant(deps: DaemonDeps, input: GrantInput): Promise<void> {
  const existing = await deps.grants.getByCourseId(input.courseId);
  if (existing !== null && existing.status !== "archived" && existing.status !== "reauthorize") {
    throw new Error(`course ${input.courseId} already has a grant in status ${existing.status}`);
  }
  const now = new Date();

  await deps.tokens.save({
    teacherEmail: input.teacherEmail,
    encryptedAccessToken: await deps.vault.encrypt(input.accessToken),
    encryptedRefreshToken: await deps.vault.encrypt(input.refreshToken),
    expiresAt: null,
    lastRefreshedAt: null,
  });

  await deps.grants.update({
    courseId: input.courseId,
    activeSyncTeacherEmail: input.teacherEmail,
    activeSyncTeacherSisUserId: input.teacherSisUserId,
    status: "pending",
    // Recovery keeps the existing mappings so the pipeline reuses them.
    tenantId: existing?.tenantId ?? null,
    kbId: existing?.kbId ?? null,
    dsId: existing?.dsId ?? null,
    ltiContextId: existing?.ltiContextId ?? null,
    lastSyncError: null,
    termId: existing?.termId ?? null,
    termName: existing?.termName ?? null,
    courseName: existing?.courseName ?? `Canvas 课程 ${input.courseId}`,
    courseCode: existing?.courseCode ?? "",
    sisCourseId: existing?.sisCourseId ?? null,
    syncPausedAt: existing?.syncPausedAt ?? null,
    syncPauseAppliedAt: existing?.syncPauseAppliedAt ?? null,
    syncPausedBy: existing?.syncPausedBy ?? null,
    syncPauseReason: existing?.syncPauseReason ?? null,
    syncRequestedAt: existing?.syncRequestedAt ?? null,
    ...clearedPauseRetry(),
    ...clearedSyncRequestRetry(),
    ...clearedCredentialPushRetry(),
    ...clearedDeleteRetry(),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });

  await deps.courseTeachers.upsert({
    courseId: input.courseId,
    teacherEmail: input.teacherEmail,
    status: "pending",
    authorizedAt: now,
    revokedAt: null,
    ...clearedRevokeRetry(),
    updatedAt: now,
  });
}
