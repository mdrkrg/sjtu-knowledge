import { MetaProvider } from "@solidjs/meta";
import { MemoryRouter, Route } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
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

/** Authorized and provisioned: the state a course reaches right after consent. */
const activeCourse: TeacherCourseSummary = {
  ...course,
  authorizationStatus: "active",
  authorizationUpdatedAt: "2026-08-01T00:00:00Z",
  provisioningStatus: "active",
  provisioningUpdatedAt: "2026-08-01T00:00:00Z",
  workspaceAvailable: true,
};

function centerResponse(overrides: Partial<TeacherCourseCenterResponse> = {}): Response {
  return Response.json({
    courses: [],
    canvasConnection: "available",
    resumedCourseId: null,
    ...overrides,
  } satisfies TeacherCourseCenterResponse);
}

function renderCourses(): void {
  render(() => (
    <MetaProvider>
      <MemoryRouter>
        <Route path="*" component={TeacherCourses} />
      </MemoryRouter>
    </MetaProvider>
  ));
}

function stubUnauthorizedFetch(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ error: "AUTH_REQUIRED" }, { status: 401 })),
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  sessionStorage.clear();
});

describe("TeacherCourses contextual help", () => {
  it("offers different help for unauthorized and paused course cards", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            course,
            {
              ...activeCourse,
              courseId: 4,
              name: "Paused Course",
              syncPausedAt: "2026-08-01T00:00:00Z",
            },
          ],
        }),
      ),
    );
    renderCourses();
    const authorize = await screen.findByRole("button", { name: /Recovered Course.*操作说明/ });
    const resume = screen.getByRole("button", { name: /Paused Course.*操作说明/ });
    expect(screen.queryByRole("button", { name: "课程使用指引" })).toBeNull();
    fireEvent.click(authorize);
    await screen.findByRole("dialog", { name: "授权课程说明" });
    fireEvent.click(screen.getByRole("button", { name: "关闭说明" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(resume);
    await screen.findByRole("dialog", { name: "恢复同步说明" });
  });

  it.each([
    "none",
    "expired",
  ] as const)("offers %s account help even without course cards", async (status) => {
    const fetch = vi.fn().mockResolvedValue(centerResponse({ canvasConnection: status }));
    vi.stubGlobal("fetch", fetch);
    renderCourses();
    const trigger = await screen.findByRole("button", { name: "Canvas 连接说明" });
    const count = fetch.mock.calls.length;
    fireEvent.click(trigger);
    await screen.findByRole("dialog", {
      name: status === "none" ? "首次连接 Canvas" : "连接与课程恢复",
    });
    expect(fetch).toHaveBeenCalledTimes(count);
  });

  it("does not let help interrupt a real consent confirmation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(centerResponse({ courses: [course] })));
    renderCourses();
    const help = await screen.findByRole("button", { name: /Recovered Course.*操作说明/ });
    fireEvent.click(screen.getByRole("button", { name: "授权课程" }));
    await screen.findByRole("dialog", { name: "授权 Recovered Course" });
    expect(help).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(help).toHaveProperty("disabled", false));
  });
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
    renderCourses();

    expect(screen.queryByRole("dialog")).toBeNull();
    resolveCenter(centerResponse({ courses: [course] }));

    expect(await screen.findByRole("heading", { name: "授权 Recovered Course" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "确认授权" })).toBeTruthy();
  });

  it("keeps the intended confirmation through a failed load until retry succeeds", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockRejectedValueOnce(new TypeError("network down"))
        .mockResolvedValueOnce(centerResponse({ courses: [course] })),
    );
    renderCourses();

    await screen.findByText("无法加载课程列表");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /重试/ }));

    expect(await screen.findByRole("heading", { name: "授权 Recovered Course" })).toBeTruthy();
    expect(screen.queryByText("无法加载课程列表")).toBeNull();
  });
});

