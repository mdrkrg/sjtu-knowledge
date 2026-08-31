import type {
  ContentSyncLogEntry,
  ContentSyncStatus,
  CourseTeacher,
  DlqEntry,
  Enrollment,
  Grant,
  RosterSyncStatus,
  TeacherToken,
} from "./types.js";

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
  getByCourseId(courseId: number): Promise<Grant | null>;
  update(grant: Grant): Promise<void>;
  claimActiveForSweep(limit: number): Promise<Grant[]>;
  claimActiveForManagement(limit: number): Promise<Grant[]>;
  claimDeleting(limit: number): Promise<Grant[]>;
  listByActiveSyncTeacher(teacherEmail: string): Promise<Grant[]>;
}

export interface CourseTeachersRepository {
  listByCourse(courseId: number): Promise<CourseTeacher[]>;
  listPendingByCourse(courseId: number): Promise<CourseTeacher[]>;
  listRevoking(limit: number): Promise<CourseTeacher[]>;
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
   * Drop left rows whose last update predates the cutoff (PII retention for
   * students who left), returning the number of rows removed.
   */
  deleteLeftOlderThan(cutoff: Date): Promise<number>;
  /**
   * Active students with a SIS id and WeKnora user id whose LTI binding has
   * not been pushed yet, oldest course first. Upserts reset the marker when
   * the SIS id changes; this scan is the retry path for failed pushes.
   */
  listPendingLtiBindingPushes(limit: number): Promise<Enrollment[]>;
  /** Record that the LTI binding for one student was pushed to WeKnora. */
  markLtiBindingPushed(courseId: number, studentEmail: string, pushedAt: Date): Promise<void>;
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
  markSucceeded(id: number): Promise<void>;
  markFailed(id: number, error: string, nextRetryAt: Date): Promise<void>;
  /** Drop entries older than the cutoff, returning the number removed. */
  deleteOlderThan(cutoff: Date): Promise<number>;
}
