import { Route, Router } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindPageSession, notePageSessionEnded, resetPageSession } from "@/lib/session-context";

const embed = vi.hoisted(() => ({ value: false }));

vi.mock("@/shared/embed", () => ({
  isEmbeddedInIframe: () => embed.value,
}));

vi.mock("@/features/workspace/WorkspacePage", () => ({
  WorkspacePage: (props: {
    accountActions: {
      logout(): Promise<void>;
      signingOut(): boolean;
      error(): string | null;
      notice(): string | null;
      dismissNotice(): void;
    };
  }) => (
    <div>
      <h2>课程资料 AI 助手</h2>
      {props.accountActions.error() ? <p role="alert">{props.accountActions.error()}</p> : null}
      {props.accountActions.notice() ? (
        <div role="alert">
          <p>{props.accountActions.notice()}</p>
          <button aria-label="关闭提示" type="button" onClick={props.accountActions.dismissNotice}>
            关闭
          </button>
        </div>
      ) : null}
      <button
        type="button"
        disabled={props.accountActions.signingOut()}
        onClick={() => void props.accountActions.logout()}
      >
        {props.accountActions.signingOut() ? "退出中" : "退出登录"}
      </button>
    </div>
  ),
}));

import { HomePage } from "./HomePage";

describe("HomePage", () => {
  afterEach(() => {
    embed.value = false;
    window.history.replaceState({}, "", "/");
    cleanup();
    vi.unstubAllGlobals();
    resetPageSession();
  });

  it("shows the login gate after an unauthenticated session check and enters after login", async () => {
    let loginBody: unknown;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            error: { code: "UNAUTHORIZED", message: "Sign in required", retryable: false },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { enabled: false, providerDisplayName: "统一认证" },
        }),
      )
      .mockImplementationOnce(async (input: RequestInfo | URL) => {
        loginBody = await (input as Request).clone().json();
        return Response.json({
          success: true,
          data: {
            user: { id: "1", username: "Alice", email: "alice@example.com", avatar: "" },
            workspaces: [],
            expires_at: "2026-07-25T00:00:00.000Z",
            absolute_expires_at: "2026-07-31T00:00:00.000Z",
          },
        });
      });
    vi.stubGlobal("fetch", fetch);
    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    const email = await screen.findByRole("textbox", { name: "邮箱" });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    fireEvent.input(email, { target: { value: "alice@example.com" } });
    fireEvent.input(screen.getByLabelText("密码"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    await screen.findByRole("button", { name: "退出登录" });
    const sessionRequest = fetch.mock.calls[0]?.[0] as Request;
    expect(new URL(sessionRequest.url).pathname).toBe("/api/auth/session");
    expect(sessionRequest.method).toBe("GET");
    expect(sessionRequest.credentials).toBe("same-origin");
    const loginRequest = fetch.mock.calls[2]?.[0] as Request;
    expect(new URL(loginRequest.url).pathname).toBe("/api/auth/login");
    expect(loginRequest.method).toBe("POST");
    expect(loginRequest.credentials).toBe("same-origin");
    expect(loginBody).toEqual({
      email: "alice@example.com",
      password: "secret",
    });
  });

  it("shows nested login errors and logs out without storing tokens", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            error: { code: "UNAUTHORIZED", message: "Sign in required", retryable: false },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { enabled: false, providerDisplayName: "统一认证" },
        }),
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            error: {
              code: "INVALID_CREDENTIALS",
              message: "Invalid email or password",
              retryable: false,
            },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { user: {}, workspaces: [], expires_at: "", absolute_expires_at: "" },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValue(Response.json({ success: true, data: {} }));
    vi.stubGlobal("fetch", fetch);
    const storageSpy = vi.spyOn(Storage.prototype, "setItem");
    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    await screen.findByRole("button", { name: "登录" });
    fireEvent.input(screen.getByRole("textbox", { name: "邮箱" }), {
      target: { value: "alice@example.com" },
    });
    fireEvent.input(screen.getByLabelText("密码"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "邮箱或密码不正确，请重新输入。",
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "登录" }).hasAttribute("disabled")).toBe(false),
    );
    fireEvent.input(screen.getByLabelText("密码"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await screen.findByRole("button", { name: "退出登录" });
    fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
    await screen.findByRole("button", { name: "登录" });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(5));
    const logoutRequest = fetch.mock.calls.at(-1)?.[0] as Request;
    expect(new URL(logoutRequest.url).pathname).toBe("/api/auth/logout");
    expect(logoutRequest.method).toBe("POST");
    expect(logoutRequest.credentials).toBe("same-origin");
    expect(storageSpy).not.toHaveBeenCalled();
    storageSpy.mockRestore();
  });

  it("shows configured OAuth login and removes callback errors from the URL", async () => {
    window.history.replaceState({}, "", "/?oauth_error=oauth_expired");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            error: { code: "AUTH_REQUIRED", message: "Sign in required", retryable: false },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { enabled: true, providerDisplayName: "Campus SSO" },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "统一认证请求已过期，请重试。",
    );
    const oauthButton = await screen.findByRole("button", { name: "使用 Campus SSO 登录" });
    expect(oauthButton.closest("form")).toMatchObject({
      method: "post",
      action: "http://localhost:3000/api/auth/oauth/start",
    });
    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("");
  });

  it("shows LTI handoff failures and removes lti_error from the URL", async () => {
    window.history.replaceState({}, "", "/?lti_error=lti_course_unmapped");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            error: { code: "AUTH_REQUIRED", message: "Sign in required", retryable: false },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { enabled: false },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect((await screen.findByRole("alert")).textContent).toContain("课程尚未开通知识空间。");
    expect(window.location.search).toBe("");
  });

  it("blocks the workspace after a failed course entry until the user continues", async () => {
    window.history.replaceState({}, "", "/?lti_error=lti_no_workspace");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        Response.json({
          success: true,
          data: {
            session_id: "session-1",
            user: { id: "1", username: "Alice", email: "alice@example.com", avatar: "" },
            workspaces: [],
            expires_at: "2026-07-25T00:00:00.000Z",
            absolute_expires_at: "2026-07-31T00:00:00.000Z",
          },
        }),
      ),
    );

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "账号尚未关联知识空间，请联系管理员。",
    );
    expect(screen.queryByRole("button", { name: "退出登录" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "课程资料 AI 助手" })).toBeNull();
    expect(window.location.search).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "继续使用当前知识空间" }));
    expect(await screen.findByRole("button", { name: "退出登录" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps an OAuth callback failure as a dismissible notice", async () => {
    window.history.replaceState({}, "", "/?oauth_error=oauth_expired");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        Response.json({
          success: true,
          data: {
            session_id: "session-1",
            user: { id: "1", username: "Alice", email: "alice@example.com", avatar: "" },
            workspaces: [],
            expires_at: "2026-07-25T00:00:00.000Z",
            absolute_expires_at: "2026-07-31T00:00:00.000Z",
          },
        }),
      ),
    );

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect(await screen.findByRole("button", { name: "退出登录" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("统一认证请求已过期，请重试。");
    expect(window.location.search).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers only a reload when a bound page is rejected on a fresh check", async () => {
    bindPageSession("session-old");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          {
            success: false,
            error: {
              code: "AUTH_SESSION_REPLACED",
              message: "Page session replaced",
              retryable: false,
            },
          },
          { status: 403 },
        ),
      ),
    );

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect(await screen.findByRole("button", { name: "重新载入" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重新连接" })).toBeNull();
  });

  it("stops the workspace once its page session is replaced", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        Response.json({
          success: true,
          data: {
            session_id: "session-2",
            user: { id: "1", username: "Alice", email: "alice@example.com", avatar: "" },
            workspaces: [],
            expires_at: "2026-07-25T00:00:00.000Z",
            absolute_expires_at: "2026-07-31T00:00:00.000Z",
          },
        }),
      ),
    );

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect(await screen.findByRole("button", { name: "退出登录" })).toBeTruthy();

    notePageSessionEnded("AUTH_SESSION_REPLACED");

    expect((await screen.findByRole("alert")).textContent).toContain("请重新载入后继续使用");
    expect(screen.queryByRole("button", { name: "退出登录" })).toBeNull();
    expect(screen.getByRole("button", { name: "重新载入" })).toBeTruthy();
  });

  it("asks an embedded signed-out session to re-enter from Canvas", async () => {
    embed.value = true;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            error: { code: "AUTH_REQUIRED", message: "Sign in required", retryable: false },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { enabled: true, providerDisplayName: "Campus SSO" },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect(
      await screen.findByText("本页面在 Canvas 课程中打开，请从 Canvas 课程重新进入。"),
    ).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "邮箱" })).toBeNull();
    expect(screen.queryByLabelText("密码")).toBeNull();
    expect(screen.queryByRole("button", { name: "登录" })).toBeNull();
    expect(screen.queryByRole("button", { name: "使用 Campus SSO 登录" })).toBeNull();
  });

  it("drops an OAuth callback error inside a frame", async () => {
    embed.value = true;
    window.history.replaceState({}, "", "/?oauth_error=oauth_expired");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            error: { code: "AUTH_REQUIRED", message: "Sign in required", retryable: false },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({
          success: true,
          data: { enabled: true, providerDisplayName: "Campus SSO" },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect(
      await screen.findByText("本页面在 Canvas 课程中打开，请从 Canvas 课程重新进入。"),
    ).toBeTruthy();
    expect(screen.queryByText("统一认证请求已过期，请重试。")).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("keeps an LTI handoff error inside a frame", async () => {
    embed.value = true;
    window.history.replaceState({}, "", "/?lti_error=lti_course_unmapped");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          {
            success: false,
            error: { code: "AUTH_REQUIRED", message: "Sign in required", retryable: false },
          },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(Response.json({ success: true, data: { enabled: false } }));
    vi.stubGlobal("fetch", fetch);

    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    expect((await screen.findByRole("alert")).textContent).toContain("课程尚未开通知识空间。");
    expect(screen.queryByRole("textbox", { name: "邮箱" })).toBeNull();
  });
});