describe("TeacherCourses re-authorization", () => {
  it("offers re-authorization for an active, Canvas-visible course", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(centerResponse({ courses: [activeCourse] })));
    renderCourses();

    const link = (await screen.findByRole("link", { name: "重新授权" })) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/auth/canvas/start?courseId=3");
    expect(link.target).toBe("_self");
  });

  it("offers re-authorization for an authorized course with no provisioning state yet", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            {
              ...activeCourse,
              provisioningStatus: null,
              provisioningUpdatedAt: null,
              workspaceAvailable: false,
            },
          ],
        }),
      ),
    );
    renderCourses();

    const link = (await screen.findByRole("link", { name: "重新授权" })) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/auth/canvas/start?courseId=3");
  });

  it("offers re-authorization for a course whose provisioning failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [{ ...activeCourse, provisioningStatus: "error", workspaceAvailable: false }],
        }),
      ),
    );
    renderCourses();

    const link = (await screen.findByRole("link", { name: "重新授权" })) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/auth/canvas/start?courseId=3");
  });

  it("offers re-authorization for a failed course whose teacher role is still pending", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            {
              ...activeCourse,
              authorizationStatus: "pending",
              provisioningStatus: "error",
              workspaceAvailable: true,
            },
          ],
        }),
      ),
    );
    renderCourses();

    const link = (await screen.findByRole("link", { name: "重新授权" })) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/auth/canvas/start?courseId=3");
  });

  it("hides re-authorization for a course Canvas no longer shows", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          centerResponse({ courses: [{ ...activeCourse, canvasVisible: false }] }),
        ),
    );
    renderCourses();

    await screen.findByRole("link", { name: "查看成员快照" });
    expect(screen.queryByRole("link", { name: "重新授权" })).toBeNull();
  });

  it("hides re-authorization when the primary action already offers it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            {
              ...activeCourse,
              provisioningStatus: "reauthorize",
              freshTemporaryCredential: false,
            },
          ],
        }),
      ),
    );
    renderCourses();

    await screen.findByRole("button", { name: "重新连接 Canvas" });
    expect(screen.queryByRole("link", { name: "重新授权" })).toBeNull();
  });

  it("promises another provisioning attempt when re-authorizing a failed course", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [{ ...activeCourse, provisioningStatus: "error", workspaceAvailable: false }],
        }),
      ),
    );
    renderCourses();

    expect(await screen.findByRole("heading", { name: "重新授权 Recovered Course" })).toBeTruthy();
    expect(screen.getByText(/确认后系统会继续尝试创建/)).toBeTruthy();
  });

  it("retries a failed course when the OAuth return finds the teacher role still pending", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
        if (init?.body) bodies.push(JSON.parse(String(init.body)));
        if (String(input).endsWith("/api/authorize/confirm")) {
          return Response.json({ accepted: [3] }, { status: 202 });
        }
        return centerResponse({
          courses: [
            {
              ...activeCourse,
              authorizationStatus: "pending",
              provisioningStatus: "error",
              workspaceAvailable: true,
            },
          ],
        });
      }),
    );
    renderCourses();

    expect(await screen.findByRole("heading", { name: "重新授权 Recovered Course" })).toBeTruthy();
    expect(screen.getByText(/确认后系统会继续尝试创建/)).toBeTruthy();
    screen.getByRole("button", { name: "确认重新授权" }).click();

    await screen.findByText("重新授权请求已接受。");
    expect(bodies).toEqual([{ courseIds: [3], recovery: true }]);
  });

  it("refreshes the credential when the OAuth return confirms re-authorization", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
        if (init?.body) bodies.push(JSON.parse(String(init.body)));
        if (String(input).endsWith("/api/authorize/confirm")) {
          return Response.json({ accepted: [3] }, { status: 202 });
        }
        return centerResponse({ courses: [activeCourse] });
      }),
    );
    renderCourses();

    expect(await screen.findByRole("heading", { name: "重新授权 Recovered Course" })).toBeTruthy();
    // Re-authorization replaces an existing credential; it does not grant the
    // Admin access the first-authorization copy promises.
    expect(screen.getByText(/将替换你的 Canvas 登录凭证/)).toBeTruthy();
    expect(screen.queryByText(/你将获得此课程知识空间的管理员权限/)).toBeNull();
    screen.getByRole("button", { name: "确认重新授权" }).click();

    await screen.findByText("重新授权请求已接受。");
    expect(bodies).toEqual([{ courseIds: [3], recovery: true }]);
  });
});

