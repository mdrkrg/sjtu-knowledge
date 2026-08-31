import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptToken, encryptToken, generateSessionToken, hashSessionToken } from "./crypto";
import { requireCsrf } from "./csrf";
import { AuthSessionError, appSessionCookie, clearAppSessionCookie } from "./session";

const encryptionKey = Buffer.alloc(32, 7).toString("base64");

beforeEach(() => {
  process.env.APP_SESSION_ENCRYPTION_KEY = encryptionKey;
});

afterEach(() => {
  delete process.env.APP_SESSION_ENCRYPTION_KEY;
  delete process.env.APP_PUBLIC_ORIGIN;
});

describe("app auth crypto", () => {
  it("creates opaque tokens, deterministic hashes, and authenticated ciphertext", () => {
    const token = generateSessionToken();
    const second = generateSessionToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).not.toBe(token);
    expect(hashSessionToken(token)).toMatch(/^[a-f0-9]{64}$/);

    const ciphertext = encryptToken("upstream-token");
    const secondCiphertext = encryptToken("upstream-token");
    expect(ciphertext).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    expect(secondCiphertext).not.toBe(ciphertext);
    expect(ciphertext).not.toContain("upstream-token");
    expect(decryptToken(ciphertext)).toBe("upstream-token");

    const parts = ciphertext.split(".");
    const tag = parts[3];
    parts[3] = `${tag[0] === "A" ? "B" : "A"}${tag.slice(1)}`;
    expect(() => decryptToken(parts.join("."))).toThrow();
  });
});

describe("CSRF origin validation", () => {
  it("allows safe methods and requires an exact configured origin for unsafe methods", () => {
    process.env.APP_PUBLIC_ORIGIN = "http://localhost:3000";
    expect(() =>
      requireCsrf(new Request("http://localhost:3000/api", { method: "GET" })),
    ).not.toThrow();
    expect(() =>
      requireCsrf(
        new Request("http://localhost:3000/api", {
          method: "POST",
          headers: { origin: "http://localhost:3000" },
        }),
      ),
    ).not.toThrow();
    expect(() =>
      requireCsrf(
        new Request("http://localhost:3000/api", {
          method: "POST",
          headers: { origin: "http://localhost:3000.evil.test" },
        }),
      ),
    ).toThrowError(new AuthSessionError("CSRF_REJECTED"));
  });
});

describe("session cookie attributes", () => {
  beforeEach(() => {
    delete process.env.SESSION_COOKIE_SAMESITE;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("stays first-party Lax in development by default", () => {
    vi.stubEnv("NODE_ENV", "test");
    const token = generateSessionToken();
    expect(appSessionCookie(token)).toBe(`sjtu_session=${token}; Path=/; HttpOnly; SameSite=Lax`);
    expect(clearAppSessionCookie()).not.toContain("Partitioned");
  });

  it("is partitioned third-party context capable in production by default", () => {
    vi.stubEnv("NODE_ENV", "production");
    const token = generateSessionToken();
    expect(appSessionCookie(token)).toBe(
      `__Host-sjtu_session=${token}; Path=/; HttpOnly; SameSite=None; Secure; Partitioned`,
    );
    expect(clearAppSessionCookie()).toContain(
      "__Host-sjtu_session=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0",
    );
  });

  it("honors a SameSite override for local third-party debugging", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_COOKIE_SAMESITE", "Lax");
    const token = generateSessionToken();
    expect(appSessionCookie(token)).toBe(
      `__Host-sjtu_session=${token}; Path=/; HttpOnly; SameSite=Lax; Secure`,
    );
  });

  it("partitions a dev override of None", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_COOKIE_SAMESITE", "None");
    const token = generateSessionToken();
    expect(appSessionCookie(token)).toContain("SameSite=None; Secure; Partitioned");
  });

  it("ignores unknown SameSite overrides", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("SESSION_COOKIE_SAMESITE", "Bogus");
    const token = generateSessionToken();
    expect(appSessionCookie(token)).toContain("SameSite=Lax");
  });
});
