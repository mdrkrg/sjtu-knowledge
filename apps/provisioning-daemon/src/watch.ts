import { createServer } from "node:http";
import { runCourseManagement } from "./course-management.ts";
import type { DaemonDeps } from "./deps.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runRosterSweep } from "./roster/sweep.ts";

export interface WatchOptions {
  pollIntervalMs: number;
  sweepIntervalHours: number;
  signal: AbortSignal;
  /** Port for the /healthz liveness endpoint; the server is skipped when omitted. */
  healthPort?: number;
  /** WeKnora LTI registration id for binding pushes; omitted disables pushes. */
  ltiRegistrationId?: number;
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
 * Long-running loop: consume pending grants on the poll interval and sweep
 * the roster on the sweep interval, starting with one immediate run of each.
 * Ticks never overlap, a failing tick does not stop the loop, and aborting
 * the signal stops scheduling new runs and waits for in-flight runs to
 * finish before resolving. A liveness endpoint serves /healthz while the
 * loop is alive.
 */
export async function runWatch(deps: DaemonDeps, options: WatchOptions): Promise<void> {
  const { pollIntervalMs, sweepIntervalHours, signal, healthPort, ltiRegistrationId } = options;
  const sweepIntervalMs = sweepIntervalHours * 60 * 60 * 1000;
  const healthServer = healthPort === undefined ? null : await startHealthServer(healthPort);

  let provisionRunning = false;
  let sweepRunning = false;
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

  const pollTick = (): void => {
    if (provisionRunning || stopped) return;
    provisionRunning = true;
    void runSafely(async () => {
      await runCourseManagement(deps);
      await runProvisionPending(deps);
    }).finally(() => {
      provisionRunning = false;
    });
  };

  const sweepTick = (): void => {
    if (sweepRunning || stopped) return;
    sweepRunning = true;
    void runSafely(() => runRosterSweep(deps, { ltiRegistrationId })).finally(() => {
      sweepRunning = false;
    });
  };

  pollTick();
  sweepTick();

  const pollTimer = setInterval(pollTick, pollIntervalMs);
  const sweepTimer = setInterval(sweepTick, sweepIntervalMs);

  return new Promise<void>((resolve) => {
    const onAbort = async (): Promise<void> => {
      stopped = true;
      clearInterval(pollTimer);
      clearInterval(sweepTimer);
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
