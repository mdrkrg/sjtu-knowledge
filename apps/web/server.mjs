import "./scripts/load-env.mjs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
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
if (!validLogLevels.includes(configuredLogLevel))
  throw new Error(`Invalid LOG_LEVEL: ${configuredLogLevel}`);
const publicOrigin = process.env.APP_PUBLIC_ORIGIN;
if (!publicOrigin || new URL(publicOrigin).origin !== publicOrigin)
  throw new Error("APP_PUBLIC_ORIGIN must be an exact URL origin");
const encryptionKey = process.env.APP_SESSION_ENCRYPTION_KEY;
if (!encryptionKey || Buffer.from(encryptionKey, "base64").byteLength !== 32)
  throw new Error("APP_SESSION_ENCRYPTION_KEY must be a 32-byte base64 value");
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const pool = new Pool({ connectionString: databaseUrl });
const authMaintenance = startAuthMaintenanceScheduler({ database: { pool }, log: writeLog });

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
const stop = async () => {
  authMaintenance?.stop();
  await pool.end();
  server.close();
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
