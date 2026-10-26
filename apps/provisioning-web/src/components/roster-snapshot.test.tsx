import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RosterSnapshotResponse } from "@/shared/roster";
import { RosterSnapshotView } from "./roster-snapshot";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const snapshot = (overrides: Partial<RosterSnapshotResponse> = {}): RosterSnapshotResponse => ({
  courseId: 42,
  course: { name: "测试课程", code: "TEST 101" },
  activeCount: 2,
  leftCount: 1,
  lastSuccessfulSyncAt: "2026-08-20T10:00:00.000Z",
  latestSyncStatus: "success",
  latestError: null,
  members: [
    { email: "active@example.edu", sisId: "S100", status: "active" },
    { email: null, sisId: "S101", status: "active" },
  ],
  page: 1,
  pageSize: 2,
  total: 3,
  ...overrides,
});

const renderView = () =>
  render(() => (
    <MemoryRouter>
      <Route
        path="*"
        component={() => (
          <RosterSnapshotView
            endpoint="/api/courses/42/roster"
            title="测试课程成员快照"
            backHref="/courses"
          />
        )}
      />
    </MemoryRouter>
  ));

describe("RosterSnapshotView", () => {
  it("names the course once the snapshot loads instead of showing only its id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(snapshot())),
    );
    renderView();

    expect(await screen.findByRole("heading", { name: "测试课程" })).toBeTruthy();
    expect(screen.getByText(/TEST 101/)).toBeTruthy();
    expect(screen.queryByText("测试课程成员快照")).toBeNull();
  });

  it("keeps the generic heading when the portal has no course record", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(snapshot({ course: null }))),
    );
    renderView();

    expect(await screen.findByRole("heading", { name: "测试课程成员快照" })).toBeTruthy();
  });

  it("starts with active members, then requests left members, search, and pagination", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("status=left")) {
        return Response.json(
          snapshot({
            members: [{ email: "left@example.edu", sisId: "S200", status: "left" }],
            page: 1,
            total: 1,
          }),
        );
      }
      if (url.includes("search=S100")) {
        return Response.json(snapshot({ members: [snapshot().members[0]], total: 1 }));
      }
      if (url.includes("page=2")) {
        return Response.json(
          snapshot({
            members: [{ email: "third@example.edu", sisId: "S300", status: "active" }],
            page: 2,
          }),
        );
      }
      return Response.json(snapshot());
    });
    vi.stubGlobal("fetch", fetchMock);

    renderView();

    await screen.findByText("active@example.edu");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("status=active");
    expect(screen.getByRole("button", { name: "在读 2" }).getAttribute("aria-pressed")).toBe(
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "已离课 1" }));
    expect(await screen.findByText("left@example.edu")).toBeTruthy();
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("status=left");

    fireEvent.click(screen.getByRole("button", { name: "在读 2" }));
    await screen.findByText("active@example.edu");
    fireEvent.input(screen.getByLabelText("按学工号或邮箱搜索"), {
      target: { value: "S100" },
    });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("search=S100"));

    fireEvent.input(screen.getByLabelText("按学工号或邮箱搜索"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => {
      expect(String(fetchMock.mock.calls.at(-1)?.[0])).not.toContain("search=");
      expect(screen.getByRole("button", { name: "下一页" }).hasAttribute("disabled")).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("third@example.edu")).toBeTruthy();
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("page=2");
  });

  it.each([
    null,
    "some members skipped",
  ])("shows partial independently of diagnostic text (%s) and keeps existing members", async (latestError) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          snapshot({ latestSyncStatus: "partial", lastSuccessfulSyncAt: null, latestError }),
        ),
      ),
    );
    renderView();
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("部分成员未同步"));
    expect(screen.queryByText("最近同步失败")).toBeNull();
    expect(screen.getByText("active@example.edu")).toBeTruthy();
  });

  it.each([
    "partial",
    "failed",
  ] as const)("keeps the last successful timestamp separate from the latest %s", async (latestSyncStatus) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(snapshot({ latestSyncStatus, latestError: null }))),
    );
    renderView();
    expect(
      await screen.findByText(latestSyncStatus === "partial" ? "部分成员未同步" : "最近同步失败"),
    ).toBeTruthy();
    expect(screen.queryByText("尚无成功快照")).toBeNull();
    expect(screen.getByText("active@example.edu")).toBeTruthy();
  });

  it("distinguishes no sync records, real empty snapshots and submitted searches", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      Response.json(
        snapshot({
          members: [],
          activeCount: 0,
          leftCount: 0,
          total: 0,
          latestSyncStatus: String(input).includes("status=left") ? "success" : null,
          lastSuccessfulSyncAt: null,
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderView();
    expect(await screen.findByText("尚无成员同步记录，请返回课程查看同步状态。")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "成员分页" })).toBeNull();
    fireEvent.input(screen.getByLabelText("按学工号或邮箱搜索"), {
      target: { value: "missing" },
    });
    // Typing is not a submitted filter.
    expect(screen.queryByText(/请尝试调整搜索条件/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    expect(await screen.findByText("没有符合条件的在读成员。请尝试调整搜索条件。")).toBeTruthy();
    fireEvent.input(screen.getByLabelText("按学工号或邮箱搜索"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    fireEvent.click(screen.getByRole("button", { name: "已离课 0" }));
    expect(await screen.findByText("当前快照没有已离课成员。")).toBeTruthy();
  });

  it("hides pagination controls for a single-page roster", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(snapshot({ total: 2 }))),
    );
    renderView();
    await screen.findByText("active@example.edu");
    expect(screen.queryByRole("navigation", { name: "成员分页" })).toBeNull();
    expect(screen.getByText("共 2 人")).toBeTruthy();
  });

  it("offers a way back when the last page disappears", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        Response.json(
          String(input).includes("page=2")
            ? snapshot({ page: 2, members: [], total: 0 })
            : snapshot(),
        ),
      ),
    );
    renderView();
    await screen.findByText("active@example.edu");
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("本页没有成员，请返回第一页。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "返回第一页" }));
    expect(await screen.findByText("active@example.edu")).toBeTruthy();
  });

  it("shows the latest failure without a successful snapshot and handles empty and request-error states", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          snapshot({
            activeCount: 0,
            leftCount: 0,
            lastSuccessfulSyncAt: null,
            latestSyncStatus: "failed",
            latestError: "Canvas 成员接口暂时不可用",
            members: [],
            total: 0,
          }),
        ),
      )
      .mockResolvedValueOnce(new Response("failure", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);

    renderView();

    expect(await screen.findByText("尚无成功快照")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Canvas 成员接口暂时不可用");
    expect(screen.getByText("当前快照没有在读成员。")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "成员分页" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "已离课 0" }));
    expect(await screen.findByText("无法加载成员快照，请稍后重试。")).toBeTruthy();
  });
});
