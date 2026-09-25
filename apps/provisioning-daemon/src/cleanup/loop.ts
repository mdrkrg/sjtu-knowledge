import type { DaemonDeps } from "../deps.ts";
import { closeHealthServer, startHealthServer } from "../health.ts";
import { type RetentionCounts, type RetentionPolicy, runRetentionCleanup } from "./retention.ts";

export interface RetentionLoopOptions {
  /** How long to wait between passes, measured after the previous pass ends. */
  intervalMs: number;
  signal: AbortSignal;
  /** Port for the /healthz endpoint; the server is skipped when omitted. */
  healthPort?: number;
  /** Called after a pass with the deletion counts; the audit trail. */
  onPass: (counts: RetentionCounts) => void;
  /** Called when a pass fails; the loop itself keeps running. */
  onError: (error: Error) => void;
}

/**
 * Long-running retention loop: one pass immediately, then one pass every
 * intervalMs. Passes never overlap because each pass is awaited before the
 * next wait starts. A failing pass is logged and the loop keeps going;
 * /healthz answers 503 until a pass succeeds again, so a healthcheck sees a
 * failed pass right away instead of a permanently green container. Aborting
 * the signal stops scheduling new passes, waits for the pass in flight, and
 * closes the health endpoint before resolving.
 */
export async function runRetentionLoop(
  deps: DaemonDeps,
  policy: RetentionPolicy,
  options: RetentionLoopOptions,
): Promise<void> {
  const { intervalMs, signal, healthPort, onPass, onError } = options;
  let lastSuccessAt: string | null = null;
  let lastFailureAt: string | null = null;
  let consecutiveFailures = 0;

  const healthServer =
    healthPort === undefined
      ? null
      : await startHealthServer(healthPort, () => ({
          statusCode: consecutiveFailures > 0 ? 503 : 200,
          contentType: "application/json",
          body: JSON.stringify({ lastSuccessAt, lastFailureAt, consecutiveFailures }),
        }));

  const pass = async (): Promise<void> => {
    try {
      const counts = await runRetentionCleanup(deps, policy);
      lastSuccessAt = new Date().toISOString();
      consecutiveFailures = 0;
      onPass(counts);
    } catch (error) {
      consecutiveFailures += 1;
      lastFailureAt = new Date().toISOString();
      onError(error instanceof Error ? error : new Error(String(error)));
    }
  };

  /** Wait for the interval, waking up as soon as the signal aborts. */
  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const onAbort = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      signal.addEventListener("abort", onAbort, { once: true });
    });

  let stopped = signal.aborted;
  const markStopped = (): void => {
    stopped = true;
  };
  if (!stopped) signal.addEventListener("abort", markStopped);

  try {
    while (!stopped) {
      await pass();
      if (stopped) break;
      await sleep(intervalMs);
    }
  } finally {
    signal.removeEventListener("abort", markStopped);
    await closeHealthServer(healthServer);
  }
}
