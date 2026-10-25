import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  deletePortalSession: vi.fn(),
  clearPortalSessionCookies: vi.fn(() => ["session=; Max-Age=0"]),
}));

vi.mock("@/server/auth/csrf", () => ({ portalCsrfRejection: () => null }));
vi.mock("@/server/auth/session", () => ({
  deletePortalSession: fixture.deletePortalSession,
  clearPortalSessionCookies: fixture.clearPortalSessionCookies,
}));

import { POST as logout } from "./api/auth/logout";
import { GET as authorize } from "./authorize";

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("base-aware compatibility redirects", () => {
  it("preserves root deployment redirects", async () => {
    vi.stubEnv("BASE_URL", "/");

    const authorizeResponse = authorize();
    expect(authorizeResponse.status).toBe(308);
    expect(authorizeResponse.headers.get("location")).toBe("/courses");
    expect(
      (
        await logout({
          request: new Request("https://portal.test/api/auth/logout", { method: "POST" }),
        })
      ).headers.get("location"),
    ).toBe("/");
  });

  it("keeps compatibility and logout redirects inside a non-root base", async () => {
    vi.stubEnv("BASE_URL", "/provisioning/");

    const authorizeResponse = authorize();
    expect(authorizeResponse.status).toBe(308);
    expect(authorizeResponse.headers.get("location")).toBe("/provisioning/courses");
    expect(
      (
        await logout({
          request: new Request("https://portal.test/provisioning/api/auth/logout", {
            method: "POST",
          }),
        })
      ).headers.get("location"),
    ).toBe("/provisioning/");
  });
});
