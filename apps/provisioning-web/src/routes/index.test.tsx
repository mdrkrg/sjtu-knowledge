import { MetaProvider } from "@solidjs/meta";
import { MemoryRouter, Route } from "@solidjs/router";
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
        <MemoryRouter>
          <Route path="*" component={Home} />
        </MemoryRouter>
      </MetaProvider>
    ));

    expect(await screen.findByText("登录未完成")).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
  });

  it("renders a generic notice for an unknown error code", async () => {
    window.history.replaceState(null, "", "/?error=surprise");
    render(() => (
      <MetaProvider>
        <MemoryRouter>
          <Route path="*" component={Home} />
        </MemoryRouter>
      </MetaProvider>
    ));

    expect(await screen.findByText(/连接过程出现问题/)).toBeTruthy();
  });

  it("renders an exact Canvas control reference as a pill", async () => {
    window.history.replaceState(null, "", "/?error=canvas_access_denied");
    render(() => (
      <MetaProvider>
        <MemoryRouter>
          <Route path="*" component={Home} />
        </MemoryRouter>
      </MetaProvider>
    ));

    const control = await screen.findByText("授权", { selector: "[data-control-pill]" });
    expect(control.textContent).toBe("授权");
  });

  it("stays silent without an error parameter", () => {
    window.history.replaceState(null, "", "/");
    render(() => (
      <MetaProvider>
        <MemoryRouter>
          <Route path="*" component={Home} />
        </MemoryRouter>
      </MetaProvider>
    ));

    expect(screen.queryByText("登录未完成")).toBeNull();
  });
});
