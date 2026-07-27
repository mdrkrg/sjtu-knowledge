import { rmSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, getDatabase } from "../db/client";
import { decryptToken, encryptToken, generateSessionToken, hashSessionToken } from "./crypto";
import { requireCsrf } from "./csrf";
import { requirePrincipal } from "./principal";
import {
  AppSessionTokenProvider,
  AuthSessionError,
  appSessionCookie,
  clearAppSessionCookie,
  createAppSession,
  resolveAppSession,
} from "./session";

let databasePath = "";
const encryptionKey = Buffer.alloc(32, 7).toString("base64");

beforeEach(() => {
  databasePath = `/tmp/sjtu-auth-${crypto.randomUUID()}.db`;
  process.env.DATABASE_PATH = databasePath;
  process.env.APP_SESSION_ENCRYPTION_KEY = encryptionKey;
  process.env.APP_PUBLIC_ORIGIN = "http://localhost:3000";
  process.env.NODE_ENV = "test";
  getDatabase().sqlite.exec(`
    CREATE TABLE app_auth_sessions (
      id text PRIMARY KEY,
      token_hash text NOT NULL UNIQUE,
      user_id text NOT NULL,
      access_token_ciphertext text NOT NULL,
      refresh_token_ciphertext text NOT NULL,
      token_version integer NOT NULL DEFAULT 1,
      created_at text NOT NULL,
      last_seen_at text NOT NULL,
      idle_expires_at text NOT NULL,
      absolute_expires_at text NOT NULL,
      refresh_lease_until text,
      revoked_at text
    );
  `);
});

afterEach(() => {
  closeDatabase();
  rmSync(databasePath, { force: true });
  delete process.env.DATABASE_PATH;
  delete process.env.APP_SESSION_ENCRYPTION_KEY;
  delete process.env.APP_PUBLIC_ORIGIN;
  delete process.env.NODE_ENV;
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

describe("app sessions", () => {
  it("stores only the token hash and encrypted upstream credentials", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    const created = createAppSession(
      { userId: "user-1", accessToken: "access-secret", refreshToken: "refresh-secret" },
      now,
    );
    const row = getDatabase().sqlite.prepare("SELECT * FROM app_auth_sessions").get() as Record<
      string,
      string
    >;

    expect(row.token_hash).toBe(hashSessionToken(created.token));
    expect(JSON.stringify(row)).not.toContain(created.token);
    expect(row.access_token_ciphertext).not.toContain("access-secret");
    expect(row.refresh_token_ciphertext).not.toContain("refresh-secret");
    expect(created.session.idleExpiresAt).toBe("2026-01-08T00:00:00.000Z");
    expect(created.session.absoluteExpiresAt).toBe("2026-01-31T00:00:00.000Z");
  });

  it("resolves and rolls a valid idle expiry without extending the absolute expiry", () => {
    const created = createAppSession(
      { userId: "user-1", accessToken: "access", refreshToken: "refresh" },
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const request = new Request("http://localhost:3000/api/auth/session", {
      headers: { cookie: `other=value; sjtu_session=${created.token}` },
    });
    const resolved = resolveAppSession(request, new Date("2026-01-07T00:00:00.000Z"));

    expect(resolved).toMatchObject({
      userId: "user-1",
      accessToken: "access",
      refreshToken: "refresh",
      expiresAt: "2026-01-14T00:00:00.000Z",
      absoluteExpiresAt: "2026-01-31T00:00:00.000Z",
    });
  });

  it("revokes expired sessions and removes stored upstream credentials", () => {
    const created = createAppSession(
      { userId: "user-1", accessToken: "access", refreshToken: "refresh" },
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const request = new Request("http://localhost:3000/api/auth/session", {
      headers: { cookie: `sjtu_session=${created.token}` },
    });

    expect(() => resolveAppSession(request, new Date("2026-01-08T00:00:00.000Z"))).toThrowError(
      new AuthSessionError("AUTH_EXPIRED"),
    );
    expect(
      getDatabase()
        .sqlite.prepare(
          "SELECT revoked_at, access_token_ciphertext, refresh_token_ciphertext FROM app_auth_sessions",
        )
        .get(),
    ).toEqual({
      revoked_at: "2026-01-08T00:00:00.000Z",
      access_token_ciphertext: "",
      refresh_token_ciphertext: "",
    });
  });

  it("adopts tokens persisted by a concurrent refresh without revoking the session", async () => {
    const created = createAppSession({
      userId: "user-1",
      accessToken: "stale-access",
      refreshToken: "stale-refresh",
    });
    const request = new Request("http://localhost:3000/api/auth/session", {
      headers: { cookie: `sjtu_session=${created.token}` },
    });
    const first = new AppSessionTokenProvider(resolveAppSession(request));
    const second = new AppSessionTokenProvider(resolveAppSession(request));

    await first.setTokens("fresh-access", "fresh-refresh");
    await second.setTokens("superseded-access", "superseded-refresh");

    expect(await second.getAccessToken()).toBe("fresh-access");
    expect(await second.getRefreshToken()).toBe("fresh-refresh");
    expect(resolveAppSession(request).accessToken).toBe("fresh-access");
  });

  it("emits host-only hardened cookie attributes", () => {
    const token = generateSessionToken();
    expect(appSessionCookie(token)).toBe(`sjtu_session=${token}; Path=/; HttpOnly; SameSite=Lax`);
    expect(clearAppSessionCookie()).toContain("Max-Age=0");
    process.env.NODE_ENV = "production";
    expect(appSessionCookie(token)).toBe(
      `__Host-sjtu_session=${token}; Path=/; HttpOnly; SameSite=Lax; Secure`,
    );
  });

  it("adapts a resolved app session into a request principal", async () => {
    const created = createAppSession({
      userId: "user-1",
      accessToken: "access-secret",
      refreshToken: "refresh-secret",
    });
    const request = new Request("http://localhost/api/auth/session", {
      headers: { Cookie: `sjtu_session=${created.token}` },
    });

    const principal = await requirePrincipal(request);
    expect(principal).toMatchObject({
      sessionId: created.session.id,
      userId: "user-1",
      accessToken: "access-secret",
      refreshToken: "refresh-secret",
      absoluteExpiresAt: created.session.absoluteExpiresAt,
    });
    expect(Date.parse(principal.expiresAt)).toBeGreaterThanOrEqual(
      Date.parse(created.session.idleExpiresAt),
    );
    await expect(principal.tokenProvider.getAccessToken()).resolves.toBe("access-secret");
  });
});

describe("CSRF origin validation", () => {
  it("allows safe methods and requires an exact configured origin for unsafe methods", () => {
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
