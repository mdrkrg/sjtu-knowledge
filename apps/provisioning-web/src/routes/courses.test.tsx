import { MetaProvider } from "@solidjs/meta";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeacherCourseCenterResponse } from "@/shared/course-center";
import TeacherCourses from "./courses/index";

const course = {
  courseId: 3,
  name: "Recovered Course",
  code: "REC3",
  termId: "2026",
  termName: "2026 Autumn",
  canvasVisible: true,
  authorizationStatus: null,
  authorizationUpdatedAt: null,
  provisioningStatus: null,
  provisioningUpdatedAt: null,
  workspaceAvailable: false,
  contentSyncStatus: null,
  contentSyncCompletedAt: null,
  rosterSyncStatus: null,
  rosterSyncCompletedAt: null,
  syncPausedAt: null,
  syncPausedBy: null,
  syncPauseReason: null,
  freshTemporaryCredential: true,
} as const;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("TeacherCourses OAuth recovery", () => {
  it("reopens the intended course confirmation after delayed course loading", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    let resolveCenter!: (value: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveCenter = resolve;
          }),
      ),
    );
    render(() => (
      <MetaProvider>
        <TeacherCourses />
      </MetaProvider>
    ));

    expect(screen.queryByRole("dialog")).toBeNull();
    resolveCenter(
      Response.json({
        courses: [course],
        canvasConnection: "available",
        resumedCourseId: null,
      } satisfies TeacherCourseCenterResponse),
    );

    expect(await screen.findByRole("heading", { name: "授权 Recovered Course" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "确认授权" })).toBeTruthy();
  });
});
