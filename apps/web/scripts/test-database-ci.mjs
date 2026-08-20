import { spawnSync } from "node:child_process";

if (process.env.CI !== "true") {
  throw new Error("test:db:ci may only run with CI=true");
}
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");

const environment = { ...process.env, DATABASE_URL: databaseUrl, TEST_DATABASE_URL: databaseUrl };
const commands = [
  [process.execPath, ["scripts/wait-for-database.mjs"]],
  [process.execPath, ["scripts/migrate-database.mjs"]],
  ["pnpm", ["exec", "vitest", "run", "--config", "vite.db.config.ts"]],
];

for (const [command, args] of commands) {
  const result = spawnSync(command, args, { env: environment, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
