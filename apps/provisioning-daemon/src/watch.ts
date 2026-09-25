import { createServer } from "node:http";
import { type ManagementRetryPolicy, runCourseManagement } from "./course-management.ts";
import type { DaemonDeps } from "./deps.ts";
import { type DlqBackoff, runDlqReplay } from "./dlq/replay.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runRosterSweep } from "./roster/sweep.ts";

export interface WatchOptions {
  pollIntervalMs: number;
  sweepIntervalHours: number;
  /** How often the loop replays due dlq entries. */
  dlqReplayIntervalMs: number;
  dlqBackoff: DlqBackoff;
  /** Retry budget for the course-management converge loops. */
  managementRetry: ManagementRetryPolicy;
  signal: AbortSignal;
  /** Port for the /healthz liveness endpoint; the server is skipped when omitted. */
  healthPort?: number;
}

/** Start the liveness endpoint; rejects when the port cannot be bound. */
async function startHealthServer(port: number): Promise<ReturnType<typeof createServer>> {
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "0.0.0.0", () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
}

/**
 * Long-running loop: consume pending grants on the poll interval, sweep the
 * roster on the sweep interval, and replay due dlq entries on the replay
 * interval. The first round is serialized: provisioning runs immediately and
 * the sweep and dlq replay start only once it settles, so a restart with
 * backlog does not launch three workloads at the same instant. Ticks never
 * overlap, a failing tick does not stop the loop, and aborting the signal
 * stops scheduling new runs and waits for in-flight runs to finish before
 * resolving. A liveness endpoint serves /healthz while the loop is alive.
 */
export async function runWatch(deps: DaemonDeps, options: WatchOptions): Promise<void> {
  const {
    pollIntervalMs,
    sweepIntervalHours,
    dlqReplayIntervalMs,
    dlqBackoff,
    managementRetry,
    signal,
    healthPort,
  } = options;
  const sweepIntervalMs = sweepIntervalHours * 60 * 60 * 1000;
  const healthServer = healthPort === undefined ? null : await startHealthServer(healthPort);

  let provisionRunning = false;
  let sweepRunning = false;
  let dlqRunning = false;
  let stopped = false;
  const inFlight = new Set<Promise<void>>();

  const runSafely = (run: () => Promise<void>): Promise<void> => {
    let settleTask: () => void = () => {};
    const task = new Promise<void>((resolve) => {
      settleTask = resolve;
    });
    // Register before the run starts so an abort can never miss an in-flight
    // tick; ticks are invoked synchronously, so no await can interleave.
    inFlight.add(task);
    void (async () => {
      try {
        await run();
      } catch (error) {
        // A failing tick must not stop the loop, but the failure has to stay
        // visible to the operator.
        // biome-ignore lint/suspicious/noConsole: daemon error reporting is intentional
        console.error(error instanceof Error ? error.message : String(error));
      } finally {
        inFlight.delete(task);
        settleTask();
      }
    })();
    return task;
  };

  const pollTick = (): Promise<void> => {
    if (provisionRunning || stopped) return Promise.resolve();
    provisionRunning = true;
    return runSafely(async () => {
      await runCourseManagement(deps, managementRetry);
      await runProvisionPending(deps);
    }).finally(() => {
      provisionRunning = false;
    });
  };

  const sweepTick = (): Promise<void> => {
    if (sweepRunning || stopped) return Promise.resolve();
    sweepRunning = true;
    return runSafely(() => runRosterSweep(deps)).finally(() => {
      sweepRunning = false;
    });
  };

  const dlqTick = (): Promise<void> => {
    if (dlqRunning || stopped) return Promise.resolve();
    dlqRunning = true;
    return runSafely(() => runDlqReplay(deps, dlqBackoff)).finally(() => {
      dlqRunning = false;
    });
  };

  void pollTick().finally(() => {
    sweepTick();
    dlqTick();
  });

  const pollTimer = setInterval(pollTick, pollIntervalMs);
  const sweepTimer = setInterval(sweepTick, sweepIntervalMs);
  const dlqTimer = setInterval(dlqTick, dlqReplayIntervalMs);

  return new Promise<void>((resolve) => {
    const onAbort = async (): Promise<void> => {
      stopped = true;
      clearInterval(pollTimer);
      clearInterval(sweepTimer);
      clearInterval(dlqTimer);
      signal.removeEventListener("abort", onAbort);
      await Promise.allSettled([...inFlight]);
      await new Promise<void>((done) => {
        try {
          healthServer?.close(() => done()) ?? done();
        } catch {
          done();
        }
      });
      resolve();
    };
    if (signal.aborted) void onAbort();
    else signal.addEventListener("abort", onAbort);
  });
}
