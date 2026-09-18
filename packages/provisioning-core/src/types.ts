export type GrantStatus =
  | "pending"
  | "active"
  | "error"
  | "reauthorize"
  | "archived"
  | "deleting"
  | "delete_error"
  | "purged";

/** One course's authorization, synchronization control, and resource mapping. */
export interface Grant {
  courseId: number;
  activeSyncTeacherEmail: string;
  activeSyncTeacherSisUserId: string | null;
  status: GrantStatus;
  tenantId: string | null;
  kbId: string | null;
  dsId: string | null;
  /** Canvas LTI context id, captured from the Courses API by the daemon. */
  ltiContextId: string | null;
  lastSyncError: string | null;
  termId: string | null;
  termName: string | null;
  courseName: string;
  courseCode: string;
  syncPausedAt: Date | null;
  syncPauseAppliedAt: Date | null;
  syncPausedBy: string | null;
  syncPauseReason: string | null;
  syncRequestedAt: Date | null;
  syncPauseAttempts: number;
  syncPauseNextRetryAt: Date | null;
  syncPauseLastError: string | null;
  syncPauseExhaustedAt: Date | null;
  syncRequestAttempts: number;
  syncRequestNextRetryAt: Date | null;
  syncRequestLastError: string | null;
  syncRequestExhaustedAt: Date | null;
  credentialPushAttempts: number;
  credentialPushNextRetryAt: Date | null;
  credentialPushLastError: string | null;
  credentialPushExhaustedAt: Date | null;
  deleteAttempts: number;
  deleteNextRetryAt: Date | null;
  deleteLastError: string | null;
  deleteExhaustedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CourseTeacherStatus = "pending" | "active" | "revoking" | "revoked" | "revoke_failed";

/** One teacher's explicit, revocable authorization for one course. */
export interface CourseTeacher {
  courseId: number;
  teacherEmail: string;
  status: CourseTeacherStatus;
  authorizedAt: Date;
  revokedAt: Date | null;
  revokeAttempts: number;
  revokeNextRetryAt: Date | null;
  revokeLastError: string | null;
  revokeExhaustedAt: Date | null;
  updatedAt: Date;
}

/** Grant-owned side effects whose retry budgets are tracked per operation. */
export type ManagementOperation = "pause" | "sync_request" | "credential_push" | "delete";

/**
 * Fresh retry budgets for grant-owned operations. A new desired state must
 * reset the operation it drives, or a spent budget would make the operation
 * terminal immediately.
 */
export function clearedPauseRetry() {
  return {
    syncPauseAttempts: 0,
    syncPauseNextRetryAt: null,
    syncPauseLastError: null,
    syncPauseExhaustedAt: null,
  };
}

export function clearedSyncRequestRetry() {
  return {
    syncRequestAttempts: 0,
    syncRequestNextRetryAt: null,
    syncRequestLastError: null,
    syncRequestExhaustedAt: null,
  };
}

export function clearedCredentialPushRetry() {
  return {
    credentialPushAttempts: 0,
    credentialPushNextRetryAt: null,
    credentialPushLastError: null,
    credentialPushExhaustedAt: null,
  };
}

export function clearedDeleteRetry() {
  return {
    deleteAttempts: 0,
    deleteNextRetryAt: null,
    deleteLastError: null,
    deleteExhaustedAt: null,
  };
}

/** A fresh retry budget for a teacher revocation. */
export function clearedRevokeRetry() {
  return {
    revokeAttempts: 0,
    revokeNextRetryAt: null,
    revokeLastError: null,
    revokeExhaustedAt: null,
  };
}

/** Encrypted Canvas credentials for one teacher. */
export interface TeacherToken {
  teacherEmail: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  expiresAt: Date | null;
  lastRefreshedAt: Date | null;
}

export type EnrollmentStatus = "active" | "left";

/** Snapshot row of one student in one course. */
export interface Enrollment {
  courseId: number;
  /**
   * Canvas SIS id: the identity key of the row and the sole input to the
   * WeKnora account email (`<sis>@users.lti.invalid`) and username.
   */
  studentSisUserId: string;
  /** Display-only email from Canvas; never sent to WeKnora. */
  studentEmail: string | null;
  weknoraUserId: string | null;
  status: EnrollmentStatus;
  updatedAt: Date;
}

export type RosterSyncStatus = "success" | "partial" | "failed";

/** One roster refresh / health check outcome for a course. */
export interface RosterSyncLogEntry {
  id: number;
  courseId: number;
  status: RosterSyncStatus;
  error: string | null;
  runAt: Date;
}

export type ContentSyncStatus = "running" | "success" | "partial" | "failed";

/** Latest daemon-observed WeKnora Data Source synchronization state. */
export interface ContentSyncLogEntry {
  id: number;
  courseId: number;
  status: ContentSyncStatus;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  observedAt: Date;
}

/** One pending retry of a failed WeKnora side effect. */
export interface DlqEntry {
  id: number;
  courseId: number;
  operation: string;
  payload: unknown;
  error: string | null;
  retries: number;
  nextRetryAt: Date;
  createdAt: Date;
}

/**
 * Prefixes the daemon writes into dlq.error when it parks an entry
 * (documented in recovery-playbook.md, whose operators query these exact
 * strings). The portal classifies entries by the same markers, so both
 * sides must agree on them.
 */
export const DLQ_PARK_REASONS = {
  retryCapReached: "retry cap reached",
  unreplayable: "unreplayable",
} as const;

/** The park reason recorded on an entry, or null while it is still retrying. */
export type DlqParkReason = keyof typeof DLQ_PARK_REASONS | null;

export function dlqParkReason(error: string | null): DlqParkReason {
  if (error === null) return null;
  return (
    (Object.keys(DLQ_PARK_REASONS) as Exclude<DlqParkReason, null>[]).find((reason) =>
      error.startsWith(DLQ_PARK_REASONS[reason]),
    ) ?? null
  );
}
