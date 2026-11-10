import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const containerName = `sjtu-knowledge-test-${randomUUID()}`;
const password = randomUUID();
let cleaned = false;

// The same container CLI works for both providers; pick whichever is installed.
const provider = ["docker", "podman"].find((candidate) => {
  const probe = spawnSync(candidate, ["version", "--format", "{{.Client.Version}}"], {
    stdio: "ignore",
  });
  return probe.status === 0;
});
if (!provider) throw new Error("no container runtime found; install docker or podman");

function container(args, options = {}) {
  const result = spawnSync(provider, args, { encoding: "utf8", ...options });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `${provider} ${args[0]} failed`);
  }
  return result.stdout.trim();
}

function cleanup() {
  if (cleaned) return;
  cleaned = true;
  spawnSync(provider, ["rm", "--force", containerName], { stdio: "ignore" });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.once(signal, () => {
    cleanup();
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
  });
}
process.on("exit", cleanup);

try {
  container([
    "run",
    "--detach",
    "--rm",
    "--name",
    containerName,
    "--env",
    `POSTGRES_PASSWORD=${password}`,
    "--env",
    "POSTGRES_DB=sjtu_knowledge_test",
    "--publish",
    "127.0.0.1::5432",
    "postgres:18-alpine",
  ]);

  let consecutiveReadyChecks = 0;
  for (let attempt = 0; attempt < 60 && consecutiveReadyChecks < 2; attempt += 1) {
    const result = spawnSync(
      provider,
      ["exec", containerName, "pg_isready", "-U", "postgres", "-d", "sjtu_knowledge_test"],
      { stdio: "ignore" },
    );
    consecutiveReadyChecks = result.status === 0 ? consecutiveReadyChecks + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (consecutiveReadyChecks < 2)
    throw new Error("Temporary PostgreSQL did not become ready within 30 seconds");

  const mapping = container(["port", containerName, "5432/tcp"]);
  const port = mapping.slice(mapping.lastIndexOf(":") + 1);
  if (!/^\d+$/.test(port)) throw new Error(`Unexpected PostgreSQL port mapping: ${mapping}`);
  const databaseUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/sjtu_knowledge_test`;
  const environment = { ...process.env, DATABASE_URL: databaseUrl, TEST_DATABASE_URL: databaseUrl };

  const migration = spawnSync(process.execPath, ["scripts/migrate-database.mjs"], {
    cwd: new URL("..", import.meta.url),
    env: environment,
    stdio: "inherit",
  });
  if (migration.status !== 0) process.exitCode = migration.status ?? 1;
  else {
    const tests = spawn("pnpm", ["exec", "vitest", "run", "--config", "vite.db.config.ts"], {
      cwd: new URL("..", import.meta.url),
      env: environment,
      stdio: "inherit",
    });
    process.exitCode = await new Promise((resolve) =>
      tests.on("exit", (code) => resolve(code ?? 1)),
    );
  }
} finally {
  cleanup();
}
