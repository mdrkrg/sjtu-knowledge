import { MetaProvider } from "@solidjs/meta";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminCourseDetail from "./[courseId]";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubDetail(dlq: Array<Record<string, unknown>>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        grant: null,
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
        <AdminCourseDetail params={{ courseId: "101" }} />
      </MetaProvider>
    ));

    expect(await screen.findByText("retry cap reached: canvas unreachable")).toBeTruthy();
    expect(screen.getByText("重试预算耗尽")).toBeTruthy();
    expect(screen.getByText("不可重放")).toBeTruthy();
    expect(screen.getByText("退避重试中")).toBeTruthy();
    expect(screen.getByText("待重放")).toBeTruthy();
  });
});
