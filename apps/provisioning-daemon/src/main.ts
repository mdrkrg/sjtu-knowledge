import { type CliDeps, runCli } from "./cli.ts";
import { type DaemonConfig, loadConfig } from "./config.ts";
import type { DaemonDeps } from "./deps.ts";
import { runDlqReplay } from "./dlq/replay.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runRosterSweep } from "./roster/sweep.ts";
import { runWatch } from "./watch.ts";

/** Wire real repositories and clients from configuration once implemented. */
function buildDeps(config: DaemonConfig): DaemonDeps {
  void config;
  throw new Error("daemon dependencies are not wired yet");
}

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const deps = buildDeps(config);
  const controller = new AbortController();
  process.on("SIGINT", () => controller.abort());
  process.on("SIGTERM", () => controller.abort());
  const cliDeps: CliDeps = {
    watch: () =>
      runWatch(deps, {
        pollIntervalMs: config.provisionPollIntervalMs,
        sweepIntervalHours: config.rosterSweepIntervalHours,
        signal: controller.signal,
      }),
    provisionPending: () => runProvisionPending(deps),
    rosterSweep: () => runRosterSweep(deps),
    dlqReplay: () =>
      runDlqReplay(deps, {
        baseBackoffMs: config.dlqBaseBackoffMs,
        maxRetries: config.dlqMaxRetries,
      }),
  };
  try {
    process.exitCode = await runCli(process.argv.slice(2), cliDeps);
  } catch (error) {
    // biome-ignore lint/suspicious/noConsole: CLI error reporting is intentional
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

await main();