describe("TeacherCourses recovery intent", () => {
  it("restores a reauthorizing course with the fresh temporary credential", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
        if (init?.body) bodies.push(JSON.parse(String(init.body)));
        if (String(input).endsWith("/api/authorize/confirm")) {
          return Response.json({ accepted: [3] }, { status: 202 });
        }
        return centerResponse({
          courses: [
            {
              ...activeCourse,
              authorizationStatus: "pending",
              provisioningStatus: "reauthorize",
            },
          ],
        });
      }),
    );
    renderCourses();

    expect(await screen.findByRole("heading", { name: "恢复课程？" })).toBeTruthy();
    screen.getByRole("button", { name: "确认恢复课程" }).click();

    await screen.findByText("课程恢复请求已接受。");
    expect(bodies).toEqual([{ courseIds: [3], recovery: true }]);
  });

  it("offers to rebuild a purged workspace and explains the re-sync", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | URL | string, init?: RequestInit) => {
        if (init?.body) bodies.push(JSON.parse(String(init.body)));
        if (String(input).endsWith("/api/authorize/confirm")) {
          return Response.json({ accepted: [3] }, { status: 202 });
        }
        return centerResponse({
          courses: [
            {
              ...activeCourse,
              authorizationStatus: "pending",
              provisioningStatus: "purged",
              workspaceAvailable: false,
            },
          ],
        });
      }),
    );
    renderCourses();

    expect(await screen.findByRole("heading", { name: "重新授权 Recovered Course" })).toBeTruthy();
    expect(screen.getByText(/知识空间已被清除，确认后将重建/)).toBeTruthy();
    screen.getByRole("button", { name: "确认重新授权" }).click();

    await screen.findByText("重新授权请求已接受。");
    expect(bodies).toEqual([{ courseIds: [3], recovery: true }]);
  });

  it("does not open a dead dialog when a reauthorizing course lacks a fresh credential", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            {
              ...activeCourse,
              provisioningStatus: "reauthorize",
              freshTemporaryCredential: false,
            },
          ],
        }),
      ),
    );
    renderCourses();

    expect(await screen.findByRole("button", { name: "重新连接 Canvas" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clears the dialog loading state before redirecting into OAuth on a 409", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3#course-3");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | URL | string) => {
        if (String(input).endsWith("/api/authorize/confirm")) {
          return Response.json({ error: "CANVAS_AUTH_REQUIRED" }, { status: 409 });
        }
        return centerResponse({ courses: [activeCourse] });
      }),
    );
    renderCourses();

    expect(await screen.findByRole("heading", { name: "重新授权 Recovered Course" })).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "确认重新授权" }) as HTMLButtonElement;
    confirm.click();

    // The 409 redirect only navigates (jsdom does not implement it); the
    // dialog must leave its loading state first so a back-navigation is usable.
    await waitFor(() => expect(confirm.disabled).toBe(false));
  });
});

describe("TeacherCourses provisioning progress copy", () => {
  it("points pending and deleting courses at the manual refresh instead of asking to wait", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            {
              ...activeCourse,
              authorizationStatus: "pending",
              provisioningStatus: "pending",
            },
            {
              ...activeCourse,
              courseId: 4,
              name: "Deleting Course",
              provisioningStatus: "deleting",
            },
          ],
        }),
      ),
    );
    renderCourses();

    const refreshReferences = await screen.findAllByText("刷新状态", {
      selector: "[data-control-pill]",
    });
    expect(refreshReferences.map((element) => element.parentElement?.textContent)).toEqual(
      expect.arrayContaining([
        "等待开通，点击刷新状态查看进度",
        "删除进行中，点击刷新状态查看进度",
      ]),
    );
    expect(screen.queryByText(/请稍候/)).toBeNull();
  });
});

