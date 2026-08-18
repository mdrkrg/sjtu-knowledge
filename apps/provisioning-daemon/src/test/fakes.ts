import {
  CanvasApiError,
  type CanvasClient,
  type CanvasCourse,
  type CanvasEnrollment,
  type CanvasEnrollmentPage,
} from "../canvas.ts";
import type { DaemonDeps } from "../deps.ts";
import type {
  CourseTeachersRepository,
  DlqRepository,
  EnrollmentsRepository,
  GrantsRepository,
  RosterSyncLogRepository,
  TokensRepository,
} from "../repositories.ts";
import type {
  CourseTeacher,
  DlqEntry,
  Enrollment,
  Grant,
  RosterSyncLogEntry,
  RosterSyncStatus,
  TeacherToken,
} from "../types.ts";
import type { Vault } from "../vault.ts";
import type {
  WeKnoraDataSourceInput,
  WeKnoraGateway,
  WeKnoraMember,
  WeKnoraSyncLogEntry,
} from "../weknora.ts";

let nextId = 1;

export interface CallRecord {
  op: string;
  args: unknown[];
}

export class FakeGrantsRepository implements GrantsRepository {
  grants: Grant[] = [];
  private claimed = new Set<number>();

  async claimPending(limit: number): Promise<Grant[]> {
    const rows = this.grants
      .filter((grant) => grant.status === "pending" && !this.claimed.has(grant.courseId))
      .slice(0, limit);
    for (const row of rows) this.claimed.add(row.courseId);
    return rows;
  }

  async getByCourseId(courseId: number): Promise<Grant | null> {
    return this.grants.find((grant) => grant.courseId === courseId) ?? null;
  }

  async claimById(courseId: number): Promise<Grant | null> {
    const row = this.grants.find((grant) => grant.courseId === courseId);
    if (row === undefined || this.claimed.has(courseId)) return null;
    this.claimed.add(courseId);
    return row;
  }

  async update(grant: Grant): Promise<void> {
    const index = this.grants.findIndex((row) => row.courseId === grant.courseId);
    if (index >= 0) this.grants[index] = grant;
  }

  async claimActiveForSweep(limit: number): Promise<Grant[]> {
    return this.grants.filter((grant) => grant.status === "active").slice(0, limit);
  }

  async listByPrimaryTeacher(teacherEmail: string): Promise<Grant[]> {
    return this.grants.filter((grant) => grant.primaryTeacherEmail === teacherEmail);
  }
}

export class FakeCourseTeachersRepository implements CourseTeachersRepository {
  rows: CourseTeacher[] = [];

  async listPendingByCourse(courseId: number): Promise<CourseTeacher[]> {
    return this.rows.filter((row) => row.courseId === courseId && row.status === "pending");
  }

  async updateStatus(
    courseId: number,
    teacherEmail: string,
    status: CourseTeacher["status"],
  ): Promise<void> {
    const row = this.rows.find(
      (candidate) => candidate.courseId === courseId && candidate.teacherEmail === teacherEmail,
    );
    if (row) {
      row.status = status;
      row.updatedAt = new Date();
    }
  }
}

export class FakeTokensRepository implements TokensRepository {
  tokens = new Map<string, TeacherToken>();

  async get(teacherEmail: string): Promise<TeacherToken | null> {
    return this.tokens.get(teacherEmail) ?? null;
  }

  async save(token: TeacherToken): Promise<void> {
    this.tokens.set(token.teacherEmail, token);
  }
}

export class FakeEnrollmentsRepository implements EnrollmentsRepository {
  rows: Enrollment[] = [];

  async listByCourse(courseId: number): Promise<Enrollment[]> {
    return this.rows.filter((row) => row.courseId === courseId);
  }

  async upsert(enrollment: Enrollment): Promise<void> {
    const index = this.rows.findIndex(
      (row) => row.courseId === enrollment.courseId && row.studentEmail === enrollment.studentEmail,
    );
    if (index >= 0) this.rows[index] = enrollment;
    else this.rows.push(enrollment);
  }
}

