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
    courseName: existing?.courseName ?? `Canvas Course ${input.courseId}`,
    courseCode: existing?.courseCode ?? `course-${input.courseId}`,
    syncPausedAt: existing?.syncPausedAt ?? null,
    syncPauseAppliedAt: existing?.syncPauseAppliedAt ?? null,
    syncPausedBy: existing?.syncPausedBy ?? null,
    syncPauseReason: existing?.syncPauseReason ?? null,
    syncRequestedAt: existing?.syncRequestedAt ?? null,
    syncPauseAttempts: 0,
    syncPauseNextRetryAt: null,
    syncPauseLastError: null,
    syncPauseExhaustedAt: null,
    syncRequestAttempts: 0,
    syncRequestNextRetryAt: null,
    syncRequestLastError: null,
    syncRequestExhaustedAt: null,
    credentialPushAttempts: 0,
    credentialPushNextRetryAt: null,
    credentialPushLastError: null,
    credentialPushExhaustedAt: null,
    deleteAttempts: 0,
    deleteNextRetryAt: null,
    deleteLastError: null,
    deleteExhaustedAt: null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });

  await deps.courseTeachers.upsert({
    courseId: input.courseId,
    teacherEmail: input.teacherEmail,
    status: "pending",
    authorizedAt: now,
    revokedAt: null,
    revokeAttempts: 0,
    revokeNextRetryAt: null,
    revokeLastError: null,
    revokeExhaustedAt: null,
    updatedAt: now,
  });
}
