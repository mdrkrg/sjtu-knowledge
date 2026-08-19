import type {
  CourseTeacher,
  CourseTeachersRepository,
  DlqEntry,
  DlqRepository,
  Enrollment,
  EnrollmentsRepository,
  Grant,
  GrantsRepository,
  RosterSyncLogRepository,
  RosterSyncStatus,
  TeacherToken,
  TokensRepository,
} from "@sjtu-knowledge/provisioning-core";
import type {
  CanvasClient,
  CanvasCourse,
  CanvasEnrollment,
  CanvasEnrollmentPage,
  CanvasRefreshResult,
} from "../canvas.ts";
import type { DaemonDeps } from "../deps.ts";
import type {
  WeKnoraDataSourceInput,
  WeKnoraGateway,
  WeKnoraMember,
  WeKnoraSyncLogEntry,
} from "../weknora.ts";

/** Collects the operations a dry run plans instead of executing them. */
export interface DryRunReporter {
  note(line: string): void;
}

export class DryRunGrantsRepository implements GrantsRepository {
  private readonly target: GrantsRepository;
  private readonly reporter: DryRunReporter;

  constructor(target: GrantsRepository, reporter: DryRunReporter) {
    this.target = target;
    this.reporter = reporter;
  }

  async claimPending(limit: number): Promise<Grant[]> {
    return this.target.claimPending(limit);
  }

  async claimById(courseId: number): Promise<Grant | null> {
    return this.target.claimById(courseId);
  }

  async getByCourseId(courseId: number): Promise<Grant | null> {
    return this.target.getByCourseId(courseId);
  }

  async update(grant: Grant): Promise<void> {
    this.reporter.note(`grants.update(course ${grant.courseId} -> ${grant.status})`);
  }

  async claimActiveForSweep(limit: number): Promise<Grant[]> {
    return this.target.claimActiveForSweep(limit);
  }

  async listByPrimaryTeacher(teacherEmail: string): Promise<Grant[]> {
    return this.target.listByPrimaryTeacher(teacherEmail);
  }
}

export class DryRunCourseTeachersRepository implements CourseTeachersRepository {
  private readonly target: CourseTeachersRepository;
  private readonly reporter: DryRunReporter;

  constructor(target: CourseTeachersRepository, reporter: DryRunReporter) {
    this.target = target;
    this.reporter = reporter;
  }

  async listPendingByCourse(courseId: number): Promise<CourseTeacher[]> {
    return this.target.listPendingByCourse(courseId);
  }

  async updateStatus(
    courseId: number,
    teacherEmail: string,
    status: CourseTeacher["status"],
  ): Promise<void> {
    this.reporter.note(
      `courseTeachers.updateStatus(course ${courseId}, ${teacherEmail} -> ${status})`,
    );
  }

  async upsert(teacher: CourseTeacher): Promise<void> {
    this.reporter.note(
      `courseTeachers.upsert(course ${teacher.courseId}, ${teacher.teacherEmail}, ${teacher.role})`,
    );
  }
}

export class DryRunTokensRepository implements TokensRepository {
  private readonly target: TokensRepository;
  private readonly reporter: DryRunReporter;

  constructor(target: TokensRepository, reporter: DryRunReporter) {
    this.target = target;
    this.reporter = reporter;
  }

  async get(teacherEmail: string): Promise<TeacherToken | null> {
    return this.target.get(teacherEmail);
  }

  async save(token: TeacherToken): Promise<void> {
    this.reporter.note(`tokens.save(${token.teacherEmail})`);
  }
}

export class DryRunEnrollmentsRepository implements EnrollmentsRepository {
  private readonly target: EnrollmentsRepository;
  private readonly reporter: DryRunReporter;

  constructor(target: EnrollmentsRepository, reporter: DryRunReporter) {
    this.target = target;
    this.reporter = reporter;
  }

  async listByCourse(courseId: number): Promise<Enrollment[]> {
    return this.target.listByCourse(courseId);
  }

  async upsert(enrollment: Enrollment): Promise<void> {
    this.reporter.note(
      `enrollments.upsert(course ${enrollment.courseId}, ${enrollment.studentEmail} -> ${enrollment.status})`,
    );
  }
}

export class DryRunRosterSyncLogRepository implements RosterSyncLogRepository {
  private readonly reporter: DryRunReporter;

  constructor(reporter: DryRunReporter) {
    this.reporter = reporter;
  }

  async append(
    courseId: number,
    status: RosterSyncStatus,
    _error: string | null = null,
  ): Promise<void> {
    this.reporter.note(`rosterLog.append(course ${courseId}, ${status})`);
  }
}

export class DryRunDlqRepository implements DlqRepository {
  private readonly target: DlqRepository;
  private readonly reporter: DryRunReporter;

  constructor(target: DlqRepository, reporter: DryRunReporter) {
    this.target = target;
    this.reporter = reporter;
  }

  async enqueue(entry: {
    courseId: number;
    operation: string;
    payload: unknown;
    error: string;
  }): Promise<DlqEntry> {
    this.reporter.note(`dlq.enqueue(course ${entry.courseId}, ${entry.operation})`);
    return {
      id: -1,
      courseId: entry.courseId,
      operation: entry.operation,
      payload: entry.payload,
      error: entry.error,
      retries: 0,
      nextRetryAt: new Date(),
      createdAt: new Date(),
    };
  }

  async claimDue(limit: number): Promise<DlqEntry[]> {
    return this.target.claimDue(limit);
  }

  async markSucceeded(id: number): Promise<void> {
    this.reporter.note(`dlq.markSucceeded(${id})`);
  }

