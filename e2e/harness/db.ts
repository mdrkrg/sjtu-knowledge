import { existsSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import type { E2eConfig } from "./config";
import { run, waitForPostgres } from "./exec";

/**
 * Resolve the compose provider: docker compose when present, otherwise podman
 * compose (podman delegates to podman-compose). LTI_E2E_COMPOSE_COMMAND
 * overrides with a custom argv, e.g. "podman-compose".
 */
async function resolveComposeCommand(config: E2eConfig): Promise<string[]> {
  const override = process.env.LTI_E2E_COMPOSE_COMMAND?.trim();
  if (override) return override.split(/\s+/);
  const candidates = [
    ["docker", "compose"],
    ["podman", "compose"],
  ];
  for (const candidate of candidates) {
    try {
      await run(candidate[0], [...candidate.slice(1), "version", "--short"], {
        cwd: config.repoRoot,
        timeoutMs: 15_000,
      });
      return candidate;
    } catch {
      // Try the next provider.
    }
  }
  throw new Error(
    "no compose provider found; install docker compose or podman compose, or set LTI_E2E_COMPOSE_COMMAND",
  );
}

/** Bring up the two throwaway Postgres instances from compose.dev.yaml. */
export async function upTestDatabases(config: E2eConfig): Promise<void> {
  const compose = await resolveComposeCommand(config);
  await run(
    compose[0],
    [
      ...compose.slice(1),
      "-f",
      "compose.dev.yaml",
      "--profile",
      "test",
      "up",
      "-d",
      "web-test-db",
      "provisioning-test-db",
    ],
    { cwd: config.repoRoot, timeoutMs: 180_000 },
  );
  await waitForPostgres(config.webDbAdminUrl, 60_000);
  await waitForPostgres(config.provisioningDbAdminUrl, 60_000);
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

export async function recreateDatabase(adminUrl: string, database: string): Promise<void> {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${quoteIdent(database)} WITH (FORCE)`);
    await client.query(`CREATE DATABASE ${quoteIdent(database)}`);
  } finally {
    await client.end();
  }
}

/** Drop and recreate the e2e databases so every run starts from a clean slate. */
export async function resetE2eDatabases(config: E2eConfig): Promise<void> {
  await recreateDatabase(config.webDbAdminUrl, "sjtu_knowledge_e2e");
  await recreateDatabase(config.provisioningDbAdminUrl, "provisioning_e2e");
}

export async function migrateWebDatabase(config: E2eConfig): Promise<void> {
  await run(process.execPath, ["scripts/migrate-database.mjs"], {
    cwd: path.join(config.repoRoot, "apps", "web"),
    env: { ...process.env, DATABASE_URL: config.webDbUrl },
  });
}

export async function migrateProvisioningDatabase(config: E2eConfig): Promise<void> {
  const migrateCli = path.join(
    config.repoRoot,
    "packages",
    "provisioning-core",
    "dist",
    "db",
    "migrate-cli.js",
  );
  if (!existsSync(migrateCli)) {
    await run("pnpm", ["--filter", "@sjtu-knowledge/provisioning-core", "run", "build"], {
      cwd: config.repoRoot,
    });
  }
  await run(process.execPath, [migrateCli], {
    cwd: path.join(config.repoRoot, "apps", "provisioning-daemon"),
    env: { ...process.env, DATABASE_URL: config.provisioningDbUrl },
  });
}

export async function withClient<T>(url: string, body: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await body(client);
  } finally {
    await client.end();
  }
}