export class FakeRosterSyncLogRepository implements RosterSyncLogRepository {
  entries: RosterSyncLogEntry[] = [];

  async append(
    courseId: number,
    status: RosterSyncStatus,
    error: string | null = null,
  ): Promise<void> {
    this.entries.push({ id: nextId++, courseId, status, error, runAt: new Date() });
  }
}

export class FakeDlqRepository implements DlqRepository {
  entries: DlqEntry[] = [];

  async enqueue(entry: {
    courseId: number;
    operation: string;
    payload: unknown;
    error: string;
  }): Promise<DlqEntry> {
    const row: DlqEntry = {
      id: nextId++,
      courseId: entry.courseId,
      operation: entry.operation,
      payload: entry.payload,
      error: entry.error,
      retries: 0,
      nextRetryAt: new Date(0),
      createdAt: new Date(0),
    };
    this.entries.push(row);
    return row;
  }

  async claimDue(limit: number): Promise<DlqEntry[]> {
    return this.entries
      .filter((entry) => entry.nextRetryAt.getTime() <= Date.now())
      .slice(0, limit);
  }

  async markSucceeded(id: number): Promise<void> {
    this.entries = this.entries.filter((entry) => entry.id !== id);
  }

  async markFailed(id: number, error: string, nextRetryAt: Date): Promise<void> {
    const row = this.entries.find((entry) => entry.id === id);
    if (row) {
      row.error = error;
      row.retries += 1;
      row.nextRetryAt = nextRetryAt;
    }
  }
}

export class FakeVault implements Vault {
  /** Maps a stored envelope to its plaintext; bare test strings pass through. */
  tokens = new Map<string, string>();

  async decrypt(envelope: string): Promise<string> {
    const plaintext = this.tokens.get(envelope);
    if (plaintext !== undefined) return plaintext;
    // Real envelopes are v1.nonce.ciphertext.tag and must be mapped in tests;
    // passing one through would silently mask envelope/plaintext mixups.
    if (envelope.includes(".")) {
      throw new Error(`no plaintext mapped for vault envelope ${envelope}`);
    }
    return envelope;
  }
}

export class FakeWeKnoraGateway implements WeKnoraGateway {
  calls: CallRecord[] = [];
  failures = new Map<string, Error>();
  private failNextOps = new Map<string, Error>();
  membersByTenant = new Map<string, WeKnoraMember[]>();
  syncLogs = new Map<string, WeKnoraSyncLogEntry[]>();
  private ensured = new Map<string, string>();
  private nextTenantId = 1;
  private nextUserId = 1;
  private nextKbId = 1;
  private nextDsId = 1;

  /** Make the next invocation of op throw error, once. */
  failNext(op: string, error: Error): void {
    this.failNextOps.set(op, error);
  }

  private maybeFail(op: string): void {
    const next = this.failNextOps.get(op);
    if (next !== undefined) {
      this.failNextOps.delete(op);
      throw next;
    }
    const error = this.failures.get(op);
    if (error) throw error;
  }

  private record(op: string, args: unknown[]): void {
    this.calls.push({ op, args });
  }

  async createTenant(name: string): Promise<{ id: string }> {
    this.maybeFail("createTenant");
    this.record("createTenant", [name]);
    return { id: `tenant-${this.nextTenantId++}` };
  }

  async ensureUser(email: string, username: string): Promise<{ userId: string }> {
    this.maybeFail("ensureUser");
    this.record("ensureUser", [email, username]);
    if (!this.ensured.has(email)) this.ensured.set(email, `user-${this.nextUserId++}`);
    return { userId: this.ensured.get(email) ?? `user-${this.nextUserId++}` };
  }

