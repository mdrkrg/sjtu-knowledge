import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runMigrations } from "./migrate.js";

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl === "") {
    throw new Error("DATABASE_URL is required");
  }
  const migrationsDir = resolve(fileURLToPath(import.meta.url), "../../drizzle");
  const applied = await runMigrations(databaseUrl, migrationsDir);
  process.stdout.write(
    `${JSON.stringify({ event: "database.migrations_applied", files: applied })}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