describe("TeacherCourses confirmation context", () => {
  it.each([
    {
      action: "暂停同步",
      changes: {},
      consequence: "已有内容和访问权限保留，已开始的同步可能继续完成",
    },
    {
      action: "恢复同步",
      changes: { syncPausedAt: "2026-01-01T00:00:00Z" },
      consequence: "登记完整同步请求",
    },
    {
      action: "重新同步",
      changes: { contentSyncStatus: "failed" as const },
      consequence: "不会重跑成员同步",
    },
    { action: "撤销授权", changes: {}, consequence: "最后一份有效授权" },
    {
      action: "恢复课程",
      changes: { provisioningStatus: "reauthorize" as const },
      consequence: "所有课程共用这份凭证",
    },
  ])("explains $action with course identity and its specific effect", async ({
    action,
    changes,
    consequence,
  }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => centerResponse({ courses: [{ ...activeCourse, ...changes }] })),
    );
    renderCourses();
    (await screen.findByRole("button", { name: action })).click();
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Recovered Course");
    expect(dialog.textContent).toContain("REC3");
    expect(dialog.textContent).toContain(consequence);
  });

  it("does not promise OAuth restores revoked Canvas permissions", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => centerResponse({ courses: [activeCourse] })),
    );
    renderCourses();
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("不会自动恢复在 Canvas 已取消的权限");
    expect(dialog.textContent).not.toContain("授权条款版本");
    expect(dialog.textContent).not.toMatch(/scope|consent policy version|Admin/);
  });
});

describe("TeacherCourses revocation confirmation", () => {
  it("offers no revocation while the workspace is gone or going", async () => {
    // The repository refuses these statuses, so offering the action would end
    // in a validation error with no state change. Every one of them can reach
    // the card, so each is asserted on its own.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            {
              ...activeCourse,
              courseId: 4,
              provisioningStatus: "purged",
              workspaceAvailable: false,
            },
            {
              ...activeCourse,
              courseId: 5,
              provisioningStatus: "delete_error",
              workspaceAvailable: false,
            },
            {
              ...activeCourse,
              courseId: 6,
              provisioningStatus: "deleting",
              workspaceAvailable: false,
            },
            activeCourse,
          ],
        }),
      ),
    );
    renderCourses();

    await screen.findByRole("button", { name: "撤销授权" });
    // Only the live workspace may be revoked.
    expect(screen.getAllByRole("button", { name: "撤销授权" })).toHaveLength(1);
  });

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
        return centerResponse({ courses: [activeCourse] });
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
    renderCourses();

    expect(await screen.findByRole("button", { name: "撤销授权" })).toBeTruthy();
    screen.getByRole("button", { name: "撤销授权" }).click();

    expect(await screen.findByRole("heading", { name: "撤销授权？" })).toBeTruthy();
    screen.getByRole("button", { name: "确认撤销授权" }).click();

    expect(await screen.findByRole("heading", { name: /永久删除 Recovered Course/ })).toBeTruthy();
    expect(screen.getByText("删除完成后，24 名学生成员将无法再访问空间。")).toBeTruthy();
    screen.getByRole("button", { name: "确认永久删除" }).click();

    expect(await screen.findByText(/撤销已接受.*课程知识空间将永久删除/)).toBeTruthy();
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
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(centerResponse({ canvasConnection })));
    renderCourses();
    return waitFor(() => {
      const link = document.querySelector<HTMLAnchorElement>('a[href="/api/auth/canvas/start"]');
      expect(link).not.toBeNull();
      return link as HTMLAnchorElement;
    });
  }

  it.each([
    "none",
    "expired",
  ] as const)("keeps the %s connection link out of client-side routing", async (status) => {
    const link = await renderWithConnection(status);
    expect(link.getAttribute("href")).toBe("/api/auth/canvas/start");
    expect(link.target).toBe("_self");
  });
});

