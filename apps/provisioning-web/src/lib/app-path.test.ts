import { afterEach, describe, expect, it, vi } from "vitest";
import { appPath, appRouterBase, stripAppPath } from "./app-path";

afterEach(() => vi.unstubAllEnvs());

describe("application base wiring", () => {
  it("uses the configured base for browser paths", () => {
    vi.stubEnv("BASE_URL", "/provisioning/");
    expect(appPath("/courses?state=ready")).toBe("/provisioning/courses?state=ready");
    expect(appRouterBase()).toBe("/provisioning");
    expect(stripAppPath("/provisioning/api/workspaces")).toBe("/api/workspaces");
  });

  it("is transparent at the root base", () => {
    vi.stubEnv("BASE_URL", "/");
    expect(appPath("courses")).toBe("/courses");
    expect(appRouterBase()).toBeUndefined();
    expect(stripAppPath("/api/workspaces")).toBe("/api/workspaces");
  });
});