  async addMember(
    tenantId: string,
    input: { email: string; role: "admin" | "viewer" },
  ): Promise<{ userId: string }> {
    this.maybeFail("addMember");
    this.record("addMember", [tenantId, input]);
    // Members must be pre-created with ensureUser first, mirroring the real
    // API which only accepts existing users.
    const userId = this.ensured.get(input.email);
    if (userId === undefined) {
      throw new Error(`user not ensured: ${input.email}`);
    }
    const members = this.membersByTenant.get(tenantId) ?? [];
    members.push({ userId, email: input.email, role: input.role });
    this.membersByTenant.set(tenantId, members);
    return { userId };
  }

  async listMembers(tenantId: string): Promise<WeKnoraMember[]> {
    this.maybeFail("listMembers");
    this.record("listMembers", [tenantId]);
    return this.membersByTenant.get(tenantId) ?? [];
  }

  async removeMember(tenantId: string, userId: string): Promise<void> {
    this.maybeFail("removeMember");
    this.record("removeMember", [tenantId, userId]);
  }

  async createKnowledgeBase(name: string): Promise<{ id: string }> {
    this.maybeFail("createKnowledgeBase");
    this.record("createKnowledgeBase", [name]);
    return { id: `kb-${this.nextKbId++}` };
  }

  async createDataSource(input: WeKnoraDataSourceInput): Promise<{ id: string }> {
    this.maybeFail("createDataSource");
    this.record("createDataSource", [input]);
    return { id: `ds-${this.nextDsId++}` };
  }

  async putCredentials(dataSourceId: string, credentials: Record<string, unknown>): Promise<void> {
    this.maybeFail("putCredentials");
    this.record("putCredentials", [dataSourceId, credentials]);
  }

  async triggerSync(dataSourceId: string): Promise<void> {
    this.maybeFail("triggerSync");
    this.record("triggerSync", [dataSourceId]);
  }

  async pauseDataSource(dataSourceId: string): Promise<void> {
    this.maybeFail("pauseDataSource");
    this.record("pauseDataSource", [dataSourceId]);
  }

  async resumeDataSource(dataSourceId: string): Promise<void> {
    this.maybeFail("resumeDataSource");
    this.record("resumeDataSource", [dataSourceId]);
  }

  async listSyncLogs(dataSourceId: string, limit: number): Promise<WeKnoraSyncLogEntry[]> {
    this.maybeFail("listSyncLogs");
    this.record("listSyncLogs", [dataSourceId, limit]);
    return this.syncLogs.get(dataSourceId)?.slice(0, limit) ?? [];
  }
}

export class FakeCanvasClient implements CanvasClient {
  calls: CallRecord[] = [];
  courses = new Map<number, CanvasCourse>();
  teachers = new Map<number, CanvasEnrollment[]>();
  enrollmentPages = new Map<number, CanvasEnrollmentPage[]>();
  /** Keyed by the canvas operation name; thrown on every call. */
  failures = new Map<string, Error>();
  private failNextOps = new Map<string, Error>();
  refreshResult: { accessToken: string; refreshToken?: string } | null = null;
  refreshError: Error | null = null;

  private record(op: string, args: unknown[]): void {
    this.calls.push({ op, args });
  }

  /** Make the next invocation of op throw error, once. */
  failNext(op: string, error: Error): void {
    this.failNextOps.set(op, error);
  }

  private maybeFail(op: string): void {
    const next = this.failNextOps.get(op);
    if (next !== undefined) {
      this.failNextOps.delete(op);
      throw next;
    }
    const error = this.failures.get(op);
    if (error) throw error;
  }

  async getCourse(courseId: number): Promise<CanvasCourse> {
    this.record("getCourse", [courseId]);
    this.maybeFail("getCourse");
    const course = this.courses.get(courseId);
    if (!course) throw new CanvasApiError(`course ${courseId} not found`, 404);
    return course;
  }

  async listTeachers(courseId: number): Promise<CanvasEnrollment[]> {
    this.record("listTeachers", [courseId]);
    this.maybeFail("listTeachers");
    return this.teachers.get(courseId) ?? [];
  }