  async markFailed(id: number, error: string, nextRetryAt: Date): Promise<void> {
    this.reporter.note(`dlq.markFailed(${id}): ${error}, retry at ${nextRetryAt.toISOString()}`);
  }
}

export class DryRunWeKnoraGateway implements WeKnoraGateway {
  private readonly target: WeKnoraGateway;
  private readonly reporter: DryRunReporter;
  private nextTenantId = 1;
  private nextUserId = 1;
  private nextKbId = 1;
  private nextDsId = 1;

  constructor(target: WeKnoraGateway, reporter: DryRunReporter) {
    this.target = target;
    this.reporter = reporter;
  }

  async listMembers(tenantId: string): Promise<WeKnoraMember[]> {
    return this.target.listMembers(tenantId);
  }

  async listSyncLogs(
    tenantId: string,
    dataSourceId: string,
    limit: number,
  ): Promise<WeKnoraSyncLogEntry[]> {
    return this.target.listSyncLogs(tenantId, dataSourceId, limit);
  }

  async createTenant(name: string): Promise<{ id: string }> {
    this.reporter.note(`weknora.createTenant(${name})`);
    return { id: `tenant-${this.nextTenantId++}` };
  }

  async ensureUser(email: string, _username: string): Promise<{ userId: string }> {
    this.reporter.note(`weknora.ensureUser(${email})`);
    return { userId: `user-${this.nextUserId++}` };
  }

  async addMember(
    tenantId: string,
    input: { email: string; role: "admin" | "viewer" },
  ): Promise<{ userId: string }> {
    this.reporter.note(`weknora.addMember(${tenantId}, ${input.email}, ${input.role})`);
    return { userId: `user-${this.nextUserId++}` };
  }

  async removeMember(tenantId: string, userId: string): Promise<void> {
    this.reporter.note(`weknora.removeMember(${tenantId}, ${userId})`);
  }

  async createKnowledgeBase(tenantId: string, name: string): Promise<{ id: string }> {
    this.reporter.note(`weknora.createKnowledgeBase(${tenantId}, ${name})`);
    return { id: `kb-${this.nextKbId++}` };
  }

  async createDataSource(tenantId: string, input: WeKnoraDataSourceInput): Promise<{ id: string }> {
    this.reporter.note(`weknora.createDataSource(${tenantId}, ${input.resourceIds.join(",")})`);
    return { id: `ds-${this.nextDsId++}` };
  }

  async putCredentials(
    tenantId: string,
    dataSourceId: string,
    _credentials: Record<string, unknown>,
  ): Promise<void> {
    this.reporter.note(`weknora.putCredentials(${tenantId}, ${dataSourceId})`);
  }

  async triggerSync(tenantId: string, dataSourceId: string): Promise<void> {
    this.reporter.note(`weknora.triggerSync(${tenantId}, ${dataSourceId})`);
  }

  async pauseDataSource(tenantId: string, dataSourceId: string): Promise<void> {
    this.reporter.note(`weknora.pauseDataSource(${tenantId}, ${dataSourceId})`);
  }

  async resumeDataSource(tenantId: string, dataSourceId: string): Promise<void> {
    this.reporter.note(`weknora.resumeDataSource(${tenantId}, ${dataSourceId})`);
  }
}

export class DryRunCanvasClient implements CanvasClient {
  private readonly target: CanvasClient;
  private readonly reporter: DryRunReporter;

  constructor(target: CanvasClient, reporter: DryRunReporter) {
    this.target = target;
    this.reporter = reporter;
  }

  setAccessToken(accessToken: string): void {
    this.target.setAccessToken(accessToken);
  }

  getCourse(courseId: number): Promise<CanvasCourse> {
    return this.target.getCourse(courseId);
  }

  listTeachers(courseId: number): Promise<CanvasEnrollment[]> {
    return this.target.listTeachers(courseId);
  }

  listEnrollments(courseId: number, page: string | null): Promise<CanvasEnrollmentPage> {
    return this.target.listEnrollments(courseId, page);
  }

  async refreshToken(_refreshToken: string): Promise<CanvasRefreshResult> {
    this.reporter.note("canvas.refreshToken(...)");
    return { accessToken: "dry-run-access" };
  }

  async exchangeCode(_code: string, _redirectUri: string): Promise<CanvasRefreshResult> {
    this.reporter.note("canvas.exchangeCode(...)");
    return { accessToken: "dry-run-access" };
  }
}

/**
 * Wrap the daemon dependencies so every side effect is reported instead of
 * executed. Reads (claims, listings, Canvas course data, WeKnora membership
 * and sync-log listings) pass through to the real backends so a dry run
 * predicts the actual decisions; vault calls pass through unchanged because
 * they are pure crypto.
 */
export function dryRunDeps(deps: DaemonDeps, reporter: DryRunReporter): DaemonDeps {
  return {
    grants: new DryRunGrantsRepository(deps.grants, reporter),
    courseTeachers: new DryRunCourseTeachersRepository(deps.courseTeachers, reporter),
    tokens: new DryRunTokensRepository(deps.tokens, reporter),
    enrollments: new DryRunEnrollmentsRepository(deps.enrollments, reporter),
    rosterLog: new DryRunRosterSyncLogRepository(reporter),
    dlq: new DryRunDlqRepository(deps.dlq, reporter),
    vault: deps.vault,
    weknora: new DryRunWeKnoraGateway(deps.weknora, reporter),
    canvas: new DryRunCanvasClient(deps.canvas, reporter),
  };
}
