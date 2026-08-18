import type { DaemonDeps } from "./deps.ts";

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
  void deps;
  void options;
  throw new Error("not implemented");
}
