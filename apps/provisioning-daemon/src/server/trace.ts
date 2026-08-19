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

/**
 * Where operation traces go: repository reads at debug, every side effect
 * (repository writes, WeKnora mutations, Canvas credential exchanges) at
 * info. A dry run feeds this with a sink that only collects info lines.
 */
export interface TraceSink {
  debug(line: string): void;
  info(line: string): void;
}

export class TracedGrantsRepository implements GrantsRepository {
  private readonly target: GrantsRepository;
  private readonly sink: TraceSink;
  private readonly reportOnly: boolean;

  constructor(target: GrantsRepository, sink: TraceSink, reportOnly: boolean) {
    this.target = target;
    this.sink = sink;
    this.reportOnly = reportOnly;
  }

  async claimPending(limit: number): Promise<Grant[]> {
    this.sink.debug(`grants.claimPending(${limit})`);
    return this.target.claimPending(limit);
  }

  async claimById(courseId: number): Promise<Grant | null> {
    this.sink.debug(`grants.claimById(${courseId})`);
    return this.target.claimById(courseId);
  }

  async getByCourseId(courseId: number): Promise<Grant | null> {
    this.sink.debug(`grants.getByCourseId(${courseId})`);
    return this.target.getByCourseId(courseId);
  }

  async update(grant: Grant): Promise<void> {
    this.sink.info(`grants.update(course ${grant.courseId} -> ${grant.status})`);
    if (this.reportOnly) return;
    await this.target.update(grant);
  }

  async claimActiveForSweep(limit: number): Promise<Grant[]> {
    this.sink.debug(`grants.claimActiveForSweep(${limit})`);
    return this.target.claimActiveForSweep(limit);
  }

  async listByPrimaryTeacher(teacherEmail: string): Promise<Grant[]> {
    this.sink.debug(`grants.listByPrimaryTeacher(${teacherEmail})`);
    return this.target.listByPrimaryTeacher(teacherEmail);
  }
}

export class TracedCourseTeachersRepository implements CourseTeachersRepository {
  private readonly target: CourseTeachersRepository;
  private readonly sink: TraceSink;
  private readonly reportOnly: boolean;

  constructor(target: CourseTeachersRepository, sink: TraceSink, reportOnly: boolean) {
    this.target = target;
    this.sink = sink;
    this.reportOnly = reportOnly;
  }

  async listPendingByCourse(courseId: number): Promise<CourseTeacher[]> {
    this.sink.debug(`courseTeachers.listPendingByCourse(${courseId})`);
    return this.target.listPendingByCourse(courseId);
  }

  async updateStatus(
    courseId: number,
    teacherEmail: string,
    status: CourseTeacher["status"],
  ): Promise<void> {
    this.sink.info(`courseTeachers.updateStatus(course ${courseId}, ${teacherEmail} -> ${status})`);
    if (this.reportOnly) return;
    await this.target.updateStatus(courseId, teacherEmail, status);
  }

  async upsert(teacher: CourseTeacher): Promise<void> {
    this.sink.info(
      `courseTeachers.upsert(course ${teacher.courseId}, ${teacher.teacherEmail}, ${teacher.role})`,
    );
    if (this.reportOnly) return;
    await this.target.upsert(teacher);
  }
}

export class TracedTokensRepository implements TokensRepository {
  private readonly target: TokensRepository;
  private readonly sink: TraceSink;
  private readonly reportOnly: boolean;

  constructor(target: TokensRepository, sink: TraceSink, reportOnly: boolean) {
    this.target = target;
    this.sink = sink;
    this.reportOnly = reportOnly;
  }

  async get(teacherEmail: string): Promise<TeacherToken | null> {
    this.sink.debug(`tokens.get(${teacherEmail})`);
    return this.target.get(teacherEmail);
  }

  async save(token: TeacherToken): Promise<void> {
    this.sink.info(`tokens.save(${token.teacherEmail})`);
    if (this.reportOnly) return;
    await this.target.save(token);
  }
}

export class TracedEnrollmentsRepository implements EnrollmentsRepository {
  private readonly target: EnrollmentsRepository;
  private readonly sink: TraceSink;
  private readonly reportOnly: boolean;

