import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AuthSessionError,
  appSessionCookie,
  authErrorResponse,
  clearAppSessionCookie,
  clearAppSessionCookies,
  readAppSessionToken,
  readAppSessionTokens,
} from "./session";

const tokenA = "A".repeat(43);
const tokenB = "B".repeat(43);

const requestWithCookies = (cookie: string) =>
  new Request("https://app.test/api/auth/session", { headers: { cookie } });

describe("app session replacement contract", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.SESSION_COOKIE_SAMESITE;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("clears both the unpartitioned and the partitioned cookie jars", () => {
    expect(clearAppSessionCookies()).toEqual([
      "__Host-sjtu_session=; Path=/; HttpOnly; SameSite=None; Secure; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
      "__Host-sjtu_session=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    ]);
    expect(clearAppSessionCookie({ partitioned: false })).not.toContain("Partitioned");
    expect(appSessionCookie(tokenA, { partitioned: false })).not.toContain("Partitioned");
  });

  it("fails closed when more than one distinct session token is presented", () => {
    const request = requestWithCookies(
      `__Host-sjtu_session=${tokenA}; __Host-sjtu_session=${tokenB}`,
    );

    expect(readAppSessionTokens(request)).toEqual([tokenA, tokenB]);
    expect(readAppSessionToken(request)).toBeNull();
  });

  it("accepts a token the browser repeats identically", () => {
    const request = requestWithCookies(
      `__Host-sjtu_session=${tokenA}; __Host-sjtu_session=${tokenA}`,
    );

    expect(readAppSessionToken(request)).toBe(tokenA);
  });

  it("clears both jars when authentication fails", () => {
    const response = authErrorResponse(new AuthSessionError("AUTH_REQUIRED"));

    expect(response?.status).toBe(401);
    expect(response?.headers.getSetCookie()).toEqual(clearAppSessionCookies());
  });
});
