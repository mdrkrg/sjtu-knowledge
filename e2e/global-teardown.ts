import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { resolveConfig } from "./harness/config";
import { stopProcessGroup } from "./harness/exec";

/**
 * Kill processes recorded by global setup; fake servers die with this
 * process. The pid is all that survives in the state file, so teardown
 * polls group liveness instead of relying on an exit promise.
 */
export default async function globalTeardown(): Promise<void> {
  const statePath = path.join(
    resolveConfig().repoRoot,
    "e2e",
    "test-results",
    "harness-state.json",
  );
  if (!existsSync(statePath)) return;
  const state = JSON.parse(readFileSync(statePath, "utf8")) as { webPid?: number };
  if (state.webPid) await stopProcessGroup(state.webPid);
  rmSync(statePath, { force: true });
}
