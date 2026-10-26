import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import type { E2eConfig } from "./config";
import { runContainerOnce } from "./container";
import { resolveComposeCommand, run, waitForPostgres } from "./exec";

/** Prepare every generated source-mode input before databases or dev servers start. */
export async function prepareSourceWorkspace(config: E2eConfig): Promise<void> {
  // Image mode ships prebuilt images and runs migrations from them, so no
  // working-tree package or generated Web asset is needed.
  if (config.appMode === "image") return;

  // A stale provisioning-core silently drops newer columns (e.g.
  // lti_context_id) from every write. Rebuild package outputs only when stale
  // so Vite's dependency cache and cold dev boots stay warm.
  await buildIfStale(config, "@sjtu-knowledge/weknora-sdk", "packages/weknora-sdk");
  await buildIfStale(config, "@sjtu-knowledge/provisioning-core", "packages/provisioning-core");
  await buildIfStale(config, "@sjtu-knowledge/frontend-utils", "packages/frontend-utils");

  // Panda outputs are gitignored and therefore absent in a fresh checkout.
  // Generate them once here instead of on every startWeb call; specs launch
  // extra Web instances for configuration-gating cases.
  for (const script of ["codegen", "cssgen"]) {
    await run("pnpm", ["--filter", "@sjtu-knowledge/web", "run", script], {
      cwd: config.repoRoot,
      timeoutMs: 300_000,
    });
  }
}

function newestMtimeBelow(root: string, relative: string): number {
  const newest = (current: string): number => {
    let latest = statSync(current).mtimeMs;
    if (!statSync(current).isDirectory()) return latest;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      latest = Math.max(latest, newest(path.join(current, entry.name)));
    }
    return latest;
  };
  return newest(path.join(root, relative));
}

async function buildIfStale(
  config: E2eConfig,
  packageName: string,
  packageDir: string,
): Promise<void> {
  const distDir = path.join(config.repoRoot, packageDir, "dist");
  const marker = path.join(distDir, ".e2e-built");
  const sourceNewest = Math.max(
    newestMtimeBelow(config.repoRoot, path.join(packageDir, "src")),
    newestMtimeBelow(config.repoRoot, path.join(packageDir, "package.json")),
  );
  if (existsSync(marker) && statSync(marker).mtimeMs > sourceNewest) return;
  await run("pnpm", ["--filter", packageName, "run", "build"], {
    cwd: config.repoRoot,
    timeoutMs: 300_000,
  });
  mkdirSync(distDir, { recursive: true });
  writeFileSync(marker, "");
}

/** Bring up the two throwaway Postgres instances from compose.dev.yaml. */
export async function upTestDatabases(config: E2eConfig): Promise<void> {
  const compose = await resolveComposeCommand(process.env.LTI_E2E_COMPOSE_COMMAND, {
    cwd: config.repoRoot,
  });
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
  if (config.appMode === "image") {
    await runContainerOnce(config, {
      image: config.webImage,
      args: ["node", ".output/migrate-database.mjs"],
      env: { DATABASE_URL: config.webDbUrl, NODE_ENV: "production" },
    });
    return;
  }
  await run(process.execPath, ["scripts/migrate-database.mjs"], {
    cwd: path.join(config.repoRoot, "apps", "web"),
    env: { ...process.env, DATABASE_URL: config.webDbUrl },
  });
}

export async function migrateProvisioningDatabase(config: E2eConfig): Promise<void> {
  if (config.appMode === "image") {
    await runContainerOnce(config, {
      image: config.daemonImage,
      args: ["node", "../../packages/provisioning-core/dist/db/migrate-cli.js"],
      env: { DATABASE_URL: config.provisioningDbUrl, NODE_ENV: "production" },
    });
    return;
  }
  const migrateCli = path.join(
    config.repoRoot,
    "packages",
    "provisioning-core",
    "dist",
    "db",
    "migrate-cli.js",
  );
  if (!existsSync(migrateCli)) {
    throw new Error(
      "provisioning-core migrate-cli missing; prepareSourceWorkspace must run before migrations",
    );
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
