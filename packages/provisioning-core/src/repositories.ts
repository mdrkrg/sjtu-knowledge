import type {
  ContentSyncLogEntry,
  ContentSyncStatus,
  CourseTeacher,
  DlqEntry,
  Enrollment,
  Grant,
  ManagementOperation,
  RosterSyncStatus,
  TeacherToken,
} from "./types.js";

/** The retry state recorded on an entity after a management operation fails. */
export interface ManagementFailure {
  /** Total attempts made so far, including this failure. */
  attempts: number;
  error: string;
  /** When the operation is eligible again; null only when it is exhausted. */
  nextRetryAt: Date | null;
  /** Set when the retry budget is spent; the operation stays terminal until reset. */
  exhaustedAt: Date | null;
}

/**
 * The targeted entity fields one failed management attempt writes. Both
 * backends share this mapping so a new operation cannot drift between them;
 * only the failing operation's retry group is written, and the latest error
 * is mirrored to {@link Grant.lastSyncError} for the admin view. The
 * `satisfies` checks tie the field names and the status literals to the
 * entity types, which `Object.assign` and a drizzle spread would not.
 */
export function managementFailureFields(
  operation: ManagementOperation,
  failure: ManagementFailure,
) {
  switch (operation) {
    case "pause":
      return {
        syncPauseAttempts: failure.attempts,
        syncPauseNextRetryAt: failure.nextRetryAt,
        syncPauseLastError: failure.error,
        syncPauseExhaustedAt: failure.exhaustedAt,
        lastSyncError: failure.error,
      } satisfies Partial<Grant>;
    case "sync_request":
      return {
        syncRequestAttempts: failure.attempts,
        syncRequestNextRetryAt: failure.nextRetryAt,
        syncRequestLastError: failure.error,
        syncRequestExhaustedAt: failure.exhaustedAt,
        lastSyncError: failure.error,
      } satisfies Partial<Grant>;
    case "credential_push":
      return {
        credentialPushAttempts: failure.attempts,
        credentialPushNextRetryAt: failure.nextRetryAt,
        credentialPushLastError: failure.error,
        credentialPushExhaustedAt: failure.exhaustedAt,
        lastSyncError: failure.error,
      } satisfies Partial<Grant>;
    case "delete":
      return {
        status: "delete_error" as const,
        deleteAttempts: failure.attempts,
        deleteNextRetryAt: failure.nextRetryAt,
        deleteLastError: failure.error,
        deleteExhaustedAt: failure.exhaustedAt,
        lastSyncError: failure.error,
      } satisfies Partial<Grant>;
  }
}

/** The teacher row fields one failed revocation attempt writes. */
export function revokeFailureFields(failure: ManagementFailure) {
  return {
    status: failure.exhaustedAt === null ? ("revoking" as const) : ("revoke_failed" as const),
    revokeAttempts: failure.attempts,
    revokeNextRetryAt: failure.nextRetryAt,
    revokeLastError: failure.error,
    revokeExhaustedAt: failure.exhaustedAt,
  } satisfies Partial<CourseTeacher>;
}

/**
 * Claim methods hand out each row at most once per run. The PostgreSQL
 * implementation takes FOR UPDATE SKIP LOCKED, which excludes simultaneous
 * claims from concurrent daemon instances; the idempotent pipeline steps
 * (mapping fields already present are reused) converge any claim that lands
 * outside the lock window.
 */
export interface GrantsRepository {
  claimPending(limit: number): Promise<Grant[]>;
  /**
   * Re-claim one grant row for this run. Returns null when the row is missing
   * or already claimed by another instance; the PostgreSQL implementation
   * takes FOR UPDATE SKIP LOCKED on the single row.
   */
  claimById(courseId: number): Promise<Grant | null>;
  /**
   * Release a claim once its processing finishes, so a long-lived process
   * (the watch loop) can hand the same row out again on a later run. The
   * claim marks work in flight, not a permanent exclusion.
   */
  releaseClaim(courseId: number): Promise<void>;
  getByCourseId(courseId: number): Promise<Grant | null>;
  update(grant: Grant): Promise<void>;
  /**
   * Backfill the primary teacher's sis id when the grant still has none. The
   * write is targeted, null-only, and primary-email guarded, so a value the
   * portal captured at consent time is never overwritten from a sweep or
   * replay snapshot. Returns whether a row was updated.
   */
  backfillActiveSyncTeacherSisUserId(
    courseId: number,
    teacherEmail: string,
    sisUserId: string,
  ): Promise<boolean>;
  claimActiveForSweep(limit: number): Promise<Grant[]>;
  /** Paused grants whose pause has not been applied and whose retry is due. */
  claimActiveForManagement(limit: number, now: Date): Promise<Grant[]>;
  /** Deletions whose retry is due and whose budget is not exhausted. */
  claimDeleting(limit: number, now: Date): Promise<Grant[]>;
  /** Retained resume demands whose projection retry is due. */
  claimDueSyncRequests(limit: number, now: Date): Promise<Grant[]>;
  /** Failed credential pushes whose retry is due. */
  claimDueCredentialPushes(limit: number, now: Date): Promise<Grant[]>;
  /**
   * Record a failed converge attempt on the operation's own retry columns.
   * The write is targeted: it never overwrites another operation's state.
   */
  recordOperationFailure(
    courseId: number,
    operation: ManagementOperation,
    failure: ManagementFailure,
  ): Promise<void>;
  /** Clear the credential-push retry state after a successful push. */
  clearCredentialPushRetry(courseId: number): Promise<void>;
  /** Re-arm a failed credential push without touching its attempt count. */
  markCredentialPushPending(courseId: number, error: string): Promise<void>;
  /**
   * Land a successful pause: mark it applied and clear the pause retry state.
   * The write is targeted like {@link recordOperationFailure}, so a slow
   * attempt cannot roll back another operation's concurrent state.
   */
  markPauseApplied(courseId: number): Promise<void>;
  /** Land a successful resume sync: consume the request and clear its retry state. */
  clearSyncRequest(courseId: number): Promise<void>;
  /** Land a successful workspace deletion: purge the grant and clear the delete retry state. */
  markPurged(courseId: number): Promise<void>;
  listByActiveSyncTeacher(teacherEmail: string): Promise<Grant[]>;
}

