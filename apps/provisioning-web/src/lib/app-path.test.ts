import { afterEach, describe, expect, it, vi } from "vitest";
import { appPath, appRouterBase, joinAppPath, stripAppPath } from "./app-path";

afterEach(() => vi.unstubAllEnvs());

describe("joinAppPath", () => {
  it.each([
    ["/", "/", "/"],
    ["/", "/courses?state=ready", "/courses?state=ready"],
    ["/web/", "/", "/web/"],
    ["/provisioning/", "/", "/provisioning/"],
    ["/provisioning/", "/courses?state=ready", "/provisioning/courses?state=ready"],
  ])("joins %s and %s", (base, path, expected) => {
    expect(joinAppPath(base, path)).toBe(expected);
  });
});

describe("appPath", () => {
  it("uses the configured application base", () => {
    vi.stubEnv("BASE_URL", "/provisioning/");
    expect(appPath("/courses?embedded=1")).toBe("/provisioning/courses?embedded=1");
    expect(appPath("_server")).toBe("/provisioning/_server");
  });
});

describe("appRouterBase", () => {
  it.each([
    ["/", undefined],
    ["/provisioning/", "/provisioning"],
  ])("maps %s to the router base", (base, expected) => {
    vi.stubEnv("BASE_URL", base);
    expect(appRouterBase()).toBe(expected);
  });
});

describe("stripAppPath", () => {
  it.each([
    ["/provisioning", "/"],
    ["/provisioning/", "/"],
    ["/provisioning/courses?state=ready", "/courses?state=ready"],
    ["/provisioning-tools", "/provisioning-tools"],
  ])("strips the configured base from %s", (pathname, expected) => {
    vi.stubEnv("BASE_URL", "/provisioning/");
    expect(stripAppPath(pathname)).toBe(expected);
  });

  it("leaves root-based paths unchanged", () => {
    vi.stubEnv("BASE_URL", "/");
    expect(stripAppPath("/courses?state=ready")).toBe("/courses?state=ready");
  });
});
