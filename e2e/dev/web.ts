import { mkdirSync } from "node:fs";
import path from "node:path";
import { startEchoOpenAI } from "../fakes/openai.ts";
import type { FakeServer } from "../fakes/support.ts";
import { startFakeWeknora } from "../fakes/weknora.ts";
import { WEB_FAKE_ACCOUNTS, WEB_FAKE_PASSWORD } from "../fakes/weknora-web.ts";
import {
  ensurePortAvailable,
  type ProcessHandle,
  resolveComposeCommand,
  run,
  startProcess,
  stopProcess,
  waitForPostgres,
  waitForUrl,
} from "../harness/exec.ts";
import { resolveDevWebConfig } from "./config.ts";

async function main() {
  const config = resolveDevWebConfig();
  mkdirSync(config.logDir, { recursive: true });
  const controller = new AbortController();
  const stopped = new Promise<void>((resolve) => {
    controller.signal.addEventListener("abort", () => resolve(), { once: true });
  });
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const fakes: FakeServer[] = [];
  let web: ProcessHandle | undefined;
  const runCommand = (command: string, args: string[]) =>
    run(command, args, {
      cwd: config.repoRoot,
      env: config.webEnv,
      timeoutMs: 300_000,
      signal: controller.signal,
    });
  try {
    for (const port of [config.webPort, config.webPort + 1, config.webPort + 2]) {
      await ensurePortAvailable(port);
    }
    const compose = await resolveComposeCommand(process.env.WEB_FAKE_COMPOSE_COMMAND, {
      cwd: config.repoRoot,
      signal: controller.signal,
    });
    process.stdout.write("Starting persistent local fake database and preparing Web…\n");
    await runCommand(compose[0], [
      ...compose.slice(1),
      "-f",
      "compose.dev.yaml",
      "--profile",
      "dev-fake",
      "up",
      "-d",
      "web-fake-db",
    ]);
    await waitForPostgres(config.databaseUrl, 60_000, controller.signal);
    for (const [workspace, script] of [
      ["@sjtu-knowledge/weknora-sdk", "build"],
      ["@sjtu-knowledge/web", "codegen"],
      ["@sjtu-knowledge/web", "cssgen"],
      ["@sjtu-knowledge/web", "db:migrate"],
    ]) {
      await runCommand("pnpm", ["--filter", workspace, "run", script]);
    }
    controller.signal.throwIfAborted();
    fakes.push(
      await startFakeWeknora({
        port: config.webPort + 1,
        ltiSharedSecret: "local-disabled",
        platformApiKey: "local-only",
        web: true,
      }),
    );
    fakes.push(await startEchoOpenAI({ port: config.webPort + 2 }));
    controller.signal.throwIfAborted();
    // Vite ignores the HOST env var, so bind the dev listener explicitly.
    web = startProcess(
      "web-fake",
      "pnpm",
      ["exec", "vite", "dev", "--host", "127.0.0.1", "--port", String(config.webPort)],
      {
        cwd: path.join(config.repoRoot, "apps", "web"),
        env: config.webEnv,
        logDir: config.logDir,
        recordState: false,
      },
    );
    process.stdout.write(`Web log: ${web.logPath}\n`);
    const exited = web.exitCode.then((code) => {
      if (!controller.signal.aborted)
        throw new Error(`Web exited unexpectedly (${code}); see ${web?.logPath}`);
    });
    await Promise.race([
      waitForUrl(config.origin, 120_000, "local Web", controller.signal),
      exited,
    ]);
    controller.signal.throwIfAborted();
    const root = await fetch(config.origin, { signal: controller.signal });
    if (root.status !== 200)
      throw new Error(`Web root returned ${root.status}; see ${web.logPath}`);
    process.stdout.write(
      [
        "",
        `Web: ${config.origin}`,
        `Fake WeKnora: ${config.weknoraUrl}`,
        `Echo OpenAI: ${config.openaiUrl}/v1`,
        ...WEB_FAKE_ACCOUNTS.map(
          (account) => `${account.username}: ${account.email} / ${WEB_FAKE_PASSWORD}`,
        ),
        "Database: sjtu_knowledge_dev_fake (persistent; never dropped by this command)",
        "Local-only fake data; no real model, Canvas or WeKnora required.",
        "Ctrl+C stops Web and fakes; PostgreSQL and its volume remain.",
        "",
      ].join("\n"),
    );
    await Promise.race([stopped, exited]);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    controller.abort();
    if (web) await stopProcess(web);
    await Promise.all(fakes.map((fake) => fake.close()));
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

await main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
