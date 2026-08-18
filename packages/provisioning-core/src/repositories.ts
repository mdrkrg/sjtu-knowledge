import type {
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
  listByPrimaryTeacher(teacherEmail: string): Promise<Grant[]>;
}

export interface CourseTeachersRepository {
  listPendingByCourse(courseId: number): Promise<CourseTeacher[]>;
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
}

export interface EnrollmentsRepository {
  listByCourse(courseId: number): Promise<Enrollment[]>;
  upsert(enrollment: Enrollment): Promise<void>;
}

export interface RosterSyncLogRepository {
  append(courseId: number, status: RosterSyncStatus, error?: string | null): Promise<void>;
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
}
