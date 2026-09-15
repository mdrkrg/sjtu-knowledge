import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ listTeacherCourses: vi.fn() }));
vi.mock("../db/portal-repositories", () => ({
  listTeacherCourses: fixture.listTeacherCourses,
}));

import { buildTeacherCourseCenter } from "./course-center";

const durable = {
  source: "durable" as const,
  accessToken: "durable",
  refreshToken: "refresh",
  expiresAt: null,
  transactionId: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  fixture.listTeacherCourses.mockResolvedValue([
    {
      courseId: 3,
      courseName: "Local Course",
      courseCode: "LOCAL3",
      termId: "2025",
      termName: "2025 Autumn",
      authorizationStatus: "active",
      authorizationUpdatedAt: new Date("2026-08-20T01:00:00Z"),
      status: "error",
      updatedAt: new Date("2026-08-20T02:00:00Z"),
      tenantId: "tenant-3",
      kbId: null,
      dsId: null,
      contentSyncStatus: null,
      contentSyncCompletedAt: null,
      rosterSyncStatus: "failed",
      rosterSyncCompletedAt: new Date("2026-08-20T03:00:00Z"),
      syncPausedAt: null,
      syncPausedBy: null,
      syncPauseReason: null,
    },
  ]);
});

describe("Teacher Course Center", () => {
  it("keeps local courses visible when Canvas credentials fail", async () => {
    const center = await buildTeacherCourseCenter(
      "teacher@example.edu",
      { durable, temporary: null, authorizationTransactionId: null },
      vi.fn().mockRejectedValue(new Error("expired")),
    );
    expect(center.canvasConnection).toBe("expired");
    expect(center.courses).toEqual([
      expect.objectContaining({ courseId: 3, canvasVisible: false, provisioningStatus: "error" }),
    ]);
  });

  it("reports a first-time connection when the teacher has no credential", async () => {
    const loadCanvasCourses = vi.fn();
    const center = await buildTeacherCourseCenter(
      "teacher@example.edu",
      { durable: null, temporary: null, authorizationTransactionId: null },
      loadCanvasCourses,
    );
    expect(center.canvasConnection).toBe("none");
    expect(loadCanvasCourses).not.toHaveBeenCalled();
  });

  it("unions visible Canvas courses with local state without merging sync meanings", async () => {
    const center = await buildTeacherCourseCenter(
      "teacher@example.edu",
      { durable, temporary: null, authorizationTransactionId: null },
      vi.fn().mockResolvedValue([
        {
          id: 4,
          name: "Canvas Course",
          code: "CANVAS4",
          workflowState: "available",
          termId: "2026",
          termName: "2026 Autumn",
        },
      ]),
    );
    expect(center.canvasConnection).toBe("available");
    expect(center.courses.map((course) => course.courseId)).toEqual([4, 3]);
    expect(center.courses[1]).toMatchObject({
      contentSyncStatus: null,
      rosterSyncStatus: "failed",
    });
  });
});
