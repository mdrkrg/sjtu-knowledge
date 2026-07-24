import "./load-env.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { WeKnoraSession } from "@sjtu-knowledge/weknora-sdk";
import Database from "better-sqlite3";

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required for legacy-owner migration`);
  return value;
};

class MemoryTokens {
  access;
  refresh;
  async getAccessToken() {
    return this.access;
  }
  async getRefreshToken() {
    return this.refresh;
  }
  async setTokens(access, refresh) {
    this.access = access;
    this.refresh = refresh;
  }
  async clear() {
    this.access = undefined;
    this.refresh = undefined;
  }
}

const databasePath = process.env.DATABASE_PATH ?? "./data/sjtu-knowledge.db";
const baseUrl = required("WEKNORA_BASE_URL");
const email = required("WEKNORA_EMAIL");
const password = required("WEKNORA_PASSWORD");
const tokens = new MemoryTokens();
const upstream = new WeKnoraSession({ baseUrl, tokenStore: tokens });
await upstream.login({ email, password });
const identity = await upstream.client.auth.me();
const ownerId = identity.user?.id?.trim();
await tokens.clear();
if (!ownerId) throw new Error("WeKnora auth.me() returned no stable user id");

const sqlite = new Database(databasePath);
sqlite.pragma("foreign_keys = ON");
sqlite.pragma("busy_timeout = 5000");
try {
  const columns = sqlite.prepare("PRAGMA table_info(chat_sessions)").all();
  if (columns.some(({ name }) => name === "user_id")) {
    const invalid = sqlite
      .prepare(
        "SELECT COUNT(*) AS count FROM chat_sessions WHERE user_id = 'migration-pending' OR user_id = ''",
      )
      .get().count;
    if (invalid === 0) {
      process.stdout.write(
        `${JSON.stringify({ event: "session_management.migration_already_applied" })}\n`,
      );
      process.exitCode = 0;
    } else {
      throw new Error("Partial session-management migration detected; restore the database backup");
    }
  } else {
    const migration = readFileSync(
      path.join(import.meta.dirname, "..", "drizzle", "0001_session_management_repair.sql"),
      "utf8",
    );
    const statements = migration
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter(Boolean);
    sqlite.transaction(() => {
      const beforeSessions = sqlite
        .prepare("SELECT COUNT(*) AS count FROM chat_sessions")
        .get().count;
      const beforeMessages = sqlite
        .prepare("SELECT COUNT(*) AS count FROM chat_messages")
        .get().count;
      for (const statement of statements) sqlite.exec(statement);
      sqlite
        .prepare("UPDATE chat_sessions SET user_id = ? WHERE user_id = 'migration-pending'")
        .run(ownerId);
      sqlite
        .prepare(
          `INSERT INTO chat_session_bootstraps (workspace_id, user_id, session_id)
           SELECT workspace_id, user_id, id FROM chat_sessions AS candidate
           WHERE id = (
             SELECT id FROM chat_sessions AS ranked
             WHERE ranked.workspace_id = candidate.workspace_id AND ranked.user_id = candidate.user_id
             ORDER BY updated_at DESC, id DESC LIMIT 1
           )`,
        )
        .run();
      const afterSessions = sqlite
        .prepare("SELECT COUNT(*) AS count FROM chat_sessions")
        .get().count;
      const afterMessages = sqlite
        .prepare("SELECT COUNT(*) AS count FROM chat_messages")
        .get().count;
      const foreignKeys = sqlite.prepare("PRAGMA foreign_key_check").all();
      const invalidOwners = sqlite
        .prepare(
          "SELECT COUNT(*) AS count FROM chat_sessions WHERE user_id IS NULL OR user_id = '' OR user_id = 'migration-pending'",
        )
        .get().count;
      if (
        beforeSessions !== afterSessions ||
        beforeMessages !== afterMessages ||
        foreignKeys.length > 0 ||
        invalidOwners > 0
      ) {
        throw new Error("Post-migration invariant check failed");
      }
      sqlite.exec(
        "CREATE TABLE IF NOT EXISTS app_migrations (name text PRIMARY KEY NOT NULL, applied_at text NOT NULL)",
      );
      sqlite
        .prepare("INSERT INTO app_migrations (name, applied_at) VALUES (?, ?)")
        .run("session-management-repair-v1", new Date().toISOString());
    })();
    process.stdout.write(
      `${JSON.stringify({ event: "session_management.migration_completed", legacy_owner_user_id: ownerId })}\n`,
    );
  }
} finally {
  sqlite.close();
}
