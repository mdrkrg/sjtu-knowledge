import { rmSync } from "node:fs";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_MAINTENANCE_BACKLOG_RETRY_MS,
  AUTH_MAINTENANCE_BATCH_SIZE,
  AUTH_MAINTENANCE_INTERVAL_MS,
  AUTH_MAINTENANCE_MAX_BATCHES,
  runAuthMaintenance,
  startAuthMaintenanceScheduler,
} from "./maintenance.mjs";

let databasePath = "";
let sqlite: Database.Database;
const now = new Date("2026-07-24T00:00:00.000Z");
const expired = "2026-07-23T00:00:00.000Z";
const active = "2026-07-25T00:00:00.000Z";

beforeEach(() => {
  databasePath = `/tmp/sjtu-auth-maintenance-${crypto.randomUUID()}.db`;
  sqlite = new Database(databasePath);
  sqlite.exec(`
    CREATE TABLE app_oauth_transactions (
      id text PRIMARY KEY, expires_at text NOT NULL, consumed_at text
    );
    CREATE INDEX ix_app_oauth_transactions_expires_at
      ON app_oauth_transactions(expires_at);
    CREATE TABLE app_auth_sessions (
      id text PRIMARY KEY, idle_expires_at text NOT NULL, revoked_at text
    );
    CREATE INDEX ix_app_auth_sessions_idle_expires_at
      ON app_auth_sessions(idle_expires_at);
    CREATE INDEX ix_app_auth_sessions_revoked_at
      ON app_auth_sessions(revoked_at) WHERE revoked_at IS NOT NULL;
  `);
});

afterEach(() => {
  sqlite.close();
  rmSync(databasePath, { force: true });
});

const insertOAuth = (id: string, expiresAt: string, consumedAt: string | null = null) =>
  sqlite
    .prepare("INSERT INTO app_oauth_transactions VALUES (?, ?, ?)")
    .run(id, expiresAt, consumedAt);
const insertSession = (id: string, idleExpiresAt: string, revokedAt: string | null = null) =>
  sqlite
    .prepare("INSERT INTO app_auth_sessions VALUES (?, ?, ?)")
    .run(id, idleExpiresAt, revokedAt);

