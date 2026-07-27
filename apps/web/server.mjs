import "./scripts/load-env.mjs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { listener } from "./.output/server/index.mjs";
import { startAuthMaintenanceScheduler } from "./src/server/auth/maintenance.mjs";

const writeLog = (level, event, fields = {}) => {
  const record = {
    timestamp: new Date().toISOString(),
    level,
    event,
    service: process.env.SERVICE_NAME ?? "know-log-web",
    environment: process.env.NODE_ENV ?? "production",
    version: process.env.SERVICE_VERSION ?? "development",
    ...fields,
  };
  process.stdout.write(`${JSON.stringify(record)}\n`);
};
const validLogLevels = ["debug", "info", "warn", "error", "fatal"];
const configuredLogLevel = process.env.LOG_LEVEL ?? "info";
if (!validLogLevels.includes(configuredLogLevel)) {
  writeLog("fatal", "service.startup_failed", {
    failure_stage: "configuration",
    error: { type: "ConfigurationError", code: "invalid_log_level" },
  });
  throw new Error(`Invalid LOG_LEVEL: ${configuredLogLevel}`);
}
const publicOrigin = process.env.APP_PUBLIC_ORIGIN;
if (!publicOrigin || new URL(publicOrigin).origin !== publicOrigin) {
  throw new Error("APP_PUBLIC_ORIGIN must be an exact URL origin");
}
const encryptionKey = process.env.APP_SESSION_ENCRYPTION_KEY;
if (!encryptionKey || Buffer.from(encryptionKey, "base64").byteLength !== 32) {
  throw new Error("APP_SESSION_ENCRYPTION_KEY must be a 32-byte base64 value");
}
const startupDatabase = new Database(process.env.DATABASE_PATH ?? "./data/sjtu-knowledge.db", {
  fileMustExist: true,
});
let authMaintenance;
try {
  const requiredTables = new Set([
    "app_auth_sessions",
    "app_oauth_transactions",
    "chat_sessions",
    "chat_messages",
    "chat_turns",
    "chat_session_bootstraps",
  ]);
  for (const { name } of startupDatabase
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()) {
    requiredTables.delete(name);
  }
  const owner = startupDatabase
    .prepare("PRAGMA table_info(chat_sessions)")
    .all()
    .find(({ name }) => name === "user_id");
  const indexes = new Set(
    startupDatabase
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
      .all()
      .map(({ name }) => name),
  );
  if (
    requiredTables.size > 0 ||
    !owner ||
    owner.notnull !== 1 ||
    !indexes.has("ux_chat_messages_session_sequence") ||
    !indexes.has("ux_chat_turns_active_session") ||
    !indexes.has("ux_app_oauth_transactions_token_hash") ||
    !indexes.has("ix_app_oauth_transactions_expires_at") ||
    !indexes.has("ix_app_auth_sessions_idle_expires_at") ||
    !indexes.has("ix_app_auth_sessions_revoked_at")
  ) {
    throw new Error("Required database migrations are missing");
  }
  authMaintenance = startAuthMaintenanceScheduler({
    sqlite: startupDatabase,
    log: writeLog,
  });
} catch (error) {
  startupDatabase.close();
  throw error;
}

const directory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.join(directory, ".output", "public");
const contentTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
]);

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname.startsWith("/_build/")) {
    const assetPath = path.resolve(publicDirectory, `.${url.pathname}`);
    if (assetPath.startsWith(`${publicDirectory}${path.sep}`)) {
      try {
        const asset = await readFile(assetPath);
        response.writeHead(200, {
          "cache-control": "public, immutable, max-age=31536000",
          "content-type": contentTypes.get(path.extname(assetPath)) ?? "application/octet-stream",
        });
        response.end(asset);
        return;
      } catch {
        // The SolidStart listener provides the standard application response.
      }
    }
  }
  listener(request, response);
});
const port = Number(process.env.PORT ?? 3000);
server.on("error", (error) => {
  writeLog("fatal", "service.startup_failed", {
    failure_stage: "listener",
    error: { type: error.name, code: "listener_failed" },
  });
});
server.listen(port, "0.0.0.0", () => {
  writeLog("info", "service.started", { port });
});
const stop = () => {
  authMaintenance?.stop();
  startupDatabase.close();
  server.close();
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
