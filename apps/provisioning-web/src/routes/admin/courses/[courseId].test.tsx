import { MetaProvider } from "@solidjs/meta";
import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminCourseDetail from "./[courseId]/index";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubDetail(
  dlq: Array<Record<string, unknown>>,
  grant: Record<string, unknown> | null = null,
): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        grant,
        teachers: [],
        roster: [],
        content: [],
        dlq,
      }),
    ),
  );
}

describe("AdminCourseDetail dlq section", () => {
  it("shows the sanitized error and the park disposition of every entry", async () => {
    stubDetail([
      {
        id: 1,
        operation: "trigger_sync",
        error: "retry cap reached: canvas unreachable",
        retries: 10,
        nextRetryAt: "2027-01-01T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: 2,
        operation: "nope",
        error: "unreplayable: no handler for operation nope",
        retries: 0,
        nextRetryAt: "2027-01-01T00:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: 3,
        operation: "add_member",
        error: "boom",
        retries: 1,
        nextRetryAt: "2026-01-01T01:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: 4,
        operation: "add_member",
        error: null,
        retries: 0,
        nextRetryAt: "2026-01-01T00:30:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ]);

    render(() => (
      <MetaProvider>
        <MemoryRouter>
          <Route path="*" component={() => <AdminCourseDetail params={{ courseId: "101" }} />} />
        </MemoryRouter>
      </MetaProvider>
    ));

    expect(await screen.findByText("retry cap reached: canvas unreachable")).toBeTruthy();
    expect(screen.getByText("重试预算耗尽")).toBeTruthy();
    expect(screen.getByText("不可重放")).toBeTruthy();
    expect(screen.getByText("退避重试中")).toBeTruthy();
    expect(screen.getByText("待重放")).toBeTruthy();
  });
});

describe("AdminCourseDetail management retries", () => {
  it("shows backing-off and exhausted converge operations on the grant", async () => {
    stubDetail([], {
      status: "active",
      courseName: "Course 101",
      courseCode: "CS101",
      lastSyncError: null,
      tenantId: "t1",
      kbId: "kb1",
      dsId: "ds1",
      syncPauseAttempts: 2,
      syncPauseNextRetryAt: "2026-01-01T01:00:00.000Z",
      syncPauseExhaustedAt: null,
      syncPauseLastError: "temporary",
      syncRequestAttempts: 0,
      syncRequestNextRetryAt: null,
      syncRequestExhaustedAt: null,
      syncRequestLastError: null,
      credentialPushAttempts: 0,
      credentialPushNextRetryAt: null,
      credentialPushExhaustedAt: null,
      credentialPushLastError: null,
      deleteAttempts: 5,
      deleteNextRetryAt: null,
      deleteExhaustedAt: "2026-01-01T00:00:00.000Z",
      deleteLastError: "permanent",
    });

    render(() => (
      <MetaProvider>
        <MemoryRouter>
          <Route path="*" component={() => <AdminCourseDetail params={{ courseId: "101" }} />} />
        </MemoryRouter>
      </MetaProvider>
    ));

    expect(await screen.findByText("管理操作重试（只读）")).toBeTruthy();
    expect(screen.getByText("暂停数据源")).toBeTruthy();
    expect(screen.getByText("退避重试中")).toBeTruthy();
    expect(screen.getByText("删除工作区")).toBeTruthy();
    expect(screen.getByText("已耗尽，需人工")).toBeTruthy();
  });
});

describe("AdminCourseDetail navigation", () => {
  it("fetches the new course when route params change without remounting", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      Response.json({
        grant: null,
        teachers: [],
        roster: [],
        content: [],
        dlq: [{ id: 1, operation: "trigger_sync", error: url, retries: 0 }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const [courseId, setCourseId] = createSignal("101");
    render(() => (
      <MetaProvider>
        <MemoryRouter>
          <Route
            path="*"
            component={() => (
              <AdminCourseDetail
                params={{
                  get courseId() {
                    return courseId();
                  },
                }}
              />
            )}
          />
        </MemoryRouter>
      </MetaProvider>
    ));
    expect(await screen.findByText("/api/admin/courses/101")).toBeTruthy();
    setCourseId("102");
    expect(await screen.findByText("/api/admin/courses/102")).toBeTruthy();
    expect(screen.queryByText("/api/admin/courses/101")).toBeNull();
  });
});

describe("AdminCourseDetail load failures", () => {
  const renderDetail = () =>
    render(() => (
      <MetaProvider>
        <MemoryRouter>
          <Route path="*" component={() => <AdminCourseDetail params={{ courseId: "101" }} />} />
        </MemoryRouter>
      </MetaProvider>
    ));

  it("renders the refusal instead of failing the page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "AUTH_REQUIRED" }, { status: 401 })),
    );

    renderDetail();

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("无法加载课程诊断")).toBeTruthy();
    expect(screen.getByText("登录已失效。请回到 Canvas 重新进入供给门户。")).toBeTruthy();
    expect(screen.getByRole("button", { name: /重试/ })).toBeTruthy();
  });

  it("names a course the portal does not know instead of showing an empty page", async () => {
    // The endpoint never answers 404: an unknown courseId comes back as an
    // empty record with 200, which used to render as an awaiting-provisioning
    // page for a course that does not exist.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ grant: null, teachers: [], roster: [], content: [], dlq: [] }),
      ),
    );

    renderDetail();

    expect(await screen.findByText(/门户中没有这门课程/)).toBeTruthy();
    expect(screen.queryByText("无记录")).toBeNull();
  });

  it("reports an administrator outside the whitelist as such", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Administrator access required", { status: 403 })),
    );

    renderDetail();

    expect(await screen.findByText("当前 Canvas 邮箱没有管理员权限。")).toBeTruthy();
  });

  it("reports a transport failure without a dead retry", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValue(
        Response.json({
          grant: null,
          teachers: [
            {
              teacherEmail: "teacher@sjtu.edu.cn",
              status: "active",
              revokeAttempts: 0,
              revokeNextRetryAt: null,
              revokeExhaustedAt: null,
              revokeLastError: null,
            },
          ],
          roster: [],
          content: [],
          dlq: [],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    renderDetail();

    expect(await screen.findByText(/网络异常/)).toBeTruthy();

    screen.getByRole("button", { name: /重试/ }).click();

    expect(await screen.findByText("教师授权")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
