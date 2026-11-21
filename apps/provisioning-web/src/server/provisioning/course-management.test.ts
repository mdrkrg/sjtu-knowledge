import {
  type CourseTeacher,
  clearedDeleteRetry,
  clearedPauseRetry,
  clearedSyncRequestRetry,
  type Grant,
} from "@sjtu-knowledge/provisioning-core";
import { describe, expect, it } from "vitest";
import {
  type CourseManagementActor,
  type CourseManagementStore,
  manageCourse,
} from "./course-management";

const NOW = new Date("2026-08-20T12:00:00Z");

function grant(overrides: Partial<Grant> = {}): Grant {
  return {
    courseId: 42,
    activeSyncTeacherEmail: "alice@sjtu.edu.cn",
    activeSyncTeacherSisUserId: "1001",
    status: "active",
    tenantId: "tenant-42",
    kbId: "kb-42",
    dsId: "ds-42",
    ltiContextId: null,
    lastSyncError: null,
    courseName: "Course 42",
    courseCode: "CS42",
    sisCourseId: null,
    termId: "2026",
    termName: "Fall",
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

function teacher(email: string, authorizedAt: Date): CourseTeacher {
  return {
    courseId: 42,
    teacherEmail: email,
    status: "active",
    authorizedAt,
    revokedAt: null,
    revokeAttempts: 0,
    revokeNextRetryAt: null,
    revokeLastError: null,
    revokeExhaustedAt: null,
    updatedAt: authorizedAt,
  };
}

class MemoryStore implements CourseManagementStore {
  currentGrant = grant();
  teachers = [teacher("alice@sjtu.edu.cn", new Date("2026-01-01T00:00:00Z"))];
  audits: { action: string; metadata: Record<string, unknown> }[] = [];
  activeStudents = 12;

  async transact<T>(work: () => Promise<T>): Promise<T> {
    return work();
  }

  async getGrantForUpdate(courseId: number): Promise<Grant | null> {
    return courseId === this.currentGrant.courseId ? this.currentGrant : null;
  }

  async listTeachersForUpdate(): Promise<CourseTeacher[]> {
    return this.teachers;
  }

  // The double mirrors `GrantsRepository`'s named transitions with the shared
  // `cleared*Retry()` mappings; the exact field sets are locked by the core
  // contract tests, and these tests lock which transition `manageCourse`
  // raises and when.

  async requestPause(
    _courseId: number,
    input: { pausedBy: string; reason: string | null; at: Date },
  ): Promise<boolean> {
    if (this.currentGrant.status !== "active" || this.currentGrant.syncPausedAt !== null) {
      return false;
    }
    this.currentGrant = {
      ...this.currentGrant,
      syncPausedAt: input.at,
      syncPauseAppliedAt: null,
      syncPausedBy: input.pausedBy,
      syncPauseReason: input.reason,
      ...clearedPauseRetry(),
      updatedAt: input.at,
    };
    return true;
  }

  async requestResume(_courseId: number, at: Date): Promise<boolean> {
    if (this.currentGrant.status !== "active" || this.currentGrant.syncPausedAt === null) {
      return false;
    }
    this.currentGrant = {
      ...this.currentGrant,
      syncPausedAt: null,
      syncPauseAppliedAt: null,
      syncPausedBy: null,
      syncPauseReason: null,
      syncRequestedAt: this.currentGrant.syncRequestedAt ?? at,
      ...clearedPauseRetry(),
      ...clearedSyncRequestRetry(),
      updatedAt: at,
    };
    return true;
  }

  async requestSync(_courseId: number, at: Date): Promise<boolean> {
    if (this.currentGrant.status !== "active" || this.currentGrant.syncPausedAt !== null) {
      return false;
    }
    this.currentGrant = {
      ...this.currentGrant,
      syncRequestedAt: at,
      ...clearedSyncRequestRetry(),
      updatedAt: at,
    };
    return true;
  }

  async applyRevocationDemand(
    _courseId: number,
    input: { replacementEmail: string | null; at: Date },
  ): Promise<boolean> {
    const status = this.currentGrant.status;
    if (status === "deleting" || status === "delete_error" || status === "purged") return false;
    this.currentGrant =
      input.replacementEmail === null
        ? {
            ...this.currentGrant,
            status: "deleting",
            ...clearedDeleteRetry(),
            updatedAt: input.at,
          }
        : {
            ...this.currentGrant,
            activeSyncTeacherEmail: input.replacementEmail,
            activeSyncTeacherSisUserId: null,
            syncRequestedAt: this.currentGrant.syncRequestedAt ?? input.at,
            ...clearedDeleteRetry(),
            updatedAt: input.at,
          };
    return true;
  }

  async saveTeacher(next: CourseTeacher): Promise<void> {
    this.teachers = this.teachers.map((row) =>
      row.teacherEmail === next.teacherEmail ? next : row,
    );
  }

  async countActiveStudents(): Promise<number> {
    return this.activeStudents;
  }

  async appendAudit(input: { action: string; metadata: Record<string, unknown> }): Promise<void> {
    this.audits.push(input);
  }
}

const alice: CourseManagementActor = {
  kind: "teacher",
  canvasUserId: "canvas-alice",
  email: "alice@sjtu.edu.cn",
};
const admin: CourseManagementActor = {
  kind: "admin",
  canvasUserId: "canvas-admin",
  email: "admin@sjtu.edu.cn",
};

describe("course management", () => {
  it("lets teachers and administrators operate the same idempotent pause flag", async () => {
    const store = new MemoryStore();

    expect(
      await manageCourse(store, alice, {
        type: "pause",
        courseId: 42,
        reason: "Reviewing materials",
        now: NOW,
      }),
    ).toEqual({ outcome: "paused" });
    expect(store.currentGrant.syncPausedAt).toEqual(NOW);
    expect(store.currentGrant.syncPausedBy).toBe("alice@sjtu.edu.cn");

    expect(await manageCourse(store, admin, { type: "pause", courseId: 42, now: NOW })).toEqual({
      outcome: "unchanged",
    });
    expect(store.audits).toHaveLength(1);

    expect(await manageCourse(store, admin, { type: "resume", courseId: 42, now: NOW })).toEqual({
      outcome: "resumed",
    });
    expect(store.currentGrant.syncPausedAt).toBeNull();
    expect(store.currentGrant.syncRequestedAt).toEqual(NOW);
    expect(store.audits.map((entry) => entry.action)).toEqual([
      "course.sync.pause",
      "course.sync.resume",
    ]);
  });

  it("refuses a revocation while the deletion it would trigger is already running", async () => {
    const store = new MemoryStore();
    for (const status of ["deleting", "delete_error", "purged"] as const) {
      store.currentGrant = grant({ status });
      store.teachers = [teacher("alice@sjtu.edu.cn", new Date("2026-01-01T00:00:00Z"))];

      // The demand this command raises cannot be applied to a grant whose
      // workspace is on its way out, so it fails instead of half-writing: the
      // teacher row flips in the same transaction the rejection rolls back.
      await expect(
        manageCourse(store, alice, {
          type: "revoke",
          courseId: 42,
          confirmDeletion: true,
          now: NOW,
        }),
      ).rejects.toMatchObject({ code: "INVALID_COURSE_STATE" });
      expect(store.currentGrant.status).toBe(status);
    }
  });

  it("revokes one teacher and selects the earliest remaining authorization", async () => {
    const store = new MemoryStore();
    store.teachers.push(
      teacher("bob@sjtu.edu.cn", new Date("2026-02-01T00:00:00Z")),
      teacher("carol@sjtu.edu.cn", new Date("2026-03-01T00:00:00Z")),
    );

    expect(await manageCourse(store, alice, { type: "revoke", courseId: 42, now: NOW })).toEqual({
      outcome: "revoking_access",
      deletesWorkspace: false,
    });
    expect(store.currentGrant.activeSyncTeacherEmail).toBe("bob@sjtu.edu.cn");
    expect(store.currentGrant.syncRequestedAt).toEqual(NOW);
    expect(store.teachers[0]?.status).toBe("revoking");
  });

  it("requires explicit confirmation before the last authorization starts deletion", async () => {
    const store = new MemoryStore();

    await expect(
      manageCourse(store, alice, { type: "revoke", courseId: 42, now: NOW }),
    ).rejects.toMatchObject({
      code: "DELETION_CONFIRMATION_REQUIRED",
      details: { activeStudentCount: 12 },
    });

    expect(
      await manageCourse(store, alice, {
        type: "revoke",
        courseId: 42,
        confirmDeletion: true,
        now: NOW,
      }),
    ).toEqual({ outcome: "deleting", deletesWorkspace: true });
    expect(store.currentGrant.status).toBe("deleting");
  });

  it("rejects teacher management without an active authorization", async () => {
    const store = new MemoryStore();
    const stranger = { ...alice, email: "stranger@sjtu.edu.cn" };

    await expect(
      manageCourse(store, stranger, { type: "pause", courseId: 42, now: NOW }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("accepts a teacher content resync request without affecting roster state", async () => {
    const target = new MemoryStore();
    target.currentGrant.status = "active";
    const result = await manageCourse(target, alice, {
      type: "resync",
      courseId: 42,
      now: NOW,
    });
    expect(result).toEqual({ outcome: "resync_requested" });
    expect(target.currentGrant.syncRequestedAt).toEqual(NOW);
  });

  it("rejects resync for a grant that is not active", async () => {
    for (const status of ["pending", "error", "deleting", "delete_error"] as const) {
      const target = new MemoryStore();
      target.currentGrant.status = status;
      await expect(
        manageCourse(target, alice, { type: "resync", courseId: 42, now: NOW }),
      ).rejects.toMatchObject({ code: "INVALID_COURSE_STATE" });
      expect(target.currentGrant.syncRequestedAt).toBeNull();
    }
  });

  it("resets the pause and sync-demand retry budgets on new commands", async () => {
    const store = new MemoryStore();
    store.currentGrant = grant({
      syncPauseAttempts: 4,
      syncPauseExhaustedAt: new Date("2026-08-01T00:00:00Z"),
      syncPauseLastError: "permanent",
    });

    await manageCourse(store, alice, { type: "pause", courseId: 42, now: NOW });

    expect(store.currentGrant.syncPauseAttempts).toBe(0);
    expect(store.currentGrant.syncPauseExhaustedAt).toBeNull();
    expect(store.currentGrant.syncPauseLastError).toBeNull();

    store.currentGrant = grant({
      syncPausedAt: new Date("2026-08-01T00:00:00Z"),
      syncPauseAppliedAt: new Date("2026-08-01T00:00:00Z"),
      syncRequestAttempts: 4,
      syncRequestExhaustedAt: new Date("2026-08-02T00:00:00Z"),
    });

    await manageCourse(store, alice, { type: "resume", courseId: 42, now: NOW });

    expect(store.currentGrant.syncRequestAttempts).toBe(0);
    expect(store.currentGrant.syncRequestExhaustedAt).toBeNull();
  });

  it("resets the deletion retry budget when a new deletion is requested", async () => {
    const store = new MemoryStore();
    store.currentGrant = grant({
      deleteAttempts: 4,
      deleteExhaustedAt: new Date("2026-08-01T00:00:00Z"),
      deleteLastError: "permanent",
    });

    await manageCourse(store, alice, {
      type: "revoke",
      courseId: 42,
      confirmDeletion: true,
      now: NOW,
    });

    expect(store.currentGrant.status).toBe("deleting");
    expect(store.currentGrant.deleteAttempts).toBe(0);
    expect(store.currentGrant.deleteExhaustedAt).toBeNull();
    expect(store.currentGrant.deleteLastError).toBeNull();
  });
});
