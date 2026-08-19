import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describeError } from "../errors.js";
import { requireDatabaseUrl, runMigrations } from "./migrate.js";

async function main(): Promise<void> {
  // Mirror the daemon: an ENV_FILE override or a .env next to the working
  // directory, without overwriting variables the shell already exported.
  const envFile = process.env.ENV_FILE ?? ".env";
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  const databaseUrl = requireDatabaseUrl(process.env.DATABASE_URL);
  const migrationsDir = resolve(import.meta.dirname, "../../drizzle");
  const applied = await runMigrations(databaseUrl, migrationsDir);
  process.stdout.write(
    `${JSON.stringify({ event: "database.migrations_applied", files: applied })}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${describeError(error)}\n`);
  process.exitCode = 1;
});