describe("TeacherCourses embedded session handling", () => {
  it("prompts Canvas re-entry instead of redirecting when framed and unauthenticated", async () => {
    stubUnauthorizedFetch();
    // Frame the page: window.top becomes a foreign object so self !== top.
    const originalTop = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", { value: { framed: true }, configurable: true });

    try {
      renderCourses();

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

describe("TeacherCourses top-level session handling", () => {
  beforeEach(() => {
    // Run as a top-level browser context even if another test leaks framing.
    Object.defineProperty(window, "top", { value: window, configurable: true });
  });

  it("prompts recovery instead of redirecting into the OAuth flow", async () => {
    stubUnauthorizedFetch();
    renderCourses();

    expect(await screen.findByText("登录已失效")).toBeTruthy();
    // The portal session is LTI-only; the OAuth entry is a credential
    // connection escape hatch, not an automatic login redirect.
    const connect = screen.getByRole("link", { name: "连接 Canvas 凭证" }) as HTMLAnchorElement;
    expect(connect.getAttribute("href")).toBe("/api/auth/canvas/start");
    expect(connect.target).toBe("_self");
    expect(sessionStorage.getItem("portal:oauth-attempt")).toBeNull();
    // A 401 says nothing about the teacher's courses; rendering the empty
    // state next to it would report the unknown as an authoritative "暂无课程".
    expect(screen.queryByText("暂无课程。")).toBeNull();
  });

  it.each([
    "http",
    "network",
    "invalid-json",
  ])("keeps session recovery primary after a %s retry failure", async (failure) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: "AUTH_REQUIRED" }, { status: 401 }));
    if (failure === "network") fetchMock.mockRejectedValueOnce(new TypeError("network down"));
    else
      fetchMock.mockResolvedValueOnce(
        new Response("unavailable", { status: failure === "http" ? 503 : 200 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderCourses();
    await screen.findByText("登录已失效");
    screen.getByRole("button", { name: /刷新状态/ }).click();
    expect(await screen.findByText("刷新仍然失败。")).toBeTruthy();
    expect(screen.queryByText("无法加载课程列表")).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText("暂无课程。")).toBeNull();
  });

  it("clears the lost session once a reload answers", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: "AUTH_REQUIRED" }, { status: 401 }))
      .mockResolvedValueOnce(centerResponse({ courses: [activeCourse] }));
    vi.stubGlobal("fetch", fetchMock);
    renderCourses();

    expect(await screen.findByText("登录已失效")).toBeTruthy();
    screen.getByRole("button", { name: /刷新状态/ }).click();

    expect(await screen.findByText("Recovered Course")).toBeTruthy();
    expect(screen.queryByText("登录已失效")).toBeNull();
  });
});

