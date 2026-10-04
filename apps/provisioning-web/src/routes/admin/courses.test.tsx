import { MetaProvider } from "@solidjs/meta";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminCourses from "./courses/index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderPage = () =>
  render(() => (
    <MetaProvider>
      <AdminCourses />
    </MetaProvider>
  ));

const courseSummary = (courseId: number) => ({
  courseId,
  courseName: `课程 ${courseId}`,
  courseCode: `C${courseId}`,
  status: "active",
  termName: null,
  activeStudents: 0,
  leftStudents: 0,
  lastSyncError: null,
  syncPausedAt: null,
  syncPausedBy: null,
  syncPauseReason: null,
  activeTeacherCount: 0,
  tenantId: "t1",
  kbId: "kb1",
  dsId: "ds1",
});

describe("AdminCourses", () => {
  it("loads courses in the browser and renders an empty result", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ courses: [], page: 1, pageSize: 25, total: 0 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    renderPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/courses?page=1"));
    expect(await screen.findByText("暂无本地课程。")).toBeTruthy();
  });

  it("shows authorization failures instead of a blank page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Administrator access required", { status: 403 })),
    );

    renderPage();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "当前 Canvas 邮箱没有管理员权限",
    );
  });

  it("pages through the course list", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const page = new URL(String(input), "https://portal.test").searchParams.get("page");
      return Response.json({
        courses: [courseSummary(page === "2" ? 26 : 1)],
        page: Number(page),
        pageSize: 25,
        total: 26,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderPage();

    expect(await screen.findByText("课程 1")).toBeTruthy();
    const pagination = screen.getByRole("navigation", { name: "课程分页" });
    expect(pagination.textContent).toContain("第 1 / 2 页，共 26 门");

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));

    expect(await screen.findByText("课程 26")).toBeTruthy();
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toBe("/api/admin/courses?page=2");
    expect(screen.getByRole("button", { name: "下一页" }).hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "上一页" }));

    expect(await screen.findByText("课程 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "上一页" }).hasAttribute("disabled")).toBe(true);
  });

  it("reports a failed sync control as a failure with its reason", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        return Response.json({ error: "INVALID_COURSE_STATE" }, { status: 422 });
      }
      return Response.json({
        courses: [courseSummary(1)],
        page: 1,
        pageSize: 25,
        total: 1,
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();

    (await screen.findByRole("button", { name: "暂停同步" })).click();

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("课程当前状态不允许这项操作"),
    );
  });

  it("still confirms a successful sync control change as information", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return Response.json({ ok: true });
      return Response.json({
        courses: [courseSummary(1)],
        page: 1,
        pageSize: 25,
        total: 1,
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPage();

    (await screen.findByRole("button", { name: "暂停同步" })).click();

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("同步控制已更新"));
    expect(screen.getByRole("status").className).toContain("alert--info");
  });
});
