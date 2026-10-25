import { Route, Router } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

const embed = vi.hoisted(() => ({ value: false }));

vi.mock("@/shared/embed", () => ({
  isEmbeddedInIframe: () => embed.value,
}));

vi.mock("@/features/workspace/WorkspacePage", () => ({
  WorkspacePage: (props: {
    accountActions: { logout(): Promise<void>; signingOut(): boolean; error(): string | null };
  }) => (
    <div>
      <h2>智能课程资料 AI 助手</h2>
      {props.accountActions.error() ? <p role="alert">{props.accountActions.error()}</p> : null}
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
          data: { enabled: false, providerDisplayName: "单点登录" },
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
          data: { enabled: false, providerDisplayName: "单点登录" },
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
    expect((await screen.findByRole("alert")).textContent).toContain("Invalid email or password");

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
      "单点登录请求已过期，请重试。",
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

    expect((await screen.findByRole("alert")).textContent).toContain("课程尚未开通知识库服务。");
    expect(window.location.search).toBe("");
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
    expect(screen.queryByText("单点登录请求已过期，请重试。")).toBeNull();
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

    expect((await screen.findByRole("alert")).textContent).toContain("课程尚未开通知识库服务。");
    expect(screen.queryByRole("textbox", { name: "邮箱" })).toBeNull();
  });
});
