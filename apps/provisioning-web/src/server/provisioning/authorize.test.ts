import { describe, expect, it, vi } from "vitest";
import { type AuthorizationStore, authorizeCourses } from "./authorize";

function store(overrides: Partial<AuthorizationStore> = {}): AuthorizationStore {
  return {
    transact: (work) => work(),
    getGrantForUpdate: vi.fn().mockResolvedValue(null),
    saveToken: vi.fn().mockResolvedValue(undefined),
    insertGrant: vi.fn().mockResolvedValue(undefined),
    addCourseTeacher: vi.fn().mockResolvedValue(undefined),
    applyLocalTransition: vi
      .fn()
      .mockResolvedValue({ courseId: 42, plan: { kind: "requeue" as const } }),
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

const authorizedAt = new Date("2026-08-20T00:00:00Z");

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
      authorizedAt,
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
    // A brand-new grant is already in the daemon's queue: no transition to apply.
    expect(target.applyLocalTransition).not.toHaveBeenCalled();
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
      authorizedAt,
    });
    expect(target.insertGrant).not.toHaveBeenCalled();
    expect(target.addCourseTeacher).toHaveBeenCalledWith(
      expect.objectContaining({ teacherEmail: "alice@sjtu.edu.cn", status: "pending" }),
    );
  });

  it("applies a restore transition for a reauthorizing course and audits it", async () => {
    const applyLocalTransition = vi
      .fn()
      .mockResolvedValue({ courseId: 42, plan: { kind: "restore" as const } });
    const appendAudit = vi.fn().mockResolvedValue(undefined);
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "reauthorize",
      }),
      applyLocalTransition,
      appendAudit,
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: null,
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt,
      portalIdentity: {
        sessionId: "session-1",
        canvasUserId: "canvas-alice",
        email: "alice@sjtu.edu.cn",
      },
    });
    expect(applyLocalTransition).toHaveBeenCalledWith(42, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: null,
      requestedAt: authorizedAt,
    });
    expect(appendAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "course.provisioning.restore",
        metadata: { previousStatus: "reauthorize", plan: "restore" },
      }),
    );
  });

  it("applies a requeue transition for a failed provisioning and audits it", async () => {
    const applyLocalTransition = vi
      .fn()
      .mockResolvedValue({ courseId: 42, plan: { kind: "requeue" as const } });
    const appendAudit = vi.fn().mockResolvedValue(undefined);
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "error",
      }),
      applyLocalTransition,
      appendAudit,
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: null,
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt,
      portalIdentity: {
        sessionId: "session-1",
        canvasUserId: "canvas-alice",
        email: "alice@sjtu.edu.cn",
      },
    });
    expect(applyLocalTransition).toHaveBeenCalledWith(42, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: null,
      requestedAt: authorizedAt,
    });
    expect(appendAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "course.provisioning.requeue",
        metadata: { previousStatus: "error", plan: "requeue" },
      }),
    );
  });

  it("rebuilds a purged course and hands primary to the authorizer", async () => {
    const applyLocalTransition = vi
      .fn()
      .mockResolvedValue({ courseId: 42, plan: { kind: "rebuild" as const } });
    const appendAudit = vi.fn().mockResolvedValue(undefined);
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "purged",
      }),
      applyLocalTransition,
      appendAudit,
    });
    await authorizeCourses(target, {
      teacherEmail: "bob@sjtu.edu.cn",
      teacherSisUserId: "1002",
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt,
      portalIdentity: {
        sessionId: "session-1",
        canvasUserId: "canvas-bob",
        email: "bob@sjtu.edu.cn",
      },
    });
    // The transition carries the actor: core hands primary over on apply.
    expect(applyLocalTransition).toHaveBeenCalledWith(42, {
      teacherEmail: "bob@sjtu.edu.cn",
      teacherSisUserId: "1002",
      requestedAt: authorizedAt,
    });
    expect(target.addCourseTeacher).toHaveBeenCalledWith(
      expect.objectContaining({ teacherEmail: "bob@sjtu.edu.cn", status: "pending" }),
    );
    expect(appendAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "course.provisioning.reprovision",
        metadata: { previousStatus: "purged", plan: "rebuild" },
      }),
    );
  });

  it("carries the consent sis id on the transition", async () => {
    const applyLocalTransition = vi
      .fn()
      .mockResolvedValue({ courseId: 42, plan: { kind: "requeue" as const } });
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "error",
      }),
      applyLocalTransition,
    });
    await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: "1001",
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt,
    });
    expect(applyLocalTransition).toHaveBeenCalledWith(42, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: "1001",
      requestedAt: authorizedAt,
    });
  });

  it("reports a re-authorization an in-flight deletion could not apply", async () => {
    const applyLocalTransition = vi
      .fn()
      .mockResolvedValue({ courseId: 42, plan: { kind: "defer" as const } });
    const appendAudit = vi.fn().mockResolvedValue(undefined);
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "deleting",
      }),
      applyLocalTransition,
      appendAudit,
    });

    const result = await authorizeCourses(target, {
      teacherEmail: "alice@sjtu.edu.cn",
      teacherSisUserId: "1001",
      credential,
      courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
      policyVersion: "2026-08",
      authorizedAt,
      portalIdentity: {
        sessionId: "session-1",
        canvasUserId: "canvas-alice",
        email: "alice@sjtu.edu.cn",
      },
    });

    // The caller has to report that nothing was applied; a success message
    // would be a lie. The consent and the credential are still committed.
    expect(result).toEqual({ deferred: true });
    expect(target.saveConsent).toHaveBeenCalled();
    expect(appendAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "course.provisioning.reauthorization_deferred",
        metadata: { previousStatus: "deleting" },
      }),
    );
  });

  it("fails loudly when the grant moved on meanwhile", async () => {
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "purged",
      }),
      applyLocalTransition: vi.fn().mockResolvedValue(null),
    });
    await expect(
      authorizeCourses(target, {
        teacherEmail: "alice@sjtu.edu.cn",
        teacherSisUserId: null,
        credential,
        courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
        policyVersion: "2026-08",
        authorizedAt,
      }),
    ).rejects.toThrow("Course authorization changed");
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
      authorizedAt,
    });

    expect(getGrantForUpdate.mock.calls.map((call) => call[0])).toEqual([7, 13, 42]);
    expect(target.insertGrant).toHaveBeenCalledTimes(3);
  });

  it("audits nothing for a repeated active authorization", async () => {
    // A no-op is a credential refresh, not a state change: it stays out of
    // the audit history.
    const applyLocalTransition = vi
      .fn()
      .mockResolvedValue({ courseId: 42, plan: { kind: "noop" as const } });
    const appendAudit = vi.fn().mockResolvedValue(undefined);
    const target = store({
      getGrantForUpdate: vi.fn().mockResolvedValue({
        courseId: 42,
        activeSyncTeacherEmail: "alice@sjtu.edu.cn",
        status: "active",
      }),
      applyLocalTransition,
      appendAudit,
    });
    await expect(
      authorizeCourses(target, {
        teacherEmail: "alice@sjtu.edu.cn",
        teacherSisUserId: null,
        credential: null,
        courses: [{ id: 42, name: "Data Structures", code: "CS101", termId: null, termName: null }],
        policyVersion: "2026-08",
        authorizedAt,
        portalIdentity: {
          sessionId: "session-1",
          canvasUserId: "canvas-alice",
          email: "alice@sjtu.edu.cn",
        },
      }),
    ).resolves.toEqual({ deferred: false });
    expect(target.insertGrant).not.toHaveBeenCalled();
    expect(target.saveConsent).toHaveBeenCalledOnce();
    expect(applyLocalTransition).toHaveBeenCalledOnce();
    expect(appendAudit).not.toHaveBeenCalled();
  });
});
