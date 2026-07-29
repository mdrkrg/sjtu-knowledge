import { execFileSync, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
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
  it("initializes the complete application schema in an empty database", () => {
    databasePath = `/tmp/sjtu-empty-${crypto.randomUUID()}.db`;

    expect(migrate()).toContain('"event":"database.migrations_applied"');
    expect(migrate()).toContain('"event":"database.migrations_applied"');

    const migrated = new Database(databasePath, { readonly: true });
    expect(
      migrated
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all(),
    ).toEqual([
      { name: "app_auth_sessions" },
      { name: "app_migrations" },
      { name: "app_oauth_transactions" },
      { name: "chat_messages" },
      { name: "chat_retrieval_snapshots" },
      { name: "chat_session_bootstraps" },
      { name: "chat_sessions" },
      { name: "chat_turns" },
      { name: "workspace_cards" },
    ]);
    expect(migrated.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(migrated.prepare("SELECT name FROM app_migrations ORDER BY name").all()).toEqual([
      { name: "auth-maintenance-v1" },
      { name: "oauth-login-v1" },
      { name: "reference-highlight-v2" },
      { name: "session-fork-lineage-v1" },
      { name: "session-management-repair-v1" },
      { name: "user-scoped-cards-v1" },
      { name: "workspace-card-sources-v1" },
    ]);
    migrated.close();
  });

  it("preserves legacy data until an authenticated owner migration runs", () => {
    databasePath = `/tmp/sjtu-legacy-${crypto.randomUUID()}.db`;
    const legacy = new Database(databasePath);
    legacy.exec(`
      CREATE TABLE chat_sessions (
        id text PRIMARY KEY NOT NULL, workspace_id integer NOT NULL, title text NOT NULL,
        workflow_id text NOT NULL, auto_title_pending integer DEFAULT false NOT NULL,
        created_at text NOT NULL, updated_at text NOT NULL
      );
      CREATE TABLE chat_messages (
        id text PRIMARY KEY NOT NULL, session_id text NOT NULL, role text NOT NULL,
        parts_json text NOT NULL, references_json text NOT NULL, created_at text NOT NULL
      );
      INSERT INTO chat_sessions VALUES ('legacy', 1, 'Legacy', 'blank', 0, 'now', 'now');
    `);
    legacy.close();

    const result = spawnSync(process.execPath, ["scripts/migrate-database.mjs"], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_PATH: databasePath },
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Legacy session data requires owner attribution");

    const preserved = new Database(databasePath, { readonly: true });
    expect(preserved.prepare("SELECT id FROM chat_sessions").all()).toEqual([{ id: "legacy" }]);
    expect(
      preserved
        .prepare("PRAGMA table_info(chat_sessions)")
        .all()
        .some(({ name }) => name === "user_id"),
    ).toBe(false);
    preserved.close();
  });
  it("adds the OAuth transaction schema to an existing session database idempotently", () => {
    databasePath = `/tmp/sjtu-migrate-${crypto.randomUUID()}.db`;
    migrate();
    const sqlite = new Database(databasePath);
    sqlite.exec(
      "CREATE TABLE IF NOT EXISTS app_migrations (name text PRIMARY KEY NOT NULL, applied_at text NOT NULL); DROP TABLE IF EXISTS app_oauth_transactions; DELETE FROM app_migrations WHERE name = 'oauth-login-v1'",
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

  it("backfills Card owners and removes unverifiable legacy Cards", () => {
    databasePath = `/tmp/sjtu-card-scope-${crypto.randomUUID()}.db`;
    migrate();
    const legacy = new Database(databasePath);
    legacy.exec(`
      DROP INDEX ux_workspace_cards_user_position;
      DROP TABLE workspace_cards;
      CREATE TABLE workspace_cards (
        id text PRIMARY KEY NOT NULL, workspace_id integer NOT NULL, content text NOT NULL,
        position integer NOT NULL, created_at text NOT NULL, updated_at text NOT NULL,
        source_session_id text, source_message_id text
      );
      INSERT INTO chat_sessions (
        id, workspace_id, title, workflow_id, auto_title_pending, created_at, updated_at, user_id
      ) VALUES
        ('alice-session', 42, 'Alice', 'blank', 0, 'now', 'now', 'alice'),
        ('bob-session', 42, 'Bob', 'blank', 0, 'now', 'now', 'bob'),
        ('foreign-session', 43, 'Foreign', 'blank', 0, 'now', 'now', 'alice');
      INSERT INTO workspace_cards VALUES
        ('alice-card', 42, 'Alice', 7, 'now', 'now', 'alice-session', 'message-a'),
        ('bob-card', 42, 'Bob', 7, 'now', 'now', 'bob-session', 'message-b'),
        ('orphan-card', 42, 'Orphan', 8, 'now', 'now', NULL, NULL),
        ('foreign-card', 42, 'Foreign', 9, 'now', 'now', 'foreign-session', 'message-c');
    `);
    legacy.close();

    migrate();

    const migrated = new Database(databasePath, { readonly: true });
    expect(
      migrated
        .prepare("SELECT id, user_id, position FROM workspace_cards ORDER BY user_id, position")
        .all(),
    ).toEqual([
      { id: "alice-card", user_id: "alice", position: 0 },
      { id: "bob-card", user_id: "bob", position: 0 },
    ]);
    expect(
      migrated
        .prepare("PRAGMA table_info(workspace_cards)")
        .all()
        .find(({ name }) => name === "user_id"),
    ).toMatchObject({ notnull: 1 });
    migrated.close();
  });
});
