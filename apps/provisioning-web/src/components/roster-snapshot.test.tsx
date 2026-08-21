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
  activeCount: 2,
  leftCount: 1,
  lastSuccessfulSyncAt: "2026-08-20T10:00:00.000Z",
  latestError: null,
  members: [
    { email: "active@example.edu", sisId: "S100", status: "active" },
    { email: "another@example.edu", sisId: null, status: "active" },
  ],
  page: 1,
  pageSize: 2,
  total: 3,
  ...overrides,
});

const renderView = () =>
  render(() => (
    <RosterSnapshotView
      endpoint="/api/courses/42/roster"
      title="测试课程成员快照"
      backHref="/courses"
    />
  ));

describe("RosterSnapshotView", () => {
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
            members: [{ email: "third@example.edu", sisId: null, status: "active" }],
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
    fireEvent.input(screen.getByLabelText("按邮箱或 SIS ID 搜索"), {
      target: { value: "S100" },
    });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("search=S100"));

    fireEvent.input(screen.getByLabelText("按邮箱或 SIS ID 搜索"), {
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

  it("shows never-synced, latest-error, empty, and request-error states", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          snapshot({
            activeCount: 0,
            leftCount: 0,
            lastSuccessfulSyncAt: null,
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
    expect(screen.getByText("没有符合条件的在读成员。请尝试调整搜索条件。")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "已离课 0" }));
    expect(await screen.findByText("无法加载成员快照，请稍后重试。")).toBeTruthy();
  });
});
