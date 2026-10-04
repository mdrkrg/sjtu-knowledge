import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listCourses: vi.fn(),
  detail: vi.fn(),
}));

vi.mock("@/server/auth/admin", () => ({ requireAdmin: fixture.requireAdmin }));
vi.mock("@/server/db/portal-repositories", () => ({
  PortalAdminRepository: class {
    listCourses = fixture.listCourses;
    detail = fixture.detail;
  },
}));

import { GET } from "./courses";
import { GET as detail } from "./courses/[courseId]";

const page = { courses: [], page: 2, pageSize: 25, total: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  fixture.requireAdmin.mockResolvedValue({
    id: "session",
    canvasUserId: "7",
    email: "admin@example.edu",
  });
  fixture.listCourses.mockResolvedValue(page);
});

describe("admin course list route", () => {
  it("passes the filter and page through and returns the paginated payload", async () => {
    const request = new Request(
      "https://portal.test/api/admin/courses?status=active&term=2026&page=2",
    );

    const response = await GET({ request });

    expect(response.status).toBe(200);
    expect(fixture.listCourses).toHaveBeenCalledWith({ status: "active", term: "2026" }, 2);
    expect(await response.json()).toEqual(page);
  });

  it.each([
    401, 403,
  ])("returns the %s auth response rather than throwing it to the runtime", async (status) => {
    const refusal = new Response("refused", {
      status,
      headers: { "Set-Cookie": "provisioning_session=; Max-Age=0" },
    });
    fixture.requireAdmin.mockRejectedValue(refusal);
    const request = new Request("https://portal.test/api/admin/courses/3");
    expect(await GET({ request })).toBe(refusal);
    expect(await detail({ request, params: { courseId: "3" } })).toBe(refusal);
    expect(fixture.listCourses).not.toHaveBeenCalled();
    expect(fixture.detail).not.toHaveBeenCalled();
  });

  it("does not convert unexpected authentication failures into success", async () => {
    const error = new Error("database unavailable");
    fixture.requireAdmin.mockRejectedValue(error);
    const request = new Request("https://portal.test/api/admin/courses/3");
    await expect(GET({ request })).rejects.toBe(error);
    await expect(detail({ request, params: { courseId: "3" } })).rejects.toBe(error);
  });

  it("rejects invalid detail ids without reading the repository", async () => {
    const response = await detail({
      request: new Request("https://portal.test/api/admin/courses/bad"),
      params: { courseId: "bad" },
    });
    expect(response.status).toBe(400);
    expect(fixture.detail).not.toHaveBeenCalled();
  });

  it("rejects a non-positive page", async () => {
    const request = new Request("https://portal.test/api/admin/courses?page=0");

    const response = await GET({ request });

    expect(response.status).toBe(400);
    expect(fixture.listCourses).not.toHaveBeenCalled();
  });
});