  constructor(target: EnrollmentsRepository, sink: TraceSink, reportOnly: boolean) {
    this.target = target;
    this.sink = sink;
    this.reportOnly = reportOnly;
  }

  async listByCourse(courseId: number): Promise<Enrollment[]> {
    this.sink.debug(`enrollments.listByCourse(${courseId})`);
    return this.target.listByCourse(courseId);
  }

  async upsert(enrollment: Enrollment): Promise<void> {
    this.sink.info(
      `enrollments.upsert(course ${enrollment.courseId}, ${enrollment.studentEmail} -> ${enrollment.status})`,
    );
    if (this.reportOnly) return;
    await this.target.upsert(enrollment);
  }
}

export class TracedRosterSyncLogRepository implements RosterSyncLogRepository {
  private readonly target: RosterSyncLogRepository;
  private readonly sink: TraceSink;
  private readonly reportOnly: boolean;

  constructor(target: RosterSyncLogRepository, sink: TraceSink, reportOnly: boolean) {
    this.target = target;
    this.sink = sink;
    this.reportOnly = reportOnly;
  }

  async append(
    courseId: number,
    status: RosterSyncStatus,
    error: string | null = null,
  ): Promise<void> {
    this.sink.info(`rosterLog.append(course ${courseId}, ${status})`);
    if (this.reportOnly) return;
    await this.target.append(courseId, status, error);
  }
}

export class TracedDlqRepository implements DlqRepository {
  private readonly target: DlqRepository;
  private readonly sink: TraceSink;
  private readonly reportOnly: boolean;

  constructor(target: DlqRepository, sink: TraceSink, reportOnly: boolean) {
    this.target = target;
    this.sink = sink;
    this.reportOnly = reportOnly;
  }

  async enqueue(entry: {
    courseId: number;
    operation: string;
    payload: unknown;
    error: string;
  }): Promise<DlqEntry> {
    this.sink.info(`dlq.enqueue(course ${entry.courseId}, ${entry.operation})`);
    if (this.reportOnly) {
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
    return this.target.enqueue(entry);
  }

  async claimDue(limit: number): Promise<DlqEntry[]> {
    this.sink.debug(`dlq.claimDue(${limit})`);
    return this.target.claimDue(limit);
  }

  async markSucceeded(id: number): Promise<void> {
    this.sink.info(`dlq.markSucceeded(${id})`);
    if (this.reportOnly) return;
    await this.target.markSucceeded(id);
  }

  async markFailed(id: number, error: string, nextRetryAt: Date): Promise<void> {
    this.sink.info(`dlq.markFailed(${id}): ${error}, retry at ${nextRetryAt.toISOString()}`);
    if (this.reportOnly) return;
    await this.target.markFailed(id, error, nextRetryAt);
  }
}

export class TracedWeKnoraGateway implements WeKnoraGateway {
  private readonly target: WeKnoraGateway;
  private readonly sink: TraceSink;
  private readonly reportOnly: boolean;
  private nextTenantId = 1;
  private nextUserId = 1;
  private nextKbId = 1;
  private nextDsId = 1;

  constructor(target: WeKnoraGateway, sink: TraceSink, reportOnly: boolean) {
    this.target = target;
    this.sink = sink;
    this.reportOnly = reportOnly;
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
    this.sink.info(`weknora.createTenant(${name})`);
    if (this.reportOnly) return { id: `tenant-${this.nextTenantId++}` };
    return this.target.createTenant(name);
  }

  async ensureUser(email: string, username: string): Promise<{ userId: string }> {
    this.sink.info(`weknora.ensureUser(${email})`);
    if (this.reportOnly) return { userId: `user-${this.nextUserId++}` };
    return this.target.ensureUser(email, username);
  }

  async addMember(
    tenantId: string,
    input: { email: string; role: "admin" | "viewer" },
  ): Promise<{ userId: string }> {
    this.sink.info(`weknora.addMember(${tenantId}, ${input.email}, ${input.role})`);
    if (this.reportOnly) return { userId: `user-${this.nextUserId++}` };
    return this.target.addMember(tenantId, input);
  }

  async removeMember(tenantId: string, userId: string): Promise<void> {
    this.sink.info(`weknora.removeMember(${tenantId}, ${userId})`);
    if (this.reportOnly) return;
    await this.target.removeMember(tenantId, userId);
  }

