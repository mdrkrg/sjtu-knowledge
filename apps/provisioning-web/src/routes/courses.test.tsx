import { MetaProvider } from "@solidjs/meta";
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TeacherCourseCenterResponse, TeacherCourseSummary } from "@/shared/course-center";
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
  sessionStorage.clear();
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

describe("TeacherCourses revocation confirmation", () => {
  const revocableCourse: TeacherCourseSummary = {
    ...course,
    authorizationStatus: "active",
    authorizationUpdatedAt: "2026-08-01T00:00:00Z",
    provisioningStatus: "active",
    provisioningUpdatedAt: "2026-08-01T00:00:00Z",
    workspaceAvailable: true,
  };

  function stubFetch(respond: (url: string) => Response): { bodies: unknown[] } {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        if (body !== undefined) bodies.push(body);
        return respond(String(input));
      }),
    );
    return { bodies };
  }

  it("warns about student impact before confirming permanent workspace deletion", async () => {
    let manageCalls = 0;
    const { bodies } = stubFetch((url) => {
      if (!url.endsWith("/manage")) {
        return Response.json({
          courses: [revocableCourse],
          canvasConnection: "available",
          resumedCourseId: null,
        } satisfies TeacherCourseCenterResponse);
      }
      manageCalls += 1;
      if (manageCalls === 1) {
        return Response.json(
          { error: "DELETION_CONFIRMATION_REQUIRED", activeStudentCount: 24 },
          { status: 409 },
        );
      }
      return Response.json({ outcome: "deleting", deletesWorkspace: true });
    });
    render(() => (
      <MetaProvider>
        <TeacherCourses />
      </MetaProvider>
    ));

    expect(await screen.findByRole("button", { name: "撤销授权" })).toBeTruthy();
    screen.getByRole("button", { name: "撤销授权" }).click();

    expect(await screen.findByRole("heading", { name: "撤销授权？" })).toBeTruthy();
    screen.getByRole("button", { name: "确认撤销授权" }).click();

    expect(await screen.findByRole("heading", { name: /永久删除 Recovered Course/ })).toBeTruthy();
    expect(screen.getByText("24 名学生成员将立即失去访问。")).toBeTruthy();
    screen.getByRole("button", { name: "确认永久删除" }).click();

    expect(await screen.findByText("撤销已接受；课程知识空间将永久删除。")).toBeTruthy();
    const manage = bodies.filter((entry) => (entry as { action?: string }).action);
    expect(manage).toHaveLength(2);
    expect(manage[0]).toEqual({ action: "revoke" });
    expect(manage[1]).toEqual({ action: "revoke", confirmDeletion: true });
  });
});

describe("TeacherCourses Canvas connection prompt", () => {
  async function renderWithConnection(
    canvasConnection: "none" | "expired",
  ): Promise<HTMLAnchorElement> {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          courses: [],
          canvasConnection,
          resumedCourseId: null,
        } satisfies TeacherCourseCenterResponse),
      ),
    );
    render(() => (
      <MetaProvider>
        <TeacherCourses />
      </MetaProvider>
    ));
    return waitFor(() => {
      const link = document.querySelector<HTMLAnchorElement>('a[href="/api/auth/canvas/start"]');
      expect(link).not.toBeNull();
      return link as HTMLAnchorElement;
    });
  }

  it("keeps the first-time connect link out of client-side routing", async () => {
    const link = await renderWithConnection("none");
    expect(link.getAttribute("href")).toBe("/api/auth/canvas/start");
    expect(link.target).toBe("_self");
  });

  it("keeps the reconnect link out of client-side routing", async () => {
    const link = await renderWithConnection("expired");
    expect(link.getAttribute("href")).toBe("/api/auth/canvas/start");
    expect(link.target).toBe("_self");
  });
});

describe("TeacherCourses embedded session handling", () => {
  it("prompts Canvas re-entry instead of redirecting when framed and unauthenticated", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ error: "AUTH_REQUIRED" }, { status: 401 })),
    );
    // Frame the page: window.top becomes a foreign object so self !== top.
    const originalTop = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", { value: { framed: true }, configurable: true });

    try {
      render(() => (
        <MetaProvider>
          <TeacherCourses />
        </MetaProvider>
      ));

      expect(await screen.findByText("登录已失效")).toBeTruthy();
      expect(screen.getByText(/请回到 Canvas 刷新页面/)).toBeTruthy();
      // The framed session can only be restored by re-entering from Canvas
      // (a fresh LTI launch); the new-tab login is a secondary escape hatch.
      const escapeLink = screen.getByRole("link", {
        name: "在新标签页中继续操作",
      }) as HTMLAnchorElement;
      expect(escapeLink.target).toBe("_blank");
      expect(escapeLink.rel).toContain("noopener");
    } finally {
      if (originalTop) Object.defineProperty(window, "top", originalTop);
      // @ts-expect-error jsdom defines window.top as configurable
      else delete window.top;
    }
  });
});

describe("TeacherCourses top-level redirect loop guard", () => {
  beforeEach(() => {
    // Run as a top-level browser context even if another test leaks framing.
    Object.defineProperty(window, "top", { value: window, configurable: true });
  });

  it("marks the OAuth round trip before redirecting an unauthenticated browser", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ error: "AUTH_REQUIRED" }, { status: 401 })),
    );
    render(() => (
      <MetaProvider>
        <TeacherCourses />
      </MetaProvider>
    ));

    await waitFor(() => expect(sessionStorage.getItem("portal:oauth-attempt")).not.toBeNull());
    expect(screen.queryByText("登录已失效")).toBeNull();
  });

  it("stops redirecting and explains the failure when the cookie did not stick", async () => {
    sessionStorage.setItem("portal:oauth-attempt", String(Date.now()));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ error: "AUTH_REQUIRED" }, { status: 401 })),
    );
    render(() => (
      <MetaProvider>
        <TeacherCourses />
      </MetaProvider>
    ));

    expect(await screen.findByText("登录已失效")).toBeTruthy();
    const relogin = screen.getByRole("link", { name: "重新登录 Canvas" }) as HTMLAnchorElement;
    expect(relogin.getAttribute("href")).toBe("/api/auth/canvas/start");
    expect(relogin.target).toBe("_self");
  });

  it("clears the guard marker once the course center loads", async () => {
    sessionStorage.setItem("portal:oauth-attempt", String(Date.now()));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          courses: [],
          canvasConnection: "available",
          resumedCourseId: null,
        } satisfies TeacherCourseCenterResponse),
      ),
    );
    render(() => (
      <MetaProvider>
        <TeacherCourses />
      </MetaProvider>
    ));

    await screen.findByText("暂无课程。");
    expect(sessionStorage.getItem("portal:oauth-attempt")).toBeNull();
  });
});
