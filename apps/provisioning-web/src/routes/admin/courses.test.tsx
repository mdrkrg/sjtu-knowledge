import { MetaProvider } from "@solidjs/meta";
import { MemoryRouter, Route } from "@solidjs/router";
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
      <MemoryRouter>
        <Route path="*" component={AdminCourses} />
      </MemoryRouter>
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
  });

  it("does not claim a transport failure left the sync control unchanged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "POST") throw new TypeError("network down");
        return Response.json({ courses: [courseSummary(1)], page: 1, pageSize: 25, total: 1 });
      }),
    );
    renderPage();
    (await screen.findByRole("button", { name: "暂停同步" })).click();
    expect(await screen.findByText(/未能确认这项操作的结果/)).toBeTruthy();
    expect(screen.queryByText(/同步控制没有更新/)).toBeNull();
    expect(screen.getByRole("button", { name: "暂停同步" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps a confirmed action separate from a failed refresh and allows retry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ courses: [courseSummary(1)], page: 1, pageSize: 25, total: 1 }),
      )
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({
          courses: [{ ...courseSummary(1), syncPausedAt: "2026-01-01T00:00:00Z" }],
          page: 1,
          pageSize: 25,
          total: 1,
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    (await screen.findByRole("button", { name: "暂停同步" })).click();
    expect(await screen.findByText("无法加载供给状态，请稍后重试。")).toBeTruthy();
    expect(screen.getByText("同步控制已更新。")).toBeTruthy();
    screen.getByRole("button", { name: "重试" }).click();
    expect(await screen.findByRole("button", { name: "恢复同步" })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("ignores an older refresh failure after a newer refresh succeeds", async () => {
    let rejectOlder!: (error: Error) => void;
    let resolveNewer!: (response: Response) => void;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ courses: [courseSummary(1)], page: 1, pageSize: 25, total: 1 }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_resolve, reject) => {
            rejectOlder = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveNewer = resolve;
          }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    await screen.findByText("课程 1");
    fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    resolveNewer(Response.json({ courses: [courseSummary(2)], page: 1, pageSize: 25, total: 1 }));
    await screen.findByText("课程 2");
    rejectOlder(new TypeError("old request failed"));
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("课程 2")).toBeTruthy();
  });

  it("reports a retired course's archive reason as state, not as a pending failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          courses: [
            {
              ...courseSummary(1),
              status: "archived",
              lastSyncError: "course not available: completed",
            },
          ],
          page: 1,
          pageSize: 25,
          total: 1,
        }),
      ),
    );
    renderPage();

    // The sync control badge and the archive reason both say 已归档 now.
    expect(await screen.findAllByText("已归档")).toHaveLength(2);
    expect(screen.queryByText("待处理失败")).toBeNull();
    const alert = screen.getByRole("status");
    expect(alert.textContent).toContain("course not available: completed");
  });

  it("never reads a retired grant's missing pause marker as a live switch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          courses: [
            courseSummary(1),
            { ...courseSummary(2), status: "purged" },
            { ...courseSummary(3), status: "archived" },
          ],
          page: 1,
          pageSize: 25,
          total: 3,
        }),
      ),
    );
    renderPage();

    // An active grant keeps describing its switch.
    expect(await screen.findByText("已启用")).toBeTruthy();
    // A purged and an archived grant have no pause marker, which is not a
    // running switch; the lifecycle decides, not the marker.
    expect(screen.getByText("未启用")).toBeTruthy();
    expect(screen.getByText("已归档")).toBeTruthy();
  });
});
