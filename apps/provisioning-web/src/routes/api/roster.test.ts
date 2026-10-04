import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  resolveSession: vi.fn(),
  requireAdmin: vi.fn(),
  authorized: vi.fn(),
  read: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({
  resolvePortalSession: fixture.resolveSession,
  portalAuthRequiredResponse: () => new Response(null, { status: 401 }),
}));
vi.mock("@/server/auth/admin", () => ({ requireAdmin: fixture.requireAdmin }));
vi.mock("@/server/db/portal-repositories", () => ({
  hasActiveTeacherAuthorization: fixture.authorized,
  readRosterSnapshot: fixture.read,
  PortalAdminRepository: class {
    audit = fixture.audit;
  },
}));

import { GET as adminRoster } from "./admin/courses/[courseId]/roster";
import { GET as teacherRoster } from "./courses/[courseId]/roster";

const identity = { id: "session", canvasUserId: "7", email: "teacher@example.edu" };
const snapshot = {
  courseId: 3,
  activeCount: 2,
  leftCount: 1,
  lastSuccessfulSyncAt: "2026-08-21T00:00:00.000Z",
  latestSyncStatus: "success",
  latestError: null,
  members: [{ email: "student@example.edu", sisId: "S1", status: "active" }],
  page: 1,
  pageSize: 25,
  total: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  fixture.resolveSession.mockResolvedValue(identity);
  fixture.requireAdmin.mockResolvedValue(identity);
  fixture.authorized.mockResolvedValue(true);
  fixture.read.mockResolvedValue(snapshot);
});

describe("Roster Snapshot routes", () => {
  it("allows only an active Authorized Teacher Admin", async () => {
    const request = new Request(
      "https://portal.test/api/courses/3/roster?status=left&search=S1&page=2",
    );
    const response = await teacherRoster({ request, params: { courseId: "3" } });

    expect(response.status).toBe(200);
    expect(fixture.authorized).toHaveBeenCalledWith(3, "teacher@example.edu");
    expect(fixture.read).toHaveBeenCalledWith(3, {
      status: "left",
      search: "S1",
      page: 2,
      pageSize: 25,
    });

    fixture.authorized.mockResolvedValue(false);
    expect((await teacherRoster({ request, params: { courseId: "3" } })).status).toBe(403);
  });

  it.each([
    "partial",
    "failed",
  ])("retains %s status but does not send internal errors to teachers", async (latestSyncStatus) => {
    const latestError = "internal provider diagnostic";
    fixture.read.mockResolvedValue({ ...snapshot, latestSyncStatus, latestError });
    const request = new Request("https://portal.test/api/courses/3/roster");
    const teacher = await teacherRoster({ request, params: { courseId: "3" } });
    expect(await teacher.json()).toEqual({ ...snapshot, latestSyncStatus, latestError: null });
    const admin = await adminRoster({ request, params: { courseId: "3" } });
    expect(await admin.json()).toEqual({ ...snapshot, latestSyncStatus, latestError });
  });

  it("rejects missing sessions before reading roster data", async () => {
    fixture.resolveSession.mockResolvedValue(null);
    const response = await teacherRoster({
      request: new Request("https://portal.test/api/courses/3/roster"),
      params: { courseId: "3" },
    });
    expect(response.status).toBe(401);
    expect(fixture.read).not.toHaveBeenCalled();
  });

  it("audits an administrator view without search terms or student data", async () => {
    const request = new Request(
      "https://portal.test/api/admin/courses/3/roster?status=active&search=private&page=4",
    );
    const response = await adminRoster({ request, params: { courseId: "3" } });

    expect(response.status).toBe(200);
    expect(fixture.audit).toHaveBeenCalledWith(identity, "roster.view", "course", "3", {
      status: "active",
      page: 4,
    });
    expect(JSON.stringify(fixture.audit.mock.calls)).not.toContain("private");
    expect(JSON.stringify(fixture.audit.mock.calls)).not.toContain("student@example.edu");
  });

  it.each([
    401, 403,
  ])("returns the admin %s refusal without reading or auditing the roster", async (status) => {
    const refusal = new Response("refused", { status });
    fixture.requireAdmin.mockRejectedValue(refusal);
    expect(
      await adminRoster({
        request: new Request("https://portal.test/api/admin/courses/3/roster"),
        params: { courseId: "3" },
      }),
    ).toBe(refusal);
    expect(fixture.read).not.toHaveBeenCalled();
    expect(fixture.audit).not.toHaveBeenCalled();
  });

  it("rejects invalid course and query values", async () => {
    const badCourse = new Request("https://portal.test/api/courses/nope/roster");
    const badQuery = new Request("https://portal.test/api/courses/3/roster?status=unknown");
    expect((await teacherRoster({ request: badCourse, params: { courseId: "nope" } })).status).toBe(
      400,
    );
    expect((await teacherRoster({ request: badQuery, params: { courseId: "3" } })).status).toBe(
      400,
    );
  });
});
