import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listCourses: vi.fn(),
}));

vi.mock("@/server/auth/admin", () => ({ requireAdmin: fixture.requireAdmin }));
vi.mock("@/server/db/portal-repositories", () => ({
  PortalAdminRepository: class {
    listCourses = fixture.listCourses;
  },
}));

import { GET } from "./courses";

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

  it("rejects a non-positive page", async () => {
    const request = new Request("https://portal.test/api/admin/courses?page=0");

    const response = await GET({ request });

    expect(response.status).toBe(400);
    expect(fixture.listCourses).not.toHaveBeenCalled();
  });
});