describe("auth maintenance", () => {
  it("deletes only expired transactions and inactive sessions idempotently", () => {
    insertOAuth("oauth-expired", expired);
    insertOAuth("oauth-consumed", expired, expired);
    insertOAuth("oauth-active", active);
    insertSession("session-revoked", active, expired);
    insertSession("session-idle-expired", expired);
    insertSession("session-active", active);

    expect(runAuthMaintenance(sqlite, now)).toEqual({
      oauthDeleted: 2,
      sessionDeleted: 2,
      backlog: false,
    });
    expect(runAuthMaintenance(sqlite, now)).toEqual({
      oauthDeleted: 0,
      sessionDeleted: 0,
      backlog: false,
    });
    expect(sqlite.prepare("SELECT id FROM app_oauth_transactions").all()).toEqual([
      { id: "oauth-active" },
    ]);
    expect(sqlite.prepare("SELECT id FROM app_auth_sessions").all()).toEqual([
      { id: "session-active" },
    ]);
  });

  it("caps each table at ten batches and reports backlog", () => {
    const total = AUTH_MAINTENANCE_BATCH_SIZE * AUTH_MAINTENANCE_MAX_BATCHES + 1;
    const insert = sqlite.prepare("INSERT INTO app_oauth_transactions VALUES (?, ?, NULL)");
    sqlite.transaction(() => {
      for (let index = 0; index < total; index += 1) insert.run(`oauth-${index}`, expired);
    })();

    expect(runAuthMaintenance(sqlite, now)).toEqual({
      oauthDeleted: AUTH_MAINTENANCE_BATCH_SIZE * AUTH_MAINTENANCE_MAX_BATCHES,
      sessionDeleted: 0,
      backlog: true,
    });
    expect(sqlite.prepare("SELECT count(*) AS count FROM app_oauth_transactions").get()).toEqual({
      count: 1,
    });
  });

  it("caps the combined expired and revoked session paths at ten batches", () => {
    const total = AUTH_MAINTENANCE_BATCH_SIZE * AUTH_MAINTENANCE_MAX_BATCHES + 2;
    const insert = sqlite.prepare("INSERT INTO app_auth_sessions VALUES (?, ?, ?)");
    sqlite.transaction(() => {
      insert.run("expired", expired, null);
      for (let index = 0; index < total - 1; index += 1)
        insert.run(`revoked-${index}`, active, expired);
    })();

    const result = runAuthMaintenance(sqlite, now);
    expect(result.sessionDeleted).toBeLessThanOrEqual(
      AUTH_MAINTENANCE_BATCH_SIZE * AUTH_MAINTENANCE_MAX_BATCHES,
    );
    expect(result.backlog).toBe(true);
  });

  it("keeps a session active when resolve extends its expiry before cleanup", () => {
    insertSession("session-active", expired);
    sqlite
      .prepare("UPDATE app_auth_sessions SET idle_expires_at = ? WHERE id = ?")
      .run(active, "session-active");

    expect(runAuthMaintenance(sqlite, now)).toEqual({
      oauthDeleted: 0,
      sessionDeleted: 0,
      backlog: false,
    });
    expect(sqlite.prepare("SELECT id FROM app_auth_sessions").all()).toEqual([
      { id: "session-active" },
    ]);
  });

  it("uses committed expiry and revocation indexes for cleanup candidates", () => {
    const plans = [
      sqlite
        .prepare(
          "EXPLAIN QUERY PLAN SELECT id FROM app_oauth_transactions WHERE expires_at <= ? LIMIT 500",
        )
        .all(expired),
      sqlite
        .prepare(
          "EXPLAIN QUERY PLAN SELECT id FROM app_auth_sessions WHERE idle_expires_at <= ? LIMIT 500",
        )
        .all(expired),
      sqlite
        .prepare(
          "EXPLAIN QUERY PLAN SELECT id FROM app_auth_sessions INDEXED BY ix_app_auth_sessions_revoked_at WHERE revoked_at IS NOT NULL AND idle_expires_at > ? LIMIT 500",
        )
        .all(expired),
    ];
    const details = plans.flatMap((rows) =>
      rows.flatMap((row) =>
        row && typeof row === "object" && "detail" in row && typeof row.detail === "string"
          ? [row.detail]
          : [],
      ),
    );

    expect(details).toEqual([
      expect.stringContaining("ix_app_oauth_transactions_expires_at"),
      expect.stringContaining("ix_app_auth_sessions_idle_expires_at"),
      expect.stringContaining("ix_app_auth_sessions_revoked_at"),
    ]);
  });

  it("schedules unrefed periodic and backlog retries and recovers after failure", () => {
    insertOAuth("oauth-expired", expired);
    const logs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = [];
    const scheduled: Array<{
      callback: () => void;
      delay: number;
      unref: ReturnType<typeof vi.fn>;
    }> = [];
    const schedule = vi.fn((callback: () => void, delay: number) => {
      const timer = { unref: vi.fn() };
      scheduled.push({ callback, delay, unref: timer.unref });
      return timer;
    });
    const clear = vi.fn();

    const scheduler = startAuthMaintenanceScheduler({
      sqlite,
      log: (level: string, event: string, fields: Record<string, unknown>) =>
        logs.push({ level, event, fields }),
      now: () => now,
      schedule,
      clear,
    });
    expect(scheduler.initial).toEqual({ oauthDeleted: 1, sessionDeleted: 0, backlog: false });
    expect(scheduled[0]?.delay).toBe(AUTH_MAINTENANCE_INTERVAL_MS);
    expect(scheduled[0]?.unref).toHaveBeenCalled();

    sqlite.exec("DROP TABLE app_auth_sessions");
    scheduled[0]?.callback();
    expect(logs.at(-1)).toMatchObject({
      level: "error",
      event: "auth.maintenance.failed",
      fields: {
        oauth_deleted: 0,
        session_deleted: 0,
        backlog: true,
        result: "failure",
        error: { code: "auth_maintenance_failed" },
      },
    });
    expect(scheduled[1]?.delay).toBe(AUTH_MAINTENANCE_BACKLOG_RETRY_MS);

    sqlite.exec(`
      CREATE TABLE app_auth_sessions (
        id text PRIMARY KEY, idle_expires_at text NOT NULL, revoked_at text
      );
    `);
    sqlite.exec(
      "CREATE INDEX ix_app_auth_sessions_revoked_at ON app_auth_sessions(revoked_at) WHERE revoked_at IS NOT NULL",
    );
    scheduled[1]?.callback();
    expect(logs.at(-1)).toMatchObject({
      level: "info",
      event: "auth.maintenance.completed",
      fields: { result: "success", backlog: false },
    });
    scheduler.stop();
    expect(clear).toHaveBeenCalledWith(expect.objectContaining({ unref: expect.any(Function) }));
  });
});
