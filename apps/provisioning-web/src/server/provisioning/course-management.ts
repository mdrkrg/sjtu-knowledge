import {
  type CourseTeacher,
  clearedDeleteRetry,
  clearedPauseRetry,
  clearedSyncRequestRetry,
  type Grant,
} from "@sjtu-knowledge/provisioning-core";

export interface CourseManagementActor {
  kind: "teacher" | "admin";
  canvasUserId: string;
  email: string;
}

export type CourseManagementCommand =
  | { type: "pause"; courseId: number; reason?: string; now?: Date }
  | { type: "resume"; courseId: number; now?: Date }
  | { type: "resync"; courseId: number; now?: Date }
  | { type: "revoke"; courseId: number; confirmDeletion?: boolean; now?: Date };

export type CourseManagementResult =
  | { outcome: "paused" | "resumed" | "unchanged" }
  | { outcome: "revoking_access"; deletesWorkspace: false }
  | { outcome: "resync_requested" }
  | { outcome: "deleting"; deletesWorkspace: true };

export interface CourseManagementStore {
  transact<T>(work: () => Promise<T>): Promise<T>;
  getGrantForUpdate(courseId: number): Promise<Grant | null>;
  listTeachersForUpdate(courseId: number): Promise<CourseTeacher[]>;
  saveGrant(grant: Grant): Promise<void>;
  saveTeacher(teacher: CourseTeacher): Promise<void>;
  /** Active student enrollments for the deletion-impact warning. */
  countActiveStudents(courseId: number): Promise<number>;
  appendAudit(input: {
    actor: CourseManagementActor;
    action: string;
    courseId: number;
    metadata: Record<string, unknown>;
  }): Promise<void>;
}

export interface CourseManagementErrorDetails {
  activeStudentCount?: number;
}

export class CourseManagementError extends Error {
  constructor(
    readonly code:
      | "COURSE_NOT_FOUND"
      | "FORBIDDEN"
      | "INVALID_COURSE_STATE"
      | "DELETION_CONFIRMATION_REQUIRED",
    readonly details?: CourseManagementErrorDetails,
  ) {
    super(code);
  }
}

export async function manageCourse(
  store: CourseManagementStore,
  actor: CourseManagementActor,
  command: CourseManagementCommand,
): Promise<CourseManagementResult> {
  return store.transact(async () => {
    const grant = await store.getGrantForUpdate(command.courseId);
    if (!grant) throw new CourseManagementError("COURSE_NOT_FOUND");
    const teachers = await store.listTeachersForUpdate(command.courseId);
    const email = actor.email.trim().toLowerCase();
    const actorAuthorization = teachers.find(
      (teacher) => teacher.teacherEmail === email && teacher.status === "active",
    );
    if (actor.kind === "teacher" && !actorAuthorization) {
      throw new CourseManagementError("FORBIDDEN");
    }
    const now = command.now ?? new Date();
    if (command.type === "resync") {
      if (
        actor.kind !== "teacher" ||
        !actorAuthorization ||
        grant.syncPausedAt !== null ||
        grant.status !== "active"
      ) {
        throw new CourseManagementError("INVALID_COURSE_STATE");
      }
      await store.saveGrant({
        ...grant,
        syncRequestedAt: now,
        ...clearedSyncRequestRetry(),
        updatedAt: now,
      });
      await store.appendAudit({
        actor,
        action: "course.resync",
        courseId: grant.courseId,
        metadata: {},
      });
      return { outcome: "resync_requested" };
    }
    if (command.type === "revoke") {
      if (actor.kind !== "teacher" || !actorAuthorization) {
        throw new CourseManagementError("FORBIDDEN");
      }
      return revokeAuthorization(store, actor, command, grant, teachers, actorAuthorization, now);
    }
    if (grant.status !== "active") throw new CourseManagementError("INVALID_COURSE_STATE");
    return setPause(store, actor, command, grant, now);
  });
}

async function setPause(
  store: CourseManagementStore,
  actor: CourseManagementActor,
  command: Extract<CourseManagementCommand, { type: "pause" | "resume" }>,
  grant: Grant,
  now: Date,
): Promise<CourseManagementResult> {
  const paused = grant.syncPausedAt !== null;
  if ((command.type === "pause") === paused) return { outcome: "unchanged" };
  const next =
    command.type === "pause"
      ? {
          ...grant,
          syncPausedAt: now,
          syncPauseAppliedAt: null,
          syncPausedBy: actor.email,
          syncPauseReason: command.reason?.trim() || null,
          ...clearedPauseRetry(),
          updatedAt: now,
        }
      : {
          ...grant,
          syncPausedAt: null,
          syncPauseAppliedAt: null,
          syncPausedBy: null,
          syncPauseReason: null,
          syncRequestedAt: grant.syncRequestedAt ?? now,
          ...clearedPauseRetry(),
          ...clearedSyncRequestRetry(),
          updatedAt: now,
        };
  await store.saveGrant(next);
  await store.appendAudit({
    actor,
    action: command.type === "pause" ? "course.sync.pause" : "course.sync.resume",
    courseId: grant.courseId,
    metadata: command.type === "pause" ? { reason: next.syncPauseReason } : {},
  });
  return { outcome: command.type === "pause" ? "paused" : "resumed" };
}

async function revokeAuthorization(
  store: CourseManagementStore,
  actor: CourseManagementActor,
  command: Extract<CourseManagementCommand, { type: "revoke" }>,
  grant: Grant,
  teachers: CourseTeacher[],
  authorization: CourseTeacher,
  now: Date,
): Promise<CourseManagementResult> {
  const remaining = teachers
    .filter((teacher) => teacher.teacherEmail !== authorization.teacherEmail)
    .filter((teacher) => teacher.status === "active")
    .sort(
      (left, right) =>
        left.authorizedAt.getTime() - right.authorizedAt.getTime() ||
        left.teacherEmail.localeCompare(right.teacherEmail),
    );
  if (remaining.length === 0 && command.confirmDeletion !== true) {
    const activeStudentCount = await store.countActiveStudents(grant.courseId);
    throw new CourseManagementError("DELETION_CONFIRMATION_REQUIRED", { activeStudentCount });
  }
  await store.saveTeacher({ ...authorization, status: "revoking", updatedAt: now });
  const replacement = remaining[0];
  await store.saveGrant({
    ...grant,
    activeSyncTeacherEmail: replacement?.teacherEmail ?? grant.activeSyncTeacherEmail,
    activeSyncTeacherSisUserId: replacement ? null : grant.activeSyncTeacherSisUserId,
    status: replacement ? grant.status : "deleting",
    syncRequestedAt: replacement ? (grant.syncRequestedAt ?? now) : grant.syncRequestedAt,
    ...clearedDeleteRetry(),
    updatedAt: now,
  });
  const deletesWorkspace = replacement === undefined;
  await store.appendAudit({
    actor,
    action: "course.authorization.revoke",
    courseId: grant.courseId,
    metadata: {
      deletesWorkspace,
      replacementActiveSyncTeacher: replacement?.teacherEmail ?? null,
    },
  });
  return deletesWorkspace
    ? { outcome: "deleting", deletesWorkspace: true }
    : { outcome: "revoking_access", deletesWorkspace: false };
}