export interface CourseTeachersRepository {
  listByCourse(courseId: number): Promise<CourseTeacher[]>;
  listPendingByCourse(courseId: number): Promise<CourseTeacher[]>;
  /** Revocations whose retry is due and whose budget is not exhausted. */
  listRevoking(limit: number, now: Date): Promise<CourseTeacher[]>;
  /** Record a failed revocation attempt on the row's own retry columns. */
  recordRevokeFailure(
    courseId: number,
    teacherEmail: string,
    failure: ManagementFailure,
  ): Promise<void>;
  /** Resolve every unfinished revocation of a deleted workspace as revoked. */
  resolveRevocationsForCourse(courseId: number): Promise<void>;
  updateStatus(
    courseId: number,
    teacherEmail: string,
    status: CourseTeacher["status"],
  ): Promise<void>;
  upsert(teacher: CourseTeacher): Promise<void>;
}

export interface TokensRepository {
  get(teacherEmail: string): Promise<TeacherToken | null>;
  save(token: TeacherToken): Promise<void>;
  /**
   * Drop tokens whose teacher has no live course involvement (no non-archived
   * or purged grant, no pending/active teacher role on a non-archived or
   * purged course) and whose last involvement predates the cutoff (credential
   * retention), returning the number of rows removed.
   */
  deleteInactiveOlderThan(cutoff: Date): Promise<number>;
}

export interface EnrollmentsRepository {
  listByCourse(courseId: number): Promise<Enrollment[]>;
  upsert(enrollment: Enrollment): Promise<void>;
  /**
   * Mark every active student of a course left. Called before a workspace is
   * purged so a later rebuild re-adds the students instead of matching stale
   * active rows and skipping them.
   */
  markLeftForCourse(courseId: number): Promise<void>;
  /**
   * Drop left rows whose last update predates the cutoff (PII retention for
   * students who left), returning the number of rows removed.
   */
  deleteLeftOlderThan(cutoff: Date): Promise<number>;
}

export interface RosterSyncLogRepository {
  append(courseId: number, status: RosterSyncStatus, error?: string | null): Promise<void>;
  /** Drop log entries older than the cutoff, returning the number removed. */
  deleteOlderThan(cutoff: Date): Promise<number>;
}

export interface ContentSyncLogRepository {
  append(
    courseId: number,
    status: ContentSyncStatus,
    error: string | null,
    startedAt: Date,
    finishedAt: Date | null,
  ): Promise<void>;
  latest(courseId: number): Promise<ContentSyncLogEntry | null>;
  deleteOlderThan(cutoff: Date): Promise<number>;
}

export interface DlqRepository {
  enqueue(entry: {
    courseId: number;
    operation: string;
    payload: unknown;
    error: string;
  }): Promise<DlqEntry>;
  claimDue(limit: number): Promise<DlqEntry[]>;
  /** The entry with the given id, or null once it was retired or purged. */
  findById(id: number): Promise<DlqEntry | null>;
  markSucceeded(id: number): Promise<void>;
  markFailed(id: number, error: string, nextRetryAt: Date): Promise<void>;
  /**
   * Mark an entry as parked: record the terminal reason and push it out of
   * the retry window. Parking is not a failed attempt, so unlike
   * {@link markFailed} the retry counter is left untouched.
   */
  markParked(id: number, error: string, nextRetryAt: Date): Promise<void>;
  /**
   * Delete a course's entries for the given operations, optionally only those
   * created before a cutoff. Retires operations superseded once the state they
   * targeted became authoritative, returning the number removed.
   */
  deleteByCourse(courseId: number, operations: readonly string[], before?: Date): Promise<number>;
  /** Drop entries older than the cutoff, returning the number removed. */
  deleteOlderThan(cutoff: Date): Promise<number>;
}
