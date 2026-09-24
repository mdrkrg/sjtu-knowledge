import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  resolveSession: vi.fn(),
  manage: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({
  resolvePortalSession: fixture.resolveSession,
  portalAuthRequiredResponse: () => new Response(null, { status: 401 }),
}));
vi.mock("@/server/provisioning/course-management-store", () => ({
  PostgresCourseManagementStore: class {},
}));
vi.mock("@/server/provisioning/course-management", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/provisioning/course-management")>();
  return { ...actual, manageCourse: fixture.manage };
});
vi.mock("@/server/logger", async () => {
  const { mockPortalLogger } = await import("@/server/test-support/logger");
  return mockPortalLogger();
});

import { CourseManagementError } from "@/server/provisioning/course-management";
import { lastLog } from "@/server/test-support/logger";
import { POST } from "./[courseId]/manage";

const identity = { id: "session", canvasUserId: "7", email: "teacher@example.edu" };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_PUBLIC_ORIGIN = "http://localhost";
  fixture.resolveSession.mockResolvedValue(identity);
});

function manageRequest(courseId: string, body: unknown): Parameters<typeof POST>[0] {
  return {
    request: new Request("http://localhost/api/courses/42/manage", {
      method: "POST",
      headers: { origin: "http://localhost" },
      body: JSON.stringify(body),
    }),
    params: { courseId },
  };
}

describe("Course manage route", () => {
  it("serializes the student impact into the deletion confirmation response", async () => {
    fixture.manage.mockRejectedValue(
      new CourseManagementError("DELETION_CONFIRMATION_REQUIRED", { activeStudentCount: 24 }),
    );

    const response = await POST(
      manageRequest("42", { action: "revoke", confirmDeletion: undefined }),
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "DELETION_CONFIRMATION_REQUIRED",
      activeStudentCount: 24,
    });
    expect(lastLog("info")).toMatchObject({
      event: "course.command_rejected",
      fields: { action: "revoke", course_id: 42, error: "DELETION_CONFIRMATION_REQUIRED" },
    });
  });

  it("passes the confirmed deletion intent through to the command", async () => {
    fixture.manage.mockResolvedValue({ outcome: "deleting", deletesWorkspace: true });

    const response = await POST(manageRequest("42", { action: "revoke", confirmDeletion: true }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: "deleting", deletesWorkspace: true });
    expect(fixture.manage).toHaveBeenCalledWith(
      expect.anything(),
      { kind: "teacher", canvasUserId: "7", email: "teacher@example.edu" },
      { type: "revoke", courseId: 42, confirmDeletion: true },
    );
  });

  it("returns a logged 500 when the command fails unexpectedly", async () => {
    fixture.manage.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(manageRequest("42", { action: "pause" }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "INTERNAL_ERROR" });
    expect(lastLog("error")?.event).toBe("course.command_failed");
  });

  it("returns a logged 500 when the session lookup fails", async () => {
    fixture.resolveSession.mockRejectedValue(new Error("database unavailable"));

    const response = await POST(manageRequest("42", { action: "pause" }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "INTERNAL_ERROR" });
    expect(lastLog("error")?.event).toBe("course.command_failed");
  });

  it("propagates the thrown 401 response when the session is missing", async () => {
    fixture.resolveSession.mockResolvedValue(null);

    await expect(POST(manageRequest("42", { action: "pause" }))).rejects.toBeInstanceOf(Response);
  });
});
