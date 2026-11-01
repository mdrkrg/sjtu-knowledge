import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, getDatabase } from "../db/client";
import { generateSessionToken, hashSessionToken } from "./crypto";
import { requirePrincipal } from "./principal";
import {
  AppSessionTokenProvider,
  AuthSessionError,
  appSessionCookie,
  clearAppSessionCookie,
  createAppSession,
  establishAppSession,
  resolveAppSession,
} from "./session";

const encryptionKey = Buffer.alloc(32, 7).toString("base64");
const environmentKeys = [
  "DATABASE_URL",
  "APP_SESSION_ENCRYPTION_KEY",
  "APP_PUBLIC_ORIGIN",
  "NODE_ENV",
  "SESSION_COOKIE_SAMESITE",
] as const;

let previousEnvironment: Partial<Record<(typeof environmentKeys)[number], string | undefined>>;

beforeEach(async () => {
  previousEnvironment = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));
  if (!process.env.TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is required");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.APP_SESSION_ENCRYPTION_KEY = encryptionKey;
  process.env.APP_PUBLIC_ORIGIN = "http://localhost:3000";
  process.env.NODE_ENV = "test";
  await getDatabase().pool.query("TRUNCATE TABLE app_auth_sessions");
});

afterEach(async () => {
  try {
    await closeDatabase();
  } finally {
    for (const key of environmentKeys) {
      const value = previousEnvironment[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

describe("app sessions", () => {
  it("stores only the token hash and encrypted upstream credentials", async () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    const created = await createAppSession(
      {
        userId: "user-1",
        accessToken: "access-secret",
        refreshToken: "refresh-secret",
        authMethod: "password",
      },
      now,
    );
    const result = await getDatabase().pool.query("SELECT * FROM app_auth_sessions");
    const row = result.rows[0] as Record<string, string>;

    expect(row.token_hash).toBe(hashSessionToken(created.token));
    expect(row.auth_method).toBe("password");
    expect(JSON.stringify(row)).not.toContain(created.token);
    expect(row.access_token_ciphertext).not.toContain("access-secret");
    expect(row.refresh_token_ciphertext).not.toContain("refresh-secret");
    expect(created.session.idleExpiresAt).toBe("2026-01-08T00:00:00.000Z");
    expect(created.session.absoluteExpiresAt).toBe("2026-01-31T00:00:00.000Z");
  });

  it("reads a legacy row without an auth method as password", async () => {
    await getDatabase().pool.query(
      `INSERT INTO app_auth_sessions
         (id, token_hash, user_id, access_token_ciphertext, refresh_token_ciphertext,
          created_at, last_seen_at, idle_expires_at, absolute_expires_at)
       VALUES ($1, $2, 'user-1', '', '', now(), now(), now(), now())`,
      [crypto.randomUUID(), "legacy-token-hash"],
    );

    const result = await getDatabase().pool.query("SELECT auth_method FROM app_auth_sessions");
    expect(result.rows[0]?.auth_method).toBe("password");
  });

  it("rejects an unknown auth method at the database level", async () => {
    await expect(
      getDatabase().pool.query(
        `INSERT INTO app_auth_sessions
           (id, token_hash, user_id, access_token_ciphertext, refresh_token_ciphertext,
            auth_method, created_at, last_seen_at, idle_expires_at, absolute_expires_at)
         VALUES ($1, $2, 'user-1', '', '', 'saml', now(), now(), now(), now())`,
        [crypto.randomUUID(), "invalid-token-hash"],
      ),
    ).rejects.toThrowError(/app_auth_sessions_auth_method_check/);
  });

  it("resolves and rolls a valid idle expiry without extending the absolute expiry", async () => {
    const created = await createAppSession(
      { userId: "user-1", accessToken: "access", refreshToken: "refresh", authMethod: "lti" },
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const request = new Request("http://localhost:3000/api/auth/session", {
      headers: { cookie: `other=value; sjtu_session=${created.token}` },
    });
    const resolved = await resolveAppSession(request, {
      now: new Date("2026-01-07T00:00:00.000Z"),
    });

    expect(resolved).toMatchObject({
      userId: "user-1",
      accessToken: "access",
      refreshToken: "refresh",
      authMethod: "lti",
      expiresAt: "2026-01-14T00:00:00.000Z",
      absoluteExpiresAt: "2026-01-31T00:00:00.000Z",
    });
  });

  it("revokes expired sessions and removes stored upstream credentials", async () => {
    const created = await createAppSession(
      { userId: "user-1", accessToken: "access", refreshToken: "refresh", authMethod: "password" },
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const request = new Request("http://localhost:3000/api/auth/session", {
      headers: { cookie: `sjtu_session=${created.token}` },
    });

    await expect(
      resolveAppSession(request, { now: new Date("2026-01-08T00:00:00.000Z") }),
    ).rejects.toThrowError(new AuthSessionError("AUTH_EXPIRED"));

    const result = await getDatabase().pool.query(
      "SELECT revoked_at, access_token_ciphertext, refresh_token_ciphertext FROM app_auth_sessions",
    );
    const row = result.rows[0] as {
      revoked_at: string | Date;
      access_token_ciphertext: string;
      refresh_token_ciphertext: string;
    };
    expect({
      revoked_at: row.revoked_at instanceof Date ? row.revoked_at.toISOString() : row.revoked_at,
      access_token_ciphertext: row.access_token_ciphertext,
      refresh_token_ciphertext: row.refresh_token_ciphertext,
    }).toEqual({
      revoked_at: "2026-01-08T00:00:00.000Z",
      access_token_ciphertext: "",
      refresh_token_ciphertext: "",
    });
  });

  it("leaves the idle timer alone when the page binding does not match", async () => {
    const created = await createAppSession(
      { userId: "user-1", accessToken: "access", refreshToken: "refresh", authMethod: "password" },
      new Date("2026-01-01T00:00:00.000Z"),
    );
    const request = new Request("http://localhost:3000/api/auth/session", {
      headers: { cookie: `sjtu_session=${created.token}` },
    });
    const timerQuery = "SELECT last_seen_at, idle_expires_at FROM app_auth_sessions";
    const before = await getDatabase().pool.query(timerQuery);

    await expect(
      resolveAppSession(request, {
        now: new Date("2026-01-02T00:00:00.000Z"),
        expectedSessionId: "another-session",
      }),
    ).rejects.toThrowError(new AuthSessionError("AUTH_SESSION_REPLACED"));

    expect((await getDatabase().pool.query(timerQuery)).rows[0]).toEqual(before.rows[0]);
  });

  it("replaces the previous browser session when establishing a new one", async () => {
    const first = await createAppSession({
      userId: "user-1",
      accessToken: "first-access",
      refreshToken: "first-refresh",
      authMethod: "password",
    });
    const firstRequest = new Request("http://localhost:3000/api/auth/lti/handoff", {
      headers: { cookie: `sjtu_session=${first.token}` },
    });

    const established = await establishAppSession(firstRequest, {
      userId: "user-2",
      accessToken: "second-access",
      refreshToken: "second-refresh",
      authMethod: "oauth",
    });

    expect(established.cookies).toEqual([
      clearAppSessionCookie({ partitioned: false }),
      clearAppSessionCookie(),
      appSessionCookie(established.created.token),
    ]);
    await expect(resolveAppSession(firstRequest)).rejects.toThrowError(
      new AuthSessionError("AUTH_REQUIRED"),
    );
    const secondRequest = new Request("http://localhost:3000/api/auth/session", {
      headers: { cookie: `sjtu_session=${established.created.token}` },
    });
    await expect(resolveAppSession(secondRequest)).resolves.toMatchObject({ userId: "user-2" });
  });

  it("adopts tokens persisted by a concurrent refresh without revoking the session", async () => {
    const created = await createAppSession({
      userId: "user-1",
      accessToken: "stale-access",
      refreshToken: "stale-refresh",
      authMethod: "password",
    });
    const request = new Request("http://localhost:3000/api/auth/session", {
      headers: { cookie: `sjtu_session=${created.token}` },
    });
    const first = new AppSessionTokenProvider(await resolveAppSession(request));
    const second = new AppSessionTokenProvider(await resolveAppSession(request));

    await first.setTokens("fresh-access", "fresh-refresh");
    await second.setTokens("superseded-access", "superseded-refresh");

    await expect(second.getAccessToken()).resolves.toBe("fresh-access");
    await expect(second.getRefreshToken()).resolves.toBe("fresh-refresh");
    expect((await resolveAppSession(request)).accessToken).toBe("fresh-access");
  });

  it("emits host-only hardened cookie attributes", () => {
    const token = generateSessionToken();
    expect(appSessionCookie(token)).toBe(`sjtu_session=${token}; Path=/; HttpOnly; SameSite=Lax`);
    expect(clearAppSessionCookie()).toContain("Max-Age=0");
    process.env.NODE_ENV = "production";
    expect(appSessionCookie(token)).toBe(
      `__Host-sjtu_session=${token}; Path=/; HttpOnly; SameSite=None; Secure; Partitioned`,
    );
    expect(clearAppSessionCookie()).toBe(
      "__Host-sjtu_session=; Path=/; HttpOnly; SameSite=None; Secure; Partitioned; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    );
  });

  it("adapts a resolved app session into a request principal", async () => {
    const created = await createAppSession({
      userId: "user-1",
      accessToken: "access-secret",
      refreshToken: "refresh-secret",
      authMethod: "password",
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
      authMethod: "password",
      absoluteExpiresAt: created.session.absoluteExpiresAt,
    });
    expect(Date.parse(principal.expiresAt)).toBeGreaterThanOrEqual(
      Date.parse(created.session.idleExpiresAt),
    );
    await expect(principal.tokenProvider.getAccessToken()).resolves.toBe("access-secret");
  });
});
