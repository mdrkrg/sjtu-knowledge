import { execFileSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";

let databasePath = "";

afterEach(() => {
  if (databasePath) rmSync(databasePath, { force: true });
});

function migrate(): string {
  return execFileSync(process.execPath, ["scripts/migrate-database.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_PATH: databasePath },
    encoding: "utf8",
  });
}

describe("database migration runner", () => {
  it("adds the OAuth transaction schema to an existing session database idempotently", () => {
    databasePath = `/tmp/sjtu-migrate-${crypto.randomUUID()}.db`;
    copyFileSync("data/sjtu-knowledge.db", databasePath);
    const sqlite = new Database(databasePath);
    sqlite.exec(
      "DROP TABLE app_oauth_transactions; DELETE FROM app_migrations WHERE name = 'oauth-login-v1'",
    );
    sqlite.close();

    expect(migrate()).toContain('"event":"database.migrations_applied"');
    expect(migrate()).toContain('"event":"database.migrations_applied"');

    const migrated = new Database(databasePath, { readonly: true });
    expect(
      migrated
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get("app_oauth_transactions"),
    ).toEqual({ name: "app_oauth_transactions" });
    expect(
      migrated
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name",
        )
        .all("app_oauth_transactions"),
    ).toEqual([
      { name: "ix_app_oauth_transactions_expires_at" },
      { name: "sqlite_autoindex_app_oauth_transactions_1" },
      { name: "ux_app_oauth_transactions_token_hash" },
    ]);
    expect(
      migrated
        .prepare("SELECT count(*) AS count FROM app_migrations WHERE name = ?")
        .get("oauth-login-v1"),
    ).toEqual({ count: 1 });
    migrated.close();
  });
});
