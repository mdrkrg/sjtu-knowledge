import postgres from "postgres";
import type {
  CourseTeachersRepository,
  DlqRepository,
  EnrollmentsRepository,
  GrantsRepository,
  RosterSyncLogRepository,
  TokensRepository,
} from "../repositories.js";
import type {
  CourseTeacher,
  DlqEntry,
  Enrollment,
  Grant,
  RosterSyncStatus,
  TeacherToken,
} from "../types.js";

const NOT_IMPLEMENTED = "postgres repositories are not implemented yet";

/**
 * The six daemon repositories backed by a shared PostgreSQL database. The
 * claim methods take FOR UPDATE SKIP LOCKED so concurrent daemon instances
 * never process the same course, and each instance additionally hands a row
 * out at most once per run, mirroring the in-memory dev backend.
 */
export interface PostgresRepositories {
  grants: GrantsRepository;
  courseTeachers: CourseTeachersRepository;
  tokens: TokensRepository;
  enrollments: EnrollmentsRepository;
  rosterLog: RosterSyncLogRepository;
  dlq: DlqRepository;
}

export class PostgresGrantsRepository implements GrantsRepository {
  claimPending(_limit: number): Promise<Grant[]> {
    throw new Error(NOT_IMPLEMENTED);
  }

  claimById(_courseId: number): Promise<Grant | null> {
    throw new Error(NOT_IMPLEMENTED);
  }

  getByCourseId(_courseId: number): Promise<Grant | null> {
    throw new Error(NOT_IMPLEMENTED);
  }

  update(_grant: Grant): Promise<void> {
    throw new Error(NOT_IMPLEMENTED);
  }

  claimActiveForSweep(_limit: number): Promise<Grant[]> {
    throw new Error(NOT_IMPLEMENTED);
  }

  listByPrimaryTeacher(_teacherEmail: string): Promise<Grant[]> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

export class PostgresCourseTeachersRepository implements CourseTeachersRepository {
  listPendingByCourse(_courseId: number): Promise<CourseTeacher[]> {
    throw new Error(NOT_IMPLEMENTED);
  }

  updateStatus(
    _courseId: number,
    _teacherEmail: string,
    _status: CourseTeacher["status"],
  ): Promise<void> {
    throw new Error(NOT_IMPLEMENTED);
  }

  upsert(_teacher: CourseTeacher): Promise<void> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

export class PostgresTokensRepository implements TokensRepository {
  get(_teacherEmail: string): Promise<TeacherToken | null> {
    throw new Error(NOT_IMPLEMENTED);
  }

  save(_token: TeacherToken): Promise<void> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

export class PostgresEnrollmentsRepository implements EnrollmentsRepository {
  listByCourse(_courseId: number): Promise<Enrollment[]> {
    throw new Error(NOT_IMPLEMENTED);
  }

  upsert(_enrollment: Enrollment): Promise<void> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

export class PostgresRosterSyncLogRepository implements RosterSyncLogRepository {
  append(_courseId: number, _status: RosterSyncStatus, _error?: string | null): Promise<void> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

export class PostgresDlqRepository implements DlqRepository {
  enqueue(_entry: {
    courseId: number;
    operation: string;
    payload: unknown;
    error: string;
  }): Promise<DlqEntry> {
    throw new Error(NOT_IMPLEMENTED);
  }

  claimDue(_limit: number): Promise<DlqEntry[]> {
    throw new Error(NOT_IMPLEMENTED);
  }

  markSucceeded(_id: number): Promise<void> {
    throw new Error(NOT_IMPLEMENTED);
  }

  markFailed(_id: number, _error: string, _nextRetryAt: Date): Promise<void> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

/**
 * Open a connection to the database and return the six repositories plus a
 * close function that releases the connection pool.
 */
export function createPostgresRepositories(databaseUrl: string): {
  repositories: PostgresRepositories;
  close: () => Promise<void>;
} {
  const client = postgres(databaseUrl);
  return {
    repositories: {
      grants: new PostgresGrantsRepository(),
      courseTeachers: new PostgresCourseTeachersRepository(),
      tokens: new PostgresTokensRepository(),
      enrollments: new PostgresEnrollmentsRepository(),
      rosterLog: new PostgresRosterSyncLogRepository(),
      dlq: new PostgresDlqRepository(),
    },
    close: () => client.end(),
  };
}
