import { existsSync, readFileSync, rmSync } from "node:fs";
import { resolveConfig } from "./harness/config";
import { removeContainers } from "./harness/container";
import { type HarnessState, harnessStatePath, stopProcessGroup } from "./harness/exec";

/**
 * Kill processes recorded by global setup and the specs (spec beforeAll hooks
 * boot extra dev servers) and remove any containers started in image mode;
 * fake servers die with this process. Teardown polls group liveness instead of
 * relying on exit promises: the pids are all that survive in the state file,
 * and a beforeAll timeout never returns a handle.
 */
export default async function globalTeardown(): Promise<void> {
  const config = resolveConfig();
  const statePath = harnessStatePath(config.logDir);
  if (!existsSync(statePath)) return;
  const state = JSON.parse(readFileSync(statePath, "utf8")) as HarnessState;
  await removeContainers(config, state.containers ?? []);
  for (const pid of new Set([...(state.pids ?? []), ...(state.webPid ? [state.webPid] : [])])) {
    await stopProcessGroup(pid);
  }
  rmSync(statePath, { force: true });
}
