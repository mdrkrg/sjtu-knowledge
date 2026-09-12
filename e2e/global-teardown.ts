import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { resolveConfig } from "./harness/config";
import { stopProcessGroup } from "./harness/exec";

/**
 * Kill processes recorded by global setup and the specs (spec beforeAll hooks
 * boot extra dev servers); fake servers die with this process. Teardown polls
 * group liveness instead of relying on exit promises: the pids are all that
 * survive in the state file, and a beforeAll timeout never returns a handle.
 */
export default async function globalTeardown(): Promise<void> {
  const statePath = path.join(
    resolveConfig().repoRoot,
    "e2e",
    "test-results",
    "harness-state.json",
  );
  if (!existsSync(statePath)) return;
  const state = JSON.parse(readFileSync(statePath, "utf8")) as {
    webPid?: number;
    pids?: number[];
  };
  for (const pid of new Set([...(state.pids ?? []), ...(state.webPid ? [state.webPid] : [])])) {
    await stopProcessGroup(pid);
  }
  rmSync(statePath, { force: true });
}
