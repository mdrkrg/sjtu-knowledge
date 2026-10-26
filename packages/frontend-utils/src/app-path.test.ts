import { describe, expect, it } from "vitest";
import {
  appRouterBase,
  joinApiPath,
  joinAppPath,
  joinPublicAppUrl,
  normalizeBase,
  resolveAppBase,
  stripAppPath,
} from "./app-path";

describe("normalizeBase", () => {
  it.each([
    ["", "/"],
    ["/", "/"],
    ["web", "/web/"],
    ["/web", "/web/"],
    ["/web/", "/web/"],
    ["/nested/base/", "/nested/base/"],
  ])("normalizes %s", (base, expected) => {
    expect(normalizeBase(base)).toBe(expected);
  });
});

describe("resolveAppBase", () => {
  it.each([
    [undefined, "/"],
    ["", "/"],
    [" /web ", "/web/"],
    ["/nested/base/", "/nested/base/"],
  ])("resolves %s", (value, expected) => {
    expect(resolveAppBase(value)).toBe(expected);
  });

  it.each([
    "web",
    "//example.com/web",
    "/web?x=1",
    "/web#top",
    "/web\\admin",
  ])("rejects %s", (value) => {
    expect(() => resolveAppBase(value)).toThrow("APP_BASE_PATH must be an absolute URL path");
  });
});

describe("joinAppPath", () => {
  it.each([
    ["/", "/", "/"],
    ["/", "/courses?state=ready", "/courses?state=ready"],
    ["/web/", "/", "/web/"],
    ["/web/", "/courses?state=ready", "/web/courses?state=ready"],
    ["/provisioning/", "?embedded=1", "/provisioning/?embedded=1"],
    ["/web/", "/documents/1?download=1#top", "/web/documents/1?download=1#top"],
    ["/web/", "courses/42/roster", "/web/courses/42/roster"],
  ])("joins %s and %s", (base, path, expected) => {
    expect(joinAppPath(base, path)).toBe(expected);
  });
});

describe("joinApiPath", () => {
  it.each([
    ["/", "workspaces", "/api/workspaces"],
    ["/web/", "/workspaces", "/web/api/workspaces"],
    ["/provisioning/", "api/courses?state=ready", "/provisioning/api/courses?state=ready"],
  ])("joins %s and %s", (base, path, expected) => {
    expect(joinApiPath(base, path)).toBe(expected);
  });
});

describe("joinPublicAppUrl", () => {
  it("combines an origin, application base, and application-relative path", () => {
    expect(joinPublicAppUrl("https://knowledge.example.edu", "/web/", "api/auth/callback")).toBe(
      "https://knowledge.example.edu/web/api/auth/callback",
    );
  });
});

describe("appRouterBase", () => {
  it.each([
    ["/", undefined],
    ["/web/", "/web"],
    ["web", "/web"],
  ])("derives the router base from %s", (base, expected) => {
    expect(appRouterBase(base)).toBe(expected);
  });
});

describe("stripAppPath", () => {
  it.each([
    ["/web/", "/web", "/"],
    ["/web/", "/web/", "/"],
    ["/web/", "/web/courses?state=ready", "/courses?state=ready"],
    ["/web/", "/web#top", "/#top"],
    ["/web/", "/website", "/website"],
    ["/web/", "/api/courses", "/api/courses"],
    ["/provisioning/", "/provisioning/api/courses?page=2", "/api/courses?page=2"],
  ])("strips %s from %s", (base, pathname, expected) => {
    expect(stripAppPath(base, pathname)).toBe(expected);
  });

  it("leaves root-based deployments unchanged", () => {
    expect(stripAppPath("/", "/courses?state=ready")).toBe("/courses?state=ready");
  });
});
