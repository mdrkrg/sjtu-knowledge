import { type CliDeps, runCli } from "./cli.ts";
import { loadConfig } from "./config.ts";
import { runDlqReplay } from "./dlq/replay.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runRosterSweep } from "./roster/sweep.ts";
import { buildDeps } from "./server/backends.ts";
import { runWatch } from "./watch.ts";

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  if (config.storage === "memory") {
    // biome-ignore lint/suspicious/noConsole: startup notice is intentional
    console.warn("running with in-memory dev storage; state is lost on restart");
  }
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
