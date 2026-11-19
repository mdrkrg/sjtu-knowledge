import { CanvasApiError } from "@sjtu-knowledge/provisioning-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  listTeacherCourses: vi.fn(),
  refreshCanvasCredential: vi.fn(),
}));
vi.mock("../db/portal-repositories", () => ({
  listTeacherCourses: fixture.listTeacherCourses,
}));
vi.mock(import("@/server/canvas/client"), async (importOriginal) => ({
  ...(await importOriginal()),
  refreshCanvasCredential: fixture.refreshCanvasCredential,
}));

import { buildTeacherCourseCenter } from "./course-center";

const durable = {
  source: "durable" as const,
  encryptedAccessToken: "original-ciphertext",
  accessToken: "durable",
  refreshToken: "refresh",
  expiresAt: null,
  transactionId: null,
};
const temporary = {
  ...durable,
  source: "temporary" as const,
  accessToken: "temporary",
  transactionId: "oauth",
};

beforeEach(() => {
  vi.clearAllMocks();
  fixture.refreshCanvasCredential.mockRejectedValue(
    new CanvasApiError("refresh rejected", 400, "invalid_grant"),
  );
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
  it("keeps local courses visible when Canvas rejects the credential", async () => {
    const center = await buildTeacherCourseCenter(
      "teacher@example.edu",
      { durable, temporary: null, authorizationTransactionId: null },
      vi.fn().mockRejectedValue(new CanvasApiError("rejected", 401)),
    );
    expect(center.canvasConnection).toBe("expired");
    expect(center.courses).toEqual([
      expect.objectContaining({ courseId: 3, canvasVisible: false, provisioningStatus: "error" }),
    ]);
  });

  it.each([
    new DOMException("timed out", "TimeoutError"),
    new CanvasApiError("Forbidden", 403),
  ])("keeps local courses and does not try another credential on $message", async (error) => {
    const loadCanvasCourses = vi.fn().mockRejectedValue(error);
    const center = await buildTeacherCourseCenter(
      "teacher@example.edu",
      { durable, temporary, authorizationTransactionId: temporary.transactionId },
      loadCanvasCourses,
    );
    expect(center.canvasConnection).toBe("unavailable");
    expect(center.courses).toEqual([
      expect.objectContaining({ courseId: 3, canvasVisible: false }),
    ]);
    expect(loadCanvasCourses).toHaveBeenCalledExactlyOnceWith(durable.accessToken);
  });

  it.each([
    new CanvasApiError("refresh rejected with 401", 401, "invalid_client"),
    new CanvasApiError("refresh rejected with 401", 401, null),
    new CanvasApiError("refresh rejected with 400", 400, null),
    new CanvasApiError("refresh rejected with 503", 503, null),
  ])("reports unavailable without falling back when Canvas returns $message", async (error) => {
    fixture.refreshCanvasCredential.mockRejectedValue(error);
    const loadCanvasCourses = vi.fn().mockRejectedValue(new CanvasApiError("rejected", 401));
    const center = await buildTeacherCourseCenter(
      "teacher@example.edu",
      { durable, temporary, authorizationTransactionId: temporary.transactionId },
      loadCanvasCourses,
    );
    expect(center.canvasConnection).toBe("unavailable");
    expect(center.courses).toEqual([
      expect.objectContaining({ courseId: 3, canvasVisible: false }),
    ]);
    expect(fixture.refreshCanvasCredential).toHaveBeenCalledExactlyOnceWith(durable.refreshToken);
    expect(loadCanvasCourses).toHaveBeenCalledExactlyOnceWith(durable.accessToken);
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