describe("TeacherCourses course center load failure", () => {
  it("keeps local courses visible on a Canvas outage and retries without OAuth", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        centerResponse({
          courses: [{ ...activeCourse, canvasVisible: false }],
          canvasConnection: "unavailable",
        }),
      )
      .mockResolvedValueOnce(centerResponse({ courses: [activeCourse] }));
    vi.stubGlobal("fetch", fetchMock);
    renderCourses();

    expect(await screen.findByText("暂时无法读取 Canvas")).toBeTruthy();
    expect(screen.getByText("Recovered Course")).toBeTruthy();
    expect(screen.queryByText("Canvas 中不可见")).toBeNull();
    expect(screen.queryByRole("link", { name: "重新连接 Canvas" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));

    expect(await screen.findByText("Recovered Course")).toBeTruthy();
    expect(screen.queryByText("暂时无法读取 Canvas")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not report an empty course list when Canvas is temporarily unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(centerResponse({ canvasConnection: "unavailable" })),
    );
    renderCourses();

    expect(await screen.findByText("暂时无法读取 Canvas")).toBeTruthy();
    expect(screen.queryByText("暂无课程。")).toBeNull();
  });

  it("offers a retry instead of an unusable page", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(centerResponse({ courses: [activeCourse] }));
    vi.stubGlobal("fetch", fetchMock);
    renderCourses();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("无法加载课程列表");
    // The errored resource is never read: no list, no blank screen.
    expect(screen.queryByText("Recovered Course")).toBeNull();

    screen.getByRole("button", { name: /重试/ }).click();

    expect(await screen.findByText("Recovered Course")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("treats a transport failure or a body that is not JSON as a load failure", async () => {
    // Both reject the resource; every reader must handle its error state so
    // the page keeps the retry rather than throwing into the framework.
    const failingFetches = [
      () => Promise.reject(new TypeError("network down")),
      () => Promise.resolve(new Response("<html>proxy</html>", { status: 200 })),
    ];
    for (const failingFetch of failingFetches) {
      cleanup();
      vi.stubGlobal("fetch", vi.fn(failingFetch));
      renderCourses();

      expect(await screen.findByText("无法加载课程列表")).toBeTruthy();
      expect(screen.queryByText("暂无课程。")).toBeNull();
    }
  });

  it.each([
    "available",
    "none",
    "expired",
  ] as const)("handles a failed refresh after loading %s connection data", async (status) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(centerResponse({ courses: [activeCourse], canvasConnection: status }))
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValueOnce(centerResponse({ courses: [activeCourse], canvasConnection: status }));
    vi.stubGlobal("fetch", fetchMock);
    renderCourses();

    await screen.findByText("Recovered Course");
    if (status !== "available") {
      expect(
        screen.getByText(status === "none" ? "首次连接 Canvas" : "Canvas 连接失效"),
      ).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: /刷新状态/ }));

    await screen.findByText("无法加载课程列表");
    expect(screen.queryByText("Recovered Course")).toBeNull();
    expect(screen.queryByText("暂无课程。")).toBeNull();
    expect(screen.queryByText("首次连接 Canvas")).toBeNull();
    expect(screen.queryByText("Canvas 连接失效")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /重试/ }));

    await screen.findByText("Recovered Course");
    expect(screen.queryByText("无法加载课程列表")).toBeNull();
    if (status !== "available") {
      expect(
        screen.getByText(status === "none" ? "首次连接 Canvas" : "Canvas 连接失效"),
      ).toBeTruthy();
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("drops a stale load failure when the retry finds the session gone", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(Response.json({ error: "AUTH_REQUIRED" }, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    renderCourses();

    await screen.findByText("无法加载课程列表");
    screen.getByRole("button", { name: /重试/ }).click();

    expect(await screen.findByText("登录已失效")).toBeTruthy();
    expect(screen.queryByText("无法加载课程列表")).toBeNull();
  });
});

describe("TeacherCourses refused actions", () => {
  it("does not offer resume or resync without an active authorization", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            {
              ...activeCourse,
              authorizationStatus: "pending",
              contentSyncStatus: "failed",
              syncPausedAt: "2026-08-01T00:00:00Z",
              syncPausedBy: "admin@sjtu.edu.cn",
            },
          ],
        }),
      ),
    );
    renderCourses();

    expect(await screen.findByText("Recovered Course")).toBeTruthy();
    // The server refuses resume/resync/pause while the teacher row is not
    // active, so the card must not offer them.
    expect(screen.queryByRole("button", { name: "恢复同步" })).toBeNull();
    expect(screen.queryByRole("button", { name: "重新同步" })).toBeNull();
  });

  it("keeps resume for an active authorization on a paused course", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [
            {
              ...activeCourse,
              syncPausedAt: "2026-08-01T00:00:00Z",
              syncPausedBy: "admin@sjtu.edu.cn",
            },
          ],
        }),
      ),
    );
    renderCourses();

    expect(await screen.findByRole("button", { name: "恢复同步" })).toBeTruthy();
  });
});