  async listEnrollments(courseId: number, page: string | null): Promise<CanvasEnrollmentPage> {
    this.record("listEnrollments", [courseId, page]);
    this.maybeFail("listEnrollments");
    const pages = this.enrollmentPages.get(courseId) ?? [];
    const index = page === null ? 0 : Number(page);
    if (index >= pages.length) return { items: [], nextPage: null };
    return pages[index];
  }

  async refreshToken(
    refreshToken: string,
  ): Promise<{ accessToken: string; refreshToken?: string }> {
    this.record("refreshToken", [refreshToken]);
    if (this.refreshError) throw this.refreshError;
    return this.refreshResult ?? { accessToken: "new-access", refreshToken: "new-refresh" };
  }
}

/** Deps whose fakes are the concrete types, so tests can inspect them directly. */
export interface TestDeps extends DaemonDeps {
  grants: FakeGrantsRepository;
  courseTeachers: FakeCourseTeachersRepository;
  tokens: FakeTokensRepository;
  enrollments: FakeEnrollmentsRepository;
  rosterLog: FakeRosterSyncLogRepository;
  dlq: FakeDlqRepository;
  vault: FakeVault;
  weknora: FakeWeKnoraGateway;
  canvas: FakeCanvasClient;
}

export function makeDeps(overrides: Partial<TestDeps> = {}): TestDeps {
  return {
    grants: new FakeGrantsRepository(),
    courseTeachers: new FakeCourseTeachersRepository(),
    tokens: new FakeTokensRepository(),
    enrollments: new FakeEnrollmentsRepository(),
    rosterLog: new FakeRosterSyncLogRepository(),
    dlq: new FakeDlqRepository(),
    vault: new FakeVault(),
    weknora: new FakeWeKnoraGateway(),
    canvas: new FakeCanvasClient(),
    ...overrides,
  };
}

export function makeGrant(overrides: Partial<Grant> = {}): Grant {
  return {
    courseId: 101,
    primaryTeacherEmail: "teacher@sjtu.edu.cn",
    primaryTeacherSisUserId: "1001",
    status: "pending",
    tenantId: null,
    kbId: null,
    dsId: null,
    lastSyncError: null,
    termId: null,
    termName: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  };
}

/** A fully provisioned grant: active with the course tenant mapped. */
export function makeActiveGrant(overrides: Partial<Grant> = {}): Grant {
  const courseId = overrides.courseId ?? 101;
  return makeGrant({
    courseId,
    status: "active",
    tenantId: "t1",
    kbId: "kb1",
    dsId: `ds${courseId}`,
    ...overrides,
  });
}

export function makeCourseTeacher(overrides: Partial<CourseTeacher> = {}): CourseTeacher {
  return {
    courseId: 101,
    teacherEmail: "teacher@sjtu.edu.cn",
    role: "primary",
    status: "pending",
    updatedAt: new Date(0),
    ...overrides,
  };
}

export function makeToken(overrides: Partial<TeacherToken> = {}): TeacherToken {
  return {
    teacherEmail: "teacher@sjtu.edu.cn",
    encryptedAccessToken: "access",
    encryptedRefreshToken: "refresh",
    expiresAt: null,
    lastRefreshedAt: null,
    ...overrides,
  };
}

export function makeEnrollment(overrides: Partial<Enrollment> = {}): Enrollment {
  return {
    courseId: 101,
    studentEmail: "student@sjtu.edu.cn",
    studentSisUserId: null,
    weknoraUserId: null,
    status: "active",
    updatedAt: new Date(0),
    ...overrides,
  };
}

export function makeDlqEntry(overrides: Partial<DlqEntry> = {}): DlqEntry {
  return {
    id: nextId++,
    courseId: 101,
    operation: "create_knowledge_base",
    payload: { courseId: 101 },
    error: null,
    retries: 0,
    nextRetryAt: new Date(0),
    createdAt: new Date(0),
    ...overrides,
  };
}
