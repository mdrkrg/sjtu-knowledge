import {
  type ContentSyncLogEntry,
  type ContentSyncStatus,
  type CourseTeacher,
  clearedCredentialPushRetry,
  clearedDeleteRetry,
  clearedPauseRetry,
  clearedSyncRequestRetry,
  type DlqEntry,
  type Enrollment,
  type Grant,
  type LocalTransitionPlan,
  type LocalTransitionRequest,
  type ManagementOperation,
  type RosterSyncStatus,
  type TeacherToken,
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

/** Portal-supplied identity and course metadata for a brand-new pending grant. */
export interface PendingGrantInput {
  courseId: number;
  activeSyncTeacherEmail: string;
  activeSyncTeacherSisUserId: string | null;
  termId: string | null;
  courseName: string;
  courseCode: string;
  termName: string | null;
  /** Optional for callers that cannot read SIS data; stored as NULL when omitted. */
  sisCourseId?: string | null;
}

/** One applied local transition and the plan that ran for it. */
export interface AppliedLocalTransition {
  courseId: number;
  plan: LocalTransitionPlan;
}

/**
 * The primary teacher's sis id after a local transition. The authorizing
 * teacher takes over as primary, so their id wins when they supplied one;
 * the outgoing primary's id is kept only when the same teacher
 * re-authorized without one.
 */
export function nextActiveSyncTeacherSisUserId(
  request: LocalTransitionRequest,
  current: Pick<Grant, "activeSyncTeacherEmail" | "activeSyncTeacherSisUserId">,
): string | null {
  if (request.teacherSisUserId !== null) return request.teacherSisUserId;
  return request.teacherEmail === current.activeSyncTeacherEmail
    ? current.activeSyncTeacherSisUserId
    : null;
}

/**
 * The grant fields a purged-workspace rebuild resets. The workspace is
 * physically gone, so the resource mappings must be recreated rather than
 * resumed; every retry budget is re-armed and the pause / sync demands
 * dropped. `ltiContextId` survives as the Canvas routing key. Collected here
 * so the reset cannot drift between callers.
 */
export function rebuiltPurgedGrantFields() {
  return {
    status: "pending" as const,
    tenantId: null,
    kbId: null,
    dsId: null,
    lastSyncError: null,
    syncPausedAt: null,
    syncPauseAppliedAt: null,
    syncPausedBy: null,
    syncPauseReason: null,
    syncRequestedAt: null,
    ...clearedPauseRetry(),
    ...clearedSyncRequestRetry(),
    ...clearedCredentialPushRetry(),
    ...clearedDeleteRetry(),
  } satisfies Partial<Grant>;
}

/**
 * The grant fields one local transition writes. `nextGrantState` decides
 * what the transition means; this is the single implementation of what it does to
 * the row, so the postgres and in-memory backends cannot drift apart in the
 * field surgery (the divergence that a whole-row `update` used to hide).
 *
 * `current` is the row *before* the transition: the primary hand-off compares
 * the re-authenticating teacher against the outgoing primary.
 *
 * A deferred transition returns no fields at all: the deletion owns the row
 * until it lands `purged`, and nothing may move in the meantime.
 */
export function applyLocalTransition(
  current: Pick<Grant, "activeSyncTeacherEmail" | "activeSyncTeacherSisUserId" | "syncRequestedAt">,
  plan: LocalTransitionPlan,
  request: LocalTransitionRequest,
): Partial<Grant> {
  if (plan.kind === "defer") return {};
  if (plan.kind === "noop") {
    // A no-op still reconciles the primary's sis id: the teacher just
    // re-authenticated, so an id the earlier consent missed is now known. A
    // co-teacher's id is not backfilled onto the primary's grant.
    return request.teacherSisUserId !== null &&
      request.teacherEmail === current.activeSyncTeacherEmail &&
      current.activeSyncTeacherSisUserId === null
      ? { activeSyncTeacherSisUserId: request.teacherSisUserId }
      : {};
  }
  const takeover = {
    activeSyncTeacherEmail: request.teacherEmail,
    activeSyncTeacherSisUserId: nextActiveSyncTeacherSisUserId(request, current),
  };
  if (plan.kind === "rebuild") return { ...rebuiltPurgedGrantFields(), ...takeover };
  if (plan.kind === "requeue") return { status: "pending", lastSyncError: null, ...takeover };
  return {
    status: "active",
    lastSyncError: null,
    // The WeKnora credential copy is stale after a dead credential; a
    // complete sync demand pushes the fresh one and re-syncs, so the restored
    // course does not sit idle. An outstanding demand is kept as it is.
    syncRequestedAt: current.syncRequestedAt ?? request.requestedAt,
    ...clearedSyncRequestRetry(),
    ...takeover,
  };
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
  /**
   * Insert a brand-new grant in the pending desired state. Resource mappings,
   * retry budgets and pause / sync demands all start empty; the daemon
   * pipeline fills them in.
   */
  insertPending(grant: PendingGrantInput): Promise<void>;
  /**
   * Apply one local transition (rebuild / requeue / restore / no-op) for a
   * re-authenticating teacher here and now: the portal command path is
   * synchronous, and the decision and the field surgery both come from the
   * shared core implementations ({@link nextGrantState},
   * {@link applyLocalTransition}). Returns the plan that ran, or null when the
   * grant row is gone — callers treat that as a stale request. The row is
   * locked and waited for while it is read, so a concurrent writer delays the
   * call instead of making it look stale.
   */
  applyLocalTransition(
    courseId: number,
    input: LocalTransitionRequest,
  ): Promise<AppliedLocalTransition | null>;
  /**
   * Raise the Course Sync Pause demand on an unpaused active grant and re-arm
   * the pause budget. Returns false when the row is not pausable.
   */
  requestPause(
    courseId: number,
    input: { pausedBy: string; reason: string | null; at: Date },
  ): Promise<boolean>;
  /**
   * Drop the pause and raise one deduplicated complete-sync demand, re-arming
   * both the pause and the sync-request budgets. Returns false when the row
   * is not paused.
   */
  requestResume(courseId: number, at: Date): Promise<boolean>;
  /**
   * Raise a deduplicated complete-sync demand and re-arm the sync-request
   * budget. Returns false when the row is not an unpaused active grant.
   */
  requestSync(courseId: number, at: Date): Promise<boolean>;
  /**
   * Apply a revocation's grant-side decision: hand primary to a replacement
   * and demand a follow-up sync, or — with no replacement left — demand
   * workspace deletion. Re-arms the delete budget either way, so a fresh
   * demand is claimable again. Returns false when the row cannot take the
   * demand.
   */
  applyRevocationDemand(
    courseId: number,
    input: { replacementEmail: string | null; at: Date },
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
  /**
   * Land a successful workspace deletion: clear the resource mappings (the
   * workspace is gone and must not be resumed), mark the grant purged, and
   * clear the delete retry state. The grant row survives as the rebuild
   * anchor; `ltiContextId` is kept as the Canvas routing key.
   */
  markPurged(courseId: number): Promise<void>;
  listByActiveSyncTeacher(teacherEmail: string): Promise<Grant[]>;
}

/**
 * The only grant commands the portal may raise: create the desired state
 * (`insertPending`), apply one local transition for a re-authenticating
 * teacher, and raise the management demands. Everything else — the claims,
 * the pipeline's whole-row writes, `markPurged`, the retry-budget
 * bookkeeping — is daemon-owned (ADR 0010). Typing the portal stores against
 * this `Pick` turns a stray call into a compile error instead of a review
 * question.
 */
export type PortalGrantCommands = Pick<
  GrantsRepository,
  | "insertPending"
  | "applyLocalTransition"
  | "requestPause"
  | "requestResume"
  | "requestSync"
  | "applyRevocationDemand"
>;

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
