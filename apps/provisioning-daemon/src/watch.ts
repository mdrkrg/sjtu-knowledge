import type { DaemonDeps } from "./deps.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runRosterSweep } from "./roster/sweep.ts";

export interface WatchOptions {
  pollIntervalMs: number;
  sweepIntervalHours: number;
  signal: AbortSignal;
}

/**
 * Long-running loop: consume pending grants on the poll interval and sweep
 * the roster on the sweep interval, starting with one immediate run of each.
 * Ticks never overlap, a failing tick does not stop the loop, and aborting
 * the signal stops scheduling new runs.
 */
export async function runWatch(deps: DaemonDeps, options: WatchOptions): Promise<void> {
  const { pollIntervalMs, sweepIntervalHours, signal } = options;
  const sweepIntervalMs = sweepIntervalHours * 60 * 60 * 1000;

  let provisionRunning = false;
  let sweepRunning = false;
  let stopped = false;

  const runSafely = async (run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      // A failing tick must not stop the loop, but the failure has to stay
      // visible to the operator.
      // biome-ignore lint/suspicious/noConsole: daemon error reporting is intentional
      console.error(error instanceof Error ? error.message : String(error));
    }
  };

  const pollTick = (): void => {
    if (provisionRunning || stopped) return;
    provisionRunning = true;
    void runSafely(() => runProvisionPending(deps)).finally(() => {
      provisionRunning = false;
    });
  };

  const sweepTick = (): void => {
    if (sweepRunning || stopped) return;
    sweepRunning = true;
    void runSafely(() => runRosterSweep(deps)).finally(() => {
      sweepRunning = false;
    });
  };

  pollTick();
  sweepTick();

  const pollTimer = setInterval(pollTick, pollIntervalMs);
  const sweepTimer = setInterval(sweepTick, sweepIntervalMs);

  return new Promise<void>((resolve) => {
    const onAbort = (): void => {
      stopped = true;
      clearInterval(pollTimer);
      clearInterval(sweepTimer);
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort);
  });
}
