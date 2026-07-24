import { Route, Router } from "@solidjs/router";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/workspace/WorkspacePage", () => ({
  WorkspacePage: () => <h2>智能课程资料 AI 助手</h2>,
}));

import { HomePage } from "./HomePage";

describe("HomePage", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows the login gate after an unauthenticated session check and enters after login", async () => {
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
          data: {
            user: { id: "1", username: "Alice", email: "alice@example.com", avatar: "" },
            workspaces: [],
            expires_at: "2026-07-25T00:00:00.000Z",
            absolute_expires_at: "2026-07-31T00:00:00.000Z",
          },
        }),
      );
    vi.stubGlobal("fetch", fetch);
    render(() => (
      <Router>
        <Route path="/" component={HomePage} />
      </Router>
    ));

    const email = await screen.findByRole("textbox", { name: "邮箱" });
    fireEvent.input(email, { target: { value: "alice@example.com" } });
    fireEvent.input(screen.getByLabelText("密码"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));

    await screen.findByRole("heading", { name: "智能课程资料 AI 助手" });
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      "/api/auth/session",
      expect.objectContaining({ method: "GET", credentials: "same-origin" }),
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      "/api/auth/login",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        body: JSON.stringify({ email: "alice@example.com", password: "secret" }),
      }),
    );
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

    fireEvent.input(screen.getByLabelText("密码"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "登录" }));
    await screen.findByRole("button", { name: "退出登录" });
    fireEvent.click(screen.getByRole("button", { name: "退出登录" }));
    await screen.findByRole("button", { name: "登录" });
    await waitFor(() =>
      expect(fetch).toHaveBeenLastCalledWith(
        "/api/auth/logout",
        expect.objectContaining({ method: "POST", credentials: "same-origin" }),
      ),
    );
    expect(storageSpy).not.toHaveBeenCalled();
    storageSpy.mockRestore();
  });
});
