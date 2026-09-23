import { describe, expect, it, vi } from "vitest";
import { type AuthorizationStore, authorizeCourses } from "./authorize";

function store(overrides: Partial<AuthorizationStore> = {}): AuthorizationStore {
  return {
    transact: (work) => work(),
    getGrantForUpdate: vi.fn().mockResolvedValue(null),
    saveToken: vi.fn().mockResolvedValue(undefined),
    insertGrant: vi.fn().mockResolvedValue(undefined),
    addCourseTeacher: vi.fn().mockResolvedValue(undefined),
    restorePrimary: vi.fn().mockResolvedValue(true),
    setActiveSyncTeacherSisUserId: vi.fn().mockResolvedValue(true),
    resetFailedProvisioning: vi.fn().mockResolvedValue(undefined),
    appendAudit: vi.fn().mockResolvedValue(undefined),
    saveConsent: vi.fn().mockResolvedValue(undefined),
    completeAuthorizationSession: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

const credential = {
  accessToken: "access",
  refreshToken: "refresh",
  expiresAt: new Date("2026-08-20T01:00:00Z"),
};

describe("teacher course authorization transaction", () => {
  it("creates a pending course authorization for a new course", async () => {
    const target = store();
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: "1001",
      credential,
      courses: [
        { id: 42, name: "Data Structures", code: "CS101", termId: "2026", termName: "Fall" },
      ],
      policyVersion: "2026-08",
      authorizedAt: new Date("2026-08-20T00:00:00Z"),
    });
    expect(target.insertGrant).toHaveBeenCalledWith(
      expect.objectContaining({ courseId: 42, status: "pending" }),
    );
    expect(target.addCourseTeacher).toHaveBeenCalledWith(
      expect.objectContaining({ teacherEmail: "alice@sjtu.edu.cn", status: "pending" }),
    );
    expect(target.insertGrant).toHaveBeenCalledWith(
      expect.objectContaining({ courseName: "Data Structures", courseCode: "CS101" }),
    );
  });

  it("adds a second teacher authorization without replacing the active sync teacher", async () => {
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "bob@sjtu.edu.cn",
        status: "active",
      }),
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: "1001",
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt: new Date("2026-08-20T00:00:00Z"),
    });
    expect(target.insertGrant).not.toHaveBeenCalled();
    expect(target.addCourseTeacher).toHaveBeenCalledWith(
      expect.objectContaining({ teacherEmail: "alice@sjtu.edu.cn", status: "pending" }),
    );
  });

  it("restores the active sync teacher from reauthorization", async () => {
    const restorePrimary = vi.fn().mockResolvedValue(true);
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "reauthorize",
      }),
      restorePrimary,
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: null,
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt: new Date("2026-08-20T00:00:00Z"),
    });
    expect(restorePrimary).toHaveBeenCalledWith(42, "alice@sjtu.edu.cn");
  });

  it("requeues a course whose provisioning failed and audits it", async () => {
    const resetFailedProvisioning = vi.fn().mockResolvedValue(undefined);
    const appendAudit = vi.fn().mockResolvedValue(undefined);
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "error",
      }),
      resetFailedProvisioning,
      appendAudit,
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: null,
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt: new Date("2026-08-20T00:00:00Z"),
      portalIdentity: {
        sessionId: "session-1",
        canvasUserId: "canvas-alice",
        email: "alice@sjtu.edu.cn",
      },
    });
    expect(resetFailedProvisioning).toHaveBeenCalledWith(42, "alice@sjtu.edu.cn");
    expect(target.restorePrimary).not.toHaveBeenCalled();
    expect(appendAudit).toHaveBeenCalledWith({
      actor: { canvasUserId: "canvas-alice", email: "alice@sjtu.edu.cn" },
      action: "course.provisioning.requeue",
      courseId: 42,
      metadata: {},
    });
  });

  it("backs the primary teacher's sis id onto an existing grant", async () => {
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "active",
      }),
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: "1001",
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt: new Date("2026-08-20T00:00:00Z"),
    });
    expect(target.setActiveSyncTeacherSisUserId).toHaveBeenCalledWith(
      42,
      "alice@sjtu.edu.cn",
      "1001",
    );
  });

  it("does not backfill a co-teacher's sis id onto the primary grant", async () => {
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "bob@sjtu.edu.cn",
        status: "active",
      }),
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: "1001",
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt: new Date("2026-08-20T00:00:00Z"),
    });
    expect(target.setActiveSyncTeacherSisUserId).not.toHaveBeenCalled();
  });

  it("leaves an existing grant untouched when consent captured no sis id", async () => {
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "active",
      }),
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: null,
      credential: null,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt: new Date("2026-08-20T00:00:00Z"),
    });
    expect(target.setActiveSyncTeacherSisUserId).not.toHaveBeenCalled();
  });

  it("acquires grant row locks in ascending course id order", async () => {
    const getGrantForUpdate = vi.fn().mockResolvedValue(null);
    const target = store({ getGrantForUpdate });

    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: "1001",
      credential,
      courses: [
        { id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null },
        { id: 7, name: "Algorithms", code: "CS201", termId: null, termName: null },
        { id: 13, name: "Databases", code: "CS301", termId: null, termName: null },
      ],
      policyVersion: "2026-08",
      authorizedAt: new Date("2026-08-20T00:00:00Z"),
    });

    expect(getGrantForUpdate.mock.calls.map((call) => call[0])).toEqual([7, 13, 42]);
    expect(target.insertGrant).toHaveBeenCalledTimes(3);
  });

  it("treats a repeated active authorization as idempotent", async () => {
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "active",
      }),
    });
    await expect(
      authorizeCourses(target, {
        teacherEmail: "alice@sjtu.edu.cn",
        teacherSisUserId: null,
        credential: null,
        courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
        policyVersion: "2026-08",
        authorizedAt: new Date("2026-08-20T00:00:00Z"),
      }),
    ).resolves.toBeUndefined();
    expect(target.addCourseTeacher).not.toHaveBeenCalled();
    expect(target.saveConsent).toHaveBeenCalledOnce();
  });
});
