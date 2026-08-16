import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDatabase } from "../db/client";
import {
  AUTH_MAINTENANCE_BACKLOG_RETRY_MS,
  AUTH_MAINTENANCE_BATCH_SIZE,
  AUTH_MAINTENANCE_INTERVAL_MS,
  AUTH_MAINTENANCE_MAX_BATCHES,
  runAuthMaintenance,
  startAuthMaintenanceScheduler,
} from "./maintenance.mjs";

const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:5433/sjtu_knowledge_test";

const now = new Date("2026-07-24T00:00:00.000Z");
const expired = "2026-07-23T00:00:00.000Z";
const active = "2026-07-25T00:00:00.000Z";

let database: ReturnType<typeof getDatabase>;

beforeEach(async () => {
  process.env.DATABASE_URL = databaseUrl;
  database = getDatabase();

  await database.pool.query("TRUNCATE TABLE app_oauth_transactions, app_auth_sessions");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await closeDatabase();
  delete process.env.DATABASE_URL;
});

const insertOAuth = async (id: string, expiresAt: string, consumedAt: string | null = null) => {
  await database.pool.query(
    `INSERT INTO app_oauth_transactions (id, token_hash, state_hash, nonce_ciphertext, created_at, expires_at, consumed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, `token-${id}`, `state-${id}`, `nonce-${id}`, expiresAt, expiresAt, consumedAt],
  );
};

const insertSession = async (
  id: string,
  idleExpiresAt: string,
  revokedAt: string | null = null,
) => {
  await database.pool.query(
    `INSERT INTO app_auth_sessions (id, token_hash, user_id, access_token_ciphertext, refresh_token_ciphertext, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at)
     VALUES ($1, $2, 'user-1', 'access', 'refresh', $3, $4, $5, $6, $7)`,
    [id, `token-${id}`, idleExpiresAt, idleExpiresAt, idleExpiresAt, idleExpiresAt, revokedAt],
  );
};

describe("auth maintenance", () => {
  it("deletes only expired transactions and inactive sessions idempotently", async () => {
    await insertOAuth("oauth-expired", expired);
    await insertOAuth("oauth-consumed", expired, expired);
    await insertOAuth("oauth-active", active);
    await insertSession("session-revoked", active, expired);
    await insertSession("session-idle-expired", expired);
    await insertSession("session-active", active);

    expect(await runAuthMaintenance(getDatabase(), now)).toEqual({
      oauthDeleted: 2,
      sessionDeleted: 2,
      backlog: false,
    });

    expect(await runAuthMaintenance(getDatabase(), now)).toEqual({
      oauthDeleted: 0,
      sessionDeleted: 0,
      backlog: false,
    });

    const oauthRows = await database.pool.query<{ id: string }>(
      "SELECT id FROM app_oauth_transactions",
    );
    expect(oauthRows.rows).toEqual([{ id: "oauth-active" }]);

    const sessionRows = await database.pool.query<{ id: string }>(
      "SELECT id FROM app_auth_sessions",
    );
    expect(sessionRows.rows).toEqual([{ id: "session-active" }]);
  });

  it("caps each table at ten batches and reports backlog", async () => {
    const total = AUTH_MAINTENANCE_BATCH_SIZE * AUTH_MAINTENANCE_MAX_BATCHES + 1;
    const values: string[] = [];
    const parameters: string[] = [];

    for (let index = 0; index < total; index += 1) {
      const offset = index * 6;
      values.push(
        `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, NULL)`,
      );
      parameters.push(
        `oauth-${index}`,
        `token-${index}`,
        `state-${index}`,
        `nonce-${index}`,
        expired,
        expired,
      );
    }

    await database.pool.query(
      `INSERT INTO app_oauth_transactions (id, token_hash, state_hash, nonce_ciphertext, created_at, expires_at, consumed_at)
       VALUES ${values.join(", ")}`,
      parameters,
    );

    expect(await runAuthMaintenance(getDatabase(), now)).toEqual({
      oauthDeleted: AUTH_MAINTENANCE_BATCH_SIZE * AUTH_MAINTENANCE_MAX_BATCHES,
      sessionDeleted: 0,
      backlog: true,
    });

    const count = await database.pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM app_oauth_transactions",
    );
    expect(count.rows).toEqual([{ count: 1 }]);
  });

  it("caps the combined expired and revoked session paths at ten batches", async () => {
    const total = AUTH_MAINTENANCE_BATCH_SIZE * AUTH_MAINTENANCE_MAX_BATCHES + 2;
    const values: string[] = [];
    const parameters: Array<string | null> = [];

    values.push("($1, $2, 'user-1', 'access', 'refresh', $3, $4, $5, $6, $7)");
    parameters.push("expired", "token-expired", expired, expired, expired, expired, null);

    for (let index = 0; index < total - 1; index += 1) {
      const offset = index * 7 + 7;
      values.push(
        `($${offset + 1}, $${offset + 2}, 'user-1', 'access', 'refresh', $${offset + 3}, $${offset + 4}, $${offset + 5}, $${offset + 6}, $${offset + 7})`,
      );
      parameters.push(
        `revoked-${index}`,
        `token-revoked-${index}`,
        active,
        active,
        active,
        active,
        expired,
      );
    }

    await database.pool.query(
      `INSERT INTO app_auth_sessions (id, token_hash, user_id, access_token_ciphertext, refresh_token_ciphertext, created_at, last_seen_at, idle_expires_at, absolute_expires_at, revoked_at)
       VALUES ${values.join(", ")}`,
      parameters,
    );

    const result = await runAuthMaintenance(getDatabase(), now);

    expect(result.sessionDeleted).toBeLessThanOrEqual(
      AUTH_MAINTENANCE_BATCH_SIZE * AUTH_MAINTENANCE_MAX_BATCHES,
    );
    expect(result.backlog).toBe(true);
  });

  it("keeps a session active when resolve extends its expiry before cleanup", async () => {
    await insertSession("session-active", expired);

    await database.pool.query(
      `
        UPDATE app_auth_sessions
        SET idle_expires_at = $1
        WHERE id = $2
      `,
      [active, "session-active"],
    );

    expect(await runAuthMaintenance(getDatabase(), now)).toEqual({
      oauthDeleted: 0,
      sessionDeleted: 0,
      backlog: false,
    });

    const rows = await database.pool.query<{ id: string }>("SELECT id FROM app_auth_sessions");
    expect(rows.rows).toEqual([{ id: "session-active" }]);
  });

  it("keeps committed expiry and revocation indexes", async () => {
    const indexes = await database.pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
      [
        [
          "ix_app_oauth_transactions_expires_at",
          "ix_app_auth_sessions_idle_expires_at",
          "ix_app_auth_sessions_revoked_at",
        ],
      ],
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        "ix_app_oauth_transactions_expires_at",
        "ix_app_auth_sessions_idle_expires_at",
        "ix_app_auth_sessions_revoked_at",
      ]),
    );
  });

  it("schedules unrefed periodic and backlog retries and recovers after failure", async () => {
    await insertOAuth("oauth-expired", expired);

    const logs: Array<{
      level: string;
      event: string;
      fields: Record<string, unknown>;
    }> = [];

    const scheduled: Array<{
      callback: () => void;
      delay: number;
      unref: ReturnType<typeof vi.fn>;
    }> = [];

    const schedule = vi.fn((callback: () => void, delay: number) => {
      const timer = { unref: vi.fn() };
      scheduled.push({
        callback,
        delay,
        unref: timer.unref,
      });
      return timer;
    });

    const clear = vi.fn();

    const scheduler = startAuthMaintenanceScheduler({
      database: getDatabase(),
      log: (level: string, event: string, fields: Record<string, unknown>) =>
        logs.push({ level, event, fields }),
      now: () => now,
      schedule,
      clear,
    });

    expect(await scheduler.initial).toEqual({
      oauthDeleted: 1,
      sessionDeleted: 0,
      backlog: false,
    });
    expect(scheduled[0]?.delay).toBe(AUTH_MAINTENANCE_INTERVAL_MS);
    expect(scheduled[0]?.unref).toHaveBeenCalled();

    const querySpy = vi.spyOn(database.pool, "query");
    querySpy.mockRejectedValueOnce(new Error("forced maintenance failure"));

    await scheduled[0]?.callback();
    querySpy.mockRestore();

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

    await scheduled[1]?.callback();

    expect(logs.at(-1)).toMatchObject({
      level: "info",
      event: "auth.maintenance.completed",
      fields: {
        result: "success",
        backlog: false,
      },
    });

    await scheduler.stop();

    expect(clear).toHaveBeenCalledWith(
      expect.objectContaining({
        unref: expect.any(Function),
      }),
    );
  });
});
