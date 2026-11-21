import type {
  ContentSyncLogRepository,
  ContentSyncStatus,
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
import type { CanvasClient, CanvasRefreshResult } from "../canvas.ts";
import type { DaemonDeps } from "../deps.ts";
import type { WeKnoraGateway } from "../weknora.ts";

/**
 * Where operation traces go: repository reads at debug, every side effect
 * (repository writes, WeKnora mutations, Canvas credential exchanges) at
 * info. A dry run feeds this with a sink that only collects info lines.
 */
export interface TraceSink {
  debug(line: string): void;
  info(line: string): void;
}

/** How one traced method is logged and whether it can short-circuit. */
interface TracedCall {
  level: "debug" | "info";
  format(args: readonly unknown[]): string;
  /** Only for a report-only run: the value returned instead of calling through. */
  synthetic?(args: readonly unknown[]): unknown;
}

function arg<T>(args: readonly unknown[], index: number): T {
  return args[index] as T;
}

/**
 * Wrap one backend so every traced method is logged and, in a report-only
 * run, skipped. Untraced methods pass through untouched; debug traces log
 * reads without short-circuiting so a dry run still walks the real state.
 */
function traced<T extends object>(
  target: T,
  sink: TraceSink,
  reportOnly: boolean,
  calls: Readonly<Record<string, TracedCall>>,
): T {
  return new Proxy(target, {
    get(target, prop, receiver) {
      const original = Reflect.get(target, prop, receiver);
      if (typeof original !== "function") return original;
      const call = calls[prop as string];
      if (call === undefined) return original;
      return (...args: unknown[]): unknown => {
        if (call.level === "debug") {
          sink.debug(call.format(args));
          return Reflect.apply(original, target, args);
        }
        sink.info(call.format(args));
        if (reportOnly) return call.synthetic?.(args);
        return Reflect.apply(original, target, args);
      };
    },
  });
}

function tracedRepositories(
  deps: DaemonDeps,
  sink: TraceSink,
  reportOnly: boolean,
): Pick<
  DaemonDeps,
  "grants" | "courseTeachers" | "tokens" | "enrollments" | "rosterLog" | "contentSyncLog" | "dlq"
> {
  const grants: GrantsRepository = traced(deps.grants, sink, reportOnly, {
    claimPending: {
      level: "debug",
      format: (args) => `grants.claimPending(${arg<number>(args, 0)})`,
    },
    claimById: {
      level: "debug",
      format: (args) => `grants.claimById(${arg<number>(args, 0)})`,
    },
    getByCourseId: {
      level: "debug",
      format: (args) => `grants.getByCourseId(${arg<number>(args, 0)})`,
    },
    claimActiveForSweep: {
      level: "debug",
      format: (args) => `grants.claimActiveForSweep(${arg<number>(args, 0)})`,
    },
    claimActiveForManagement: {
      level: "debug",
      format: (args) => `grants.claimActiveForManagement(${arg<number>(args, 0)})`,
    },
    claimDeleting: {
      level: "debug",
      format: (args) => `grants.claimDeleting(${arg<number>(args, 0)})`,
    },
    claimDueSyncRequests: {
      level: "debug",
      format: (args) => `grants.claimDueSyncRequests(${arg<number>(args, 0)})`,
    },
    claimDueCredentialPushes: {
      level: "debug",
      format: (args) => `grants.claimDueCredentialPushes(${arg<number>(args, 0)})`,
    },
    listByActiveSyncTeacher: {
      level: "debug",
      format: (args) => `grants.listByActiveSyncTeacher(${arg<string>(args, 0)})`,
    },
    update: {
      level: "info",
      format: (args) => {
        const grant = arg<Grant>(args, 0);
        return `grants.update(course ${grant.courseId} -> ${grant.status})`;
      },
    },
    backfillActiveSyncTeacherSisUserId: {
      level: "info",
      format: (args) => {
        const courseId = arg<number>(args, 0);
        const teacherEmail = arg<string>(args, 1);
        return `grants.backfillActiveSyncTeacherSisUserId(course ${courseId}, ${teacherEmail})`;
      },
    },
    releaseClaim: {
      level: "info",
      format: (args) => `grants.releaseClaim(${arg<number>(args, 0)})`,
    },
    recordOperationFailure: {
      level: "info",
      format: (args) => {
        const courseId = arg<number>(args, 0);
        const operation = arg<string>(args, 1);
        return `grants.recordOperationFailure(course ${courseId}, ${operation})`;
      },
    },
    clearCredentialPushRetry: {
      level: "info",
      format: (args) => `grants.clearCredentialPushRetry(course ${arg<number>(args, 0)})`,
    },
    markCredentialPushPending: {
      level: "info",
      format: (args) => {
        const courseId = arg<number>(args, 0);
        const error = arg<string>(args, 1);
        return `grants.markCredentialPushPending(course ${courseId}): ${error}`;
      },
    },
  });
  const courseTeachers: CourseTeachersRepository = traced(deps.courseTeachers, sink, reportOnly, {
    listPendingByCourse: {
      level: "debug",
      format: (args) => `courseTeachers.listPendingByCourse(${arg<number>(args, 0)})`,
    },
    recordRevokeFailure: {
      level: "info",
      format: (args) => {
        const courseId = arg<number>(args, 0);
        const teacherEmail = arg<string>(args, 1);
        return `courseTeachers.recordRevokeFailure(course ${courseId}, ${teacherEmail})`;
      },
    },
    resolveRevocationsForCourse: {
      level: "info",
      format: (args) =>
        `courseTeachers.resolveRevocationsForCourse(course ${arg<number>(args, 0)})`,
    },
    updateStatus: {
      level: "info",
      format: (args) => {
        const courseId = arg<number>(args, 0);
        const teacherEmail = arg<string>(args, 1);
        const status = arg<string>(args, 2);
        return `courseTeachers.updateStatus(course ${courseId}, ${teacherEmail} -> ${status})`;
      },
    },
    upsert: {
      level: "info",
      format: (args) => {
        const teacher = arg<CourseTeacher>(args, 0);
        return `courseTeachers.upsert(course ${teacher.courseId}, ${teacher.teacherEmail}, ${teacher.status})`;
      },
    },
  });
  const tokens: TokensRepository = traced(deps.tokens, sink, reportOnly, {
    get: {
      level: "debug",
      format: (args) => `tokens.get(${arg<string>(args, 0)})`,
    },
    save: {
      level: "info",
      format: (args) => `tokens.save(${arg<TeacherToken>(args, 0).teacherEmail})`,
    },
    deleteInactiveOlderThan: {
      level: "info",
      format: (args) => `tokens.deleteInactiveOlderThan(${arg<Date>(args, 0).toISOString()})`,
      synthetic: () => 0,
    },
  });
  const enrollments: EnrollmentsRepository = traced(deps.enrollments, sink, reportOnly, {
    listByCourse: {
      level: "debug",
      format: (args) => `enrollments.listByCourse(${arg<number>(args, 0)})`,
    },
    upsert: {
      level: "info",
      format: (args) => {
        const enrollment = arg<Enrollment>(args, 0);
        return `enrollments.upsert(course ${enrollment.courseId}, ${enrollment.studentSisUserId} -> ${enrollment.status})`;
      },
    },
    markLeftForCourse: {
      level: "info",
      format: (args) => `enrollments.markLeftForCourse(${arg<number>(args, 0)})`,
    },
    deleteLeftOlderThan: {
      level: "info",
      format: (args) => `enrollments.deleteLeftOlderThan(${arg<Date>(args, 0).toISOString()})`,
      synthetic: () => 0,
    },
  });
  const rosterLog: RosterSyncLogRepository = traced(deps.rosterLog, sink, reportOnly, {
    append: {
      level: "info",
      format: (args) =>
        `rosterLog.append(course ${arg<number>(args, 0)}, ${arg<RosterSyncStatus>(args, 1)})`,
    },
    deleteOlderThan: {
      level: "info",
      format: (args) => `rosterLog.deleteOlderThan(${arg<Date>(args, 0).toISOString()})`,
      synthetic: () => 0,
    },
  });
  const contentSyncLog: ContentSyncLogRepository = traced(deps.contentSyncLog, sink, reportOnly, {
    append: {
      level: "info",
      format: (args) =>
        `contentSyncLog.append(course ${arg<number>(args, 0)}, ${arg<ContentSyncStatus>(args, 1)})`,
    },
    deleteOlderThan: {
      level: "info",
      format: (args) => `contentSyncLog.deleteOlderThan(${arg<Date>(args, 0).toISOString()})`,
      synthetic: () => 0,
    },
  });
  const dlq: DlqRepository = traced(deps.dlq, sink, reportOnly, {
    enqueue: {
      level: "info",
      format: (args) => {
        const entry = arg<{ courseId: number; operation: string }>(args, 0);
        return `dlq.enqueue(course ${entry.courseId}, ${entry.operation})`;
      },
      synthetic: (args) => {
        const entry = arg<DlqEntry>(args, 0);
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
      },
    },
    claimDue: {
      level: "debug",
      format: (args) => `dlq.claimDue(${arg<number>(args, 0)})`,
    },
    findById: {
      level: "debug",
      format: (args) => `dlq.findById(${arg<number>(args, 0)})`,
    },
    markSucceeded: {
      level: "info",
      format: (args) => `dlq.markSucceeded(${arg<number>(args, 0)})`,
    },
    markFailed: {
      level: "info",
      format: (args) => {
        const id = arg<number>(args, 0);
        const error = arg<string>(args, 1);
        const nextRetryAt = arg<Date>(args, 2);
        return `dlq.markFailed(${id}): ${error}, retry at ${nextRetryAt.toISOString()}`;
      },
    },
    markParked: {
      level: "info",
      format: (args) => {
        const id = arg<number>(args, 0);
        const error = arg<string>(args, 1);
        const nextRetryAt = arg<Date>(args, 2);
        return `dlq.markParked(${id}): ${error}, parked until ${nextRetryAt.toISOString()}`;
      },
    },
    deleteByCourse: {
      level: "info",
      format: (args) => {
        const courseId = arg<number>(args, 0);
        const operations = arg<readonly string[]>(args, 1);
        return `dlq.deleteByCourse(course ${courseId}, ${operations.join(",")})`;
      },
      synthetic: () => 0,
    },
    deleteOlderThan: {
      level: "info",
      format: (args) => `dlq.deleteOlderThan(${arg<Date>(args, 0).toISOString()})`,
      synthetic: () => 0,
    },
  });
  return { grants, courseTeachers, tokens, enrollments, rosterLog, contentSyncLog, dlq };
}

function tracedWeKnora(
  target: WeKnoraGateway,
  sink: TraceSink,
  reportOnly: boolean,
): WeKnoraGateway {
  let nextTenantId = 1;
  let nextUserId = 1;
  let nextKbId = 1;
  let nextDsId = 1;
  return traced(target, sink, reportOnly, {
    createTenant: {
      level: "info",
      format: (args) => `weknora.createTenant(${arg<{ name: string }>(args, 0).name})`,
      synthetic: () => ({ id: `tenant-${nextTenantId++}` }),
    },
    findTenantByExternalId: {
      level: "debug",
      format: (args) => `weknora.findTenantByExternalId(${arg<string>(args, 0)})`,
    },
    ensureUser: {
      level: "info",
      format: (args) => `weknora.ensureUser(${arg<string>(args, 0)})`,
      synthetic: () => ({ userId: `user-${nextUserId++}` }),
    },
    addMember: {
      level: "info",
      format: (args) => {
        const input = arg<{ email: string; role: string }>(args, 1);
        return `weknora.addMember(${arg<string>(args, 0)}, ${input.email}, ${input.role})`;
      },
      synthetic: () => ({ userId: `user-${nextUserId++}` }),
    },
    removeMember: {
      level: "info",
      format: (args) => `weknora.removeMember(${arg<string>(args, 0)}, ${arg<string>(args, 1)})`,
    },
    createKnowledgeBase: {
      level: "info",
      format: (args) =>
        `weknora.createKnowledgeBase(${arg<string>(args, 0)}, ${arg<{ name: string }>(args, 1).name})`,
      synthetic: () => ({ id: `kb-${nextKbId++}` }),
    },
    findKnowledgeBaseByExternalId: {
      level: "debug",
      format: (args) =>
        `weknora.findKnowledgeBaseByExternalId(${arg<string>(args, 0)}, ${arg<string>(args, 1)})`,
    },
    createDataSource: {
      level: "info",
      format: (args) => {
        const input = arg<{ resourceIds: string[] }>(args, 1);
        return `weknora.createDataSource(${arg<string>(args, 0)}, ${input.resourceIds.join(",")})`;
      },
      synthetic: () => ({ id: `ds-${nextDsId++}` }),
    },
    findDataSourceByExternalId: {
      level: "debug",
      format: (args) =>
        `weknora.findDataSourceByExternalId(${arg<string>(args, 0)}, ${arg<string>(args, 1)}, ${arg<string>(args, 2)})`,
    },
    putCredentials: {
      level: "info",
      format: (args) => `weknora.putCredentials(${arg<string>(args, 0)}, ${arg<string>(args, 1)})`,
    },
    clearCredentials: {
      level: "info",
      format: (args) =>
        `weknora.clearCredentials(${arg<string>(args, 0)}, ${arg<string>(args, 1)})`,
    },
    triggerSync: {
      level: "info",
      format: (args) => `weknora.triggerSync(${arg<string>(args, 0)}, ${arg<string>(args, 1)})`,
    },
    pauseDataSource: {
      level: "info",
      format: (args) => `weknora.pauseDataSource(${arg<string>(args, 0)}, ${arg<string>(args, 1)})`,
    },
    resumeDataSource: {
      level: "info",
      format: (args) =>
        `weknora.resumeDataSource(${arg<string>(args, 0)}, ${arg<string>(args, 1)})`,
    },
  });
}

function tracedCanvas(target: CanvasClient, sink: TraceSink, reportOnly: boolean): CanvasClient {
  return traced(target, sink, reportOnly, {
    refreshToken: {
      level: "info",
      format: () => "canvas.refreshToken(...)",
      synthetic: () => ({ accessToken: "dry-run-access" }) satisfies CanvasRefreshResult,
    },
    exchangeCode: {
      level: "info",
      format: () => "canvas.exchangeCode(...)",
      synthetic: () =>
        ({
          accessToken: "dry-run-access",
          refreshToken: "dry-run-refresh",
        }) satisfies CanvasRefreshResult,
    },
  });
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
    ...tracedRepositories(deps, sink, reportOnly),
    vault: deps.vault,
    weknora: tracedWeKnora(deps.weknora, sink, reportOnly),
    canvas: tracedCanvas(deps.canvas, sink, reportOnly),
  };
}
