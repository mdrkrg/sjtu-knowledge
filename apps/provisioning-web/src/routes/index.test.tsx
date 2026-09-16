import { MetaProvider } from "@solidjs/meta";
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import Home from "./index";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("Home OAuth callback errors", () => {
  it.each([
    ["canvas_login_failed", /令牌交换或资料读取未成功/],
    ["expired_callback", /授权会话已过期或已被使用/],
    ["invalid_callback", /回调参数不完整/],
    ["canvas_access_denied", /授权被拒绝或取消/],
    ["canvas_authorization_error", /Canvas 返回了授权错误/],
  ])("explains the %s callback failure instead of looping silently", async (code, message) => {
    window.history.replaceState(null, "", `/?error=${code}`);
    render(() => (
      <MetaProvider>
        <Home />
      </MetaProvider>
    ));

    expect(await screen.findByText("登录未完成")).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
  });

  it("renders a generic notice for an unknown error code", async () => {
    window.history.replaceState(null, "", "/?error=surprise");
    render(() => (
      <MetaProvider>
        <Home />
      </MetaProvider>
    ));

    expect(await screen.findByText(/登录过程出现问题/)).toBeTruthy();
  });

  it("stays silent without an error parameter", () => {
    window.history.replaceState(null, "", "/");
    render(() => (
      <MetaProvider>
        <Home />
      </MetaProvider>
    ));

    expect(screen.queryByText("登录未完成")).toBeNull();
  });
});
