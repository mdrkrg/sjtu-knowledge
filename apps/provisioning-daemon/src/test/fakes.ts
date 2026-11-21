import type {
  CourseTeacher,
  DlqEntry,
  Enrollment,
  Grant,
  TeacherToken,
} from "@sjtu-knowledge/provisioning-core";
import type { ManagementRetryPolicy } from "../course-management.ts";
import type { DaemonDeps } from "../deps.ts";
import { syncScheduleForCourse } from "../pipeline/provision.ts";
import {
  type CallRecord,
  InMemoryCanvasClient,
  InMemoryContentSyncLogRepository,
  InMemoryCourseTeachersRepository,
  InMemoryDlqRepository,
  InMemoryEnrollmentsRepository,
  InMemoryGrantsRepository,
  InMemoryRosterSyncLogRepository,
  InMemoryTokensRepository,
  InMemoryVault,
  InMemoryWeKnoraGateway,
} from "../server/memory.ts";
import type { WeKnoraDataSourceInput } from "../weknora.ts";

let nextId = 1;

export type { CallRecord };

/** Deps whose backends are the concrete in-memory types, so tests can inspect them. */
export interface TestDeps extends DaemonDeps {
  grants: InMemoryGrantsRepository;
  courseTeachers: InMemoryCourseTeachersRepository;
  tokens: InMemoryTokensRepository;
  enrollments: InMemoryEnrollmentsRepository;
  rosterLog: InMemoryRosterSyncLogRepository;
  contentSyncLog: InMemoryContentSyncLogRepository;
  dlq: InMemoryDlqRepository;
  vault: InMemoryVault;
  weknora: InMemoryWeKnoraGateway;
  canvas: InMemoryCanvasClient;
}

export function makeDeps(overrides: Partial<TestDeps> = {}): TestDeps {
  const { grants, courseTeachers, tokens, ...rest } = overrides;
  const finalGrants = grants ?? new InMemoryGrantsRepository();
  const finalCourseTeachers = courseTeachers ?? new InMemoryCourseTeachersRepository();
  return {
    grants: finalGrants,
    courseTeachers: finalCourseTeachers,
    tokens:
      tokens ??
      new InMemoryTokensRepository({ grants: finalGrants, courseTeachers: finalCourseTeachers }),
    enrollments: new InMemoryEnrollmentsRepository(),
    contentSyncLog: new InMemoryContentSyncLogRepository(),
    rosterLog: new InMemoryRosterSyncLogRepository(),
    dlq: new InMemoryDlqRepository(),
    vault: new InMemoryVault(),
    weknora: new InMemoryWeKnoraGateway(),
    canvas: new InMemoryCanvasClient(),
    ...rest,
  };
}

export function makeGrant(overrides: Partial<Grant> = {}): Grant {
  return {
    courseId: 101,
    activeSyncTeacherEmail: "teacher@sjtu.edu.cn",
    activeSyncTeacherSisUserId: "1001",
    status: "pending",
    tenantId: null,
    kbId: null,
    dsId: null,
    ltiContextId: null,
    lastSyncError: null,
    courseName: "Course 101",
    courseCode: "CS101",
    sisCourseId: null,
    termId: null,
    termName: null,
    syncPausedAt: null,
    syncPauseAppliedAt: null,
    syncPausedBy: null,
    syncPauseReason: null,
    syncRequestedAt: null,
    syncPauseAttempts: 0,
    syncPauseNextRetryAt: null,
    syncPauseLastError: null,
    syncPauseExhaustedAt: null,
    syncRequestAttempts: 0,
    syncRequestNextRetryAt: null,
    syncRequestLastError: null,
    syncRequestExhaustedAt: null,
    credentialPushAttempts: 0,
    credentialPushNextRetryAt: null,
    credentialPushLastError: null,
    credentialPushExhaustedAt: null,
    deleteAttempts: 0,
    deleteNextRetryAt: null,
    deleteLastError: null,
    deleteExhaustedAt: null,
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
    status: "pending",
    authorizedAt: new Date(0),
    revokedAt: null,
    revokeAttempts: 0,
    revokeNextRetryAt: null,
    revokeLastError: null,
    revokeExhaustedAt: null,
    updatedAt: new Date(0),
    ...overrides,
  };
}

/** Zero-delay retry policy so tests drive converge loops without waiting. */
export function makeRetryPolicy(
  overrides: Partial<ManagementRetryPolicy> = {},
): ManagementRetryPolicy {
  return { maxAttempts: 5, baseBackoffMs: 0, maxBackoffMs: 0, ...overrides };
}

/** Canvas datasource input matching the one the provisioning pipeline creates. */
export function makeCanvasDataSourceInput(
  courseId: number,
  knowledgeBaseId: string,
): WeKnoraDataSourceInput {
  return {
    type: "canvas",
    externalId: `canvas:${courseId}:ds`,
    name: `course-${courseId}`,
    knowledgeBaseId,
    resourceIds: [`course:${courseId}`],
    syncSchedule: syncScheduleForCourse(courseId),
    syncMode: "incremental",
    syncDeletions: true,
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
    studentSisUserId: "2001",
    studentEmail: "student@sjtu.edu.cn",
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
