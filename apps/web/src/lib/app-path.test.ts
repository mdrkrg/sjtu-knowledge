import { afterEach, describe, expect, it, vi } from "vitest";
import { appPath, appRouterBase, joinAppPath, stripAppPath } from "./app-path";

afterEach(() => vi.unstubAllEnvs());

describe("joinAppPath", () => {
  it.each([
    ["/", "/", "/"],
    ["/", "/courses?state=ready", "/courses?state=ready"],
    ["/web/", "/", "/web/"],
    ["/web/", "/courses?state=ready", "/web/courses?state=ready"],
    ["/provisioning/", "?embedded=1", "/provisioning/?embedded=1"],
  ])("joins %s and %s", (base, path, expected) => {
    expect(joinAppPath(base, path)).toBe(expected);
  });
});

describe("appPath", () => {
  it("uses the configured application base", () => {
    vi.stubEnv("BASE_URL", "/web/");
    expect(appPath("/documents/1?download=1")).toBe("/web/documents/1?download=1");
    expect(appPath("_server")).toBe("/web/_server");
  });
});

describe("appRouterBase", () => {
  it.each([
    ["/", undefined],
    ["/web/", "/web"],
  ])("maps %s to the router base", (base, expected) => {
    vi.stubEnv("BASE_URL", base);
    expect(appRouterBase()).toBe(expected);
  });
});

describe("stripAppPath", () => {
  it.each([
    ["/web", "/"],
    ["/web/", "/"],
    ["/web/courses?state=ready", "/courses?state=ready"],
    ["/website", "/website"],
  ])("strips the configured base from %s", (pathname, expected) => {
    vi.stubEnv("BASE_URL", "/web/");
    expect(stripAppPath(pathname)).toBe(expected);
  });

  it("leaves root-based paths unchanged", () => {
    vi.stubEnv("BASE_URL", "/");
    expect(stripAppPath("/courses?state=ready")).toBe("/courses?state=ready");
  });
});
