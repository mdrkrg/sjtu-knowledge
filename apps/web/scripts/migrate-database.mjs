import "./load-env.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const databasePath = process.env.DATABASE_PATH ?? "./data/sjtu-knowledge.db";
const sqlite = new Database(databasePath);
sqlite.pragma("foreign_keys = ON");
sqlite.pragma("busy_timeout = 5000");

const hasTable = (name) =>
  sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !==
  undefined;

const migrationSql = (file) =>
  readFileSync(path.join(import.meta.dirname, "..", "drizzle", file), "utf8")
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean);

try {
  sqlite.transaction(() => {
    const createdBaseSchema = !hasTable("chat_sessions");
    if (createdBaseSchema) {
      for (const statement of migrationSql("0000_productive_silk_fever.sql"))
        sqlite.exec(statement);
    }

    if (!hasTable("app_auth_sessions")) {
      const legacySessions = sqlite
        .prepare("SELECT COUNT(*) AS count FROM chat_sessions")
        .get().count;
      const legacyMessages = sqlite
        .prepare("SELECT COUNT(*) AS count FROM chat_messages")
        .get().count;
      const hasLegacyData = legacySessions > 0 || legacyMessages > 0;
      if (!createdBaseSchema && hasLegacyData) {
        throw new Error(
          "Legacy session data requires owner attribution; run pnpm --filter @sjtu-knowledge/web db:migrate:sessions",
        );
      }
      for (const statement of migrationSql("0001_session_management_repair.sql"))
        sqlite.exec(statement);
    }

    if (!hasTable("app_oauth_transactions")) {
      for (const statement of migrationSql("0002_oauth_login.sql")) sqlite.exec(statement);
    }

    const indexes = new Set(
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all()
        .map(({ name }) => name),
    );
    if (
      !indexes.has("ix_app_auth_sessions_idle_expires_at") ||
      !indexes.has("ix_app_auth_sessions_revoked_at")
    ) {
      for (const statement of migrationSql("0003_auth_maintenance.sql")) sqlite.exec(statement);
    }

    const messageColumns = new Set(
      sqlite
        .prepare("PRAGMA table_info(chat_messages)")
        .all()
        .map(({ name }) => name),
    );
    if (
      !messageColumns.has("citation_status") ||
      !messageColumns.has("citation_diagnostics_json") ||
      !hasTable("chat_retrieval_snapshots")
    ) {
      for (const statement of migrationSql("0004_reference_highlight_v2.sql"))
        sqlite.exec(statement);
    }

    const cardColumns = new Set(
      sqlite
        .prepare("PRAGMA table_info(workspace_cards)")
        .all()
        .map(({ name }) => name),
    );
    const cardSourceMigration = migrationSql("0005_workspace_card_sources.sql");
    if (!cardColumns.has("source_session_id")) sqlite.exec(cardSourceMigration[0]);
    if (!cardColumns.has("source_message_id")) sqlite.exec(cardSourceMigration[1]);

    const sessionColumns = new Set(
      sqlite
        .prepare("PRAGMA table_info(chat_sessions)")
        .all()
        .map(({ name }) => name),
    );
    const forkLineageMigration = migrationSql("0006_session_fork_lineage.sql");
    if (!sessionColumns.has("source_session_id")) sqlite.exec(forkLineageMigration[0]);
    if (!sessionColumns.has("source_message_id")) sqlite.exec(forkLineageMigration[1]);

    const userScopedCardColumns = new Set(
      sqlite
        .prepare("PRAGMA table_info(workspace_cards)")
        .all()
        .map(({ name }) => name),
    );
    if (!userScopedCardColumns.has("user_id")) {
      for (const statement of migrationSql("0007_user_scoped_cards.sql")) sqlite.exec(statement);
    }

    sqlite.exec(
      "CREATE TABLE IF NOT EXISTS app_migrations (name text PRIMARY KEY NOT NULL, applied_at text NOT NULL)",
    );
    sqlite
      .prepare("INSERT OR IGNORE INTO app_migrations (name, applied_at) VALUES (?, ?)")
      .run("session-management-repair-v1", new Date().toISOString());
    sqlite
      .prepare("INSERT OR IGNORE INTO app_migrations (name, applied_at) VALUES (?, ?)")
      .run("oauth-login-v1", new Date().toISOString());
    sqlite
      .prepare("INSERT OR IGNORE INTO app_migrations (name, applied_at) VALUES (?, ?)")
      .run("auth-maintenance-v1", new Date().toISOString());
    sqlite
      .prepare("INSERT OR IGNORE INTO app_migrations (name, applied_at) VALUES (?, ?)")
      .run("reference-highlight-v2", new Date().toISOString());
    sqlite
      .prepare("INSERT OR IGNORE INTO app_migrations (name, applied_at) VALUES (?, ?)")
      .run("workspace-card-sources-v1", new Date().toISOString());
    sqlite
      .prepare("INSERT OR IGNORE INTO app_migrations (name, applied_at) VALUES (?, ?)")
      .run("session-fork-lineage-v1", new Date().toISOString());
    sqlite
      .prepare("INSERT OR IGNORE INTO app_migrations (name, applied_at) VALUES (?, ?)")
      .run("user-scoped-cards-v1", new Date().toISOString());
  })();

  process.stdout.write(`${JSON.stringify({ event: "database.migrations_applied" })}\n`);
} finally {
  sqlite.close();
}