describe("TeacherCourses Canvas return link", () => {
  it("explains a return link for a course Canvas no longer shows", async () => {
    window.history.replaceState(null, "", "/courses?authorize=3");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          centerResponse({ courses: [{ ...activeCourse, canvasVisible: false }] }),
        ),
    );
    renderCourses();

    expect(await screen.findByText("无法完成这次授权")).toBeTruthy();
    expect(screen.getByText(/已不在你的 Canvas 课程列表中/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("TeacherCourses action failure copy", () => {
  const refuseConfirm = (error: string, status: number) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | URL | string) =>
        String(input).endsWith("/api/authorize/confirm")
          ? Response.json({ error }, { status })
          : centerResponse({ courses: [course] }),
      ),
    );

  // The copy table itself is unit-tested with the module (`course-center.test.ts`);
  // these two cover the wiring the page owes it.
  it("shows the refusal's next step on the card", async () => {
    refuseConfirm("COURSE_NOT_AUTHORIZED", 403);
    renderCourses();

    (await screen.findByRole("button", { name: "授权课程" })).click();
    (await screen.findByRole("button", { name: "确认授权" })).click();

    expect(await screen.findByText(/请从 Canvas 课程内重新进入/)).toBeTruthy();
  });

  it("reports a lost session when an action answers 401", async () => {
    refuseConfirm("AUTH_REQUIRED", 401);
    renderCourses();

    (await screen.findByRole("button", { name: "授权课程" })).click();
    (await screen.findByRole("button", { name: "确认授权" })).click();

    expect(await screen.findByText("登录已失效")).toBeTruthy();
  });

  it("releases the dialog when the action request never answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | URL | string) => {
        if (String(input).endsWith("/manage")) throw new TypeError("Failed to fetch");
        return centerResponse({ courses: [activeCourse] });
      }),
    );
    renderCourses();

    (await screen.findByRole("button", { name: "暂停同步" })).click();
    (await screen.findByRole("button", { name: "确认暂停同步" })).click();

    expect(await screen.findByText(/网络异常，未能确认这项操作的结果/)).toBeTruthy();
    // The dialog is gone and the page is usable: a transport failure must not
    // leave a spinner the teacher can only escape by reloading.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("TeacherCourses terminal provisioning states", () => {
  it("explains an archived course and its frozen sync control", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [{ ...activeCourse, provisioningStatus: "archived" }],
        }),
      ),
    );
    renderCourses();

    expect(await screen.findByText(/课程已结课归档/)).toBeTruthy();
    expect(screen.getByText("已归档")).toBeTruthy();
  });

  it("explains a failed deletion and keeps the support information reachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        centerResponse({
          courses: [{ ...activeCourse, provisioningStatus: "delete_error" }],
        }),
      ),
    );
    renderCourses();

    expect(await screen.findByText("课程空间删除未完成")).toBeTruthy();
    // The teacher response cannot say whether the delete is still backing off
    // or exhausted, so the card must not promise it will continue on its own.
    expect(screen.queryByText(/继续在后台重试/)).toBeNull();
    expect(screen.getByRole("button", { name: /复制报障信息/ })).toBeTruthy();
    expect(screen.getByText("删除失败")).toBeTruthy();
  });
});

describe("TeacherCourses support information copying", () => {
  const failedCourse: TeacherCourseSummary = {
    ...activeCourse,
    provisioningStatus: "error",
    provisioningUpdatedAt: "2026-08-02T03:04:05Z",
  };

  it("confirms the copy and hands the admin the course and the fault", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(centerResponse({ courses: [failedCourse] })));
    renderCourses();

    (await screen.findByRole("button", { name: /复制报障信息/ })).click();

    expect(await screen.findByRole("status")).toHaveProperty("textContent", "已复制");
    const copied = String(writeText.mock.calls[0]?.[0]);
    expect(copied).toContain("Recovered Course");
    expect(copied).toContain("Canvas 课程 ID：3");
    expect(copied).toContain("课程空间创建失败");
    // Locating information only: no roster, no credentials, no internal ids.
    expect(copied).not.toMatch(/student|token|tenant/i);
  });

  it("offers the text by hand when the clipboard is refused", async () => {
    // A Permissions Policy refusal and a missing API both land here.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(centerResponse({ courses: [failedCourse] })));
    renderCourses();

    (await screen.findByRole("button", { name: /复制报障信息/ })).click();

    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "复制失败，请手动复制以下内容",
    );
    const manual = screen.getByRole("textbox", { name: "报障信息" }) as HTMLTextAreaElement;
    expect(manual.readOnly).toBe(true);
    expect(manual.value).toContain("课程空间创建失败");
    // Focused and selected so a keyboard user needs no extra navigation.
    expect(document.activeElement).toBe(manual);
  });
});