  async createKnowledgeBase(tenantId: string, name: string): Promise<{ id: string }> {
    this.sink.info(`weknora.createKnowledgeBase(${tenantId}, ${name})`);
    if (this.reportOnly) return { id: `kb-${this.nextKbId++}` };
    return this.target.createKnowledgeBase(tenantId, name);
  }

  async createDataSource(tenantId: string, input: WeKnoraDataSourceInput): Promise<{ id: string }> {
    this.sink.info(`weknora.createDataSource(${tenantId}, ${input.resourceIds.join(",")})`);
    if (this.reportOnly) return { id: `ds-${this.nextDsId++}` };
    return this.target.createDataSource(tenantId, input);
  }

  async putCredentials(
    tenantId: string,
    dataSourceId: string,
    credentials: Record<string, unknown>,
  ): Promise<void> {
    this.sink.info(`weknora.putCredentials(${tenantId}, ${dataSourceId})`);
    if (this.reportOnly) return;
    await this.target.putCredentials(tenantId, dataSourceId, credentials);
  }

  async triggerSync(tenantId: string, dataSourceId: string): Promise<void> {
    this.sink.info(`weknora.triggerSync(${tenantId}, ${dataSourceId})`);
    if (this.reportOnly) return;
    await this.target.triggerSync(tenantId, dataSourceId);
  }

  async pauseDataSource(tenantId: string, dataSourceId: string): Promise<void> {
    this.sink.info(`weknora.pauseDataSource(${tenantId}, ${dataSourceId})`);
    if (this.reportOnly) return;
    await this.target.pauseDataSource(tenantId, dataSourceId);
  }

  async resumeDataSource(tenantId: string, dataSourceId: string): Promise<void> {
    this.sink.info(`weknora.resumeDataSource(${tenantId}, ${dataSourceId})`);
    if (this.reportOnly) return;
    await this.target.resumeDataSource(tenantId, dataSourceId);
  }
}

export class TracedCanvasClient implements CanvasClient {
  private readonly target: CanvasClient;
  private readonly sink: TraceSink;
  private readonly reportOnly: boolean;

  constructor(target: CanvasClient, sink: TraceSink, reportOnly: boolean) {
    this.target = target;
    this.sink = sink;
    this.reportOnly = reportOnly;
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

  async refreshToken(refreshToken: string): Promise<CanvasRefreshResult> {
    this.sink.info("canvas.refreshToken(...)");
    if (this.reportOnly) return { accessToken: "dry-run-access" };
    return this.target.refreshToken(refreshToken);
  }

  async exchangeCode(code: string, redirectUri: string): Promise<CanvasRefreshResult> {
    this.sink.info("canvas.exchangeCode(...)");
    if (this.reportOnly) return { accessToken: "dry-run-access", refreshToken: "dry-run-refresh" };
    return this.target.exchangeCode(code, redirectUri);
  }
}

/**
 * Wrap the daemon dependencies so every side effect is traced: repository
 * reads at debug, writes and WeKnora and Canvas side effects at info. With
 * reportOnly (a dry run) the writes are skipped and synthetic ids returned
 * so the calling pipeline walks the full trace without touching anything;
 * reads always pass through so the trace reflects the real state.
 */
export function traceDeps(deps: DaemonDeps, sink: TraceSink, reportOnly: boolean): DaemonDeps {
  return {
    grants: new TracedGrantsRepository(deps.grants, sink, reportOnly),
    courseTeachers: new TracedCourseTeachersRepository(deps.courseTeachers, sink, reportOnly),
    tokens: new TracedTokensRepository(deps.tokens, sink, reportOnly),
    enrollments: new TracedEnrollmentsRepository(deps.enrollments, sink, reportOnly),
    rosterLog: new TracedRosterSyncLogRepository(deps.rosterLog, sink, reportOnly),
    dlq: new TracedDlqRepository(deps.dlq, sink, reportOnly),
    vault: deps.vault,
    weknora: new TracedWeKnoraGateway(deps.weknora, sink, reportOnly),
    canvas: new TracedCanvasClient(deps.canvas, sink, reportOnly),
  };
}
