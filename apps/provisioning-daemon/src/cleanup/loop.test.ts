import { createServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { makeDeps, makeEnrollment, type TestDeps } from "../test/fakes.ts";
import { type RetentionLoopOptions, runRetentionLoop } from "./loop.ts";
import type { RetentionCounts, RetentionPolicy } from "./retention.ts";

const POLICY: RetentionPolicy = {
  leftEnrollmentRetentionDays: 30,
  rosterLogRetentionDays: 90,
  tokenRetentionDays: 90,
  dlqRetentionDays: 365,
};

const INTERVAL = 60_000;
const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000;

let deps: TestDeps;
let onPass: Mock<(counts: RetentionCounts) => void>;
let onError: Mock<(error: Error) => void>;

/** Seed a left enrollment that is past every retention window. */
async function seedExpiredEnrollment(studentSisUserId: string): Promise<void> {
  await deps.enrollments.upsert(
    makeEnrollment({
      studentSisUserId,
      status: "left",
      updatedAt: new Date(Date.now() - TWO_YEARS_MS),
    }),
  );
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

/** Start the loop on the shared deps with the pass and error reporters mocked. */
function startLoop(overrides: Partial<RetentionLoopOptions> = {}) {
  const controller = new AbortController();
  const options: RetentionLoopOptions = {
    intervalMs: INTERVAL,
    signal: controller.signal,
    onPass,
    onError,
  };
  Object.assign(options, overrides);
  return { run: runRetentionLoop(deps, POLICY, options), controller };
}

beforeEach(() => {
  vi.useFakeTimers();
  deps = makeDeps();
  onPass = vi.fn<(counts: RetentionCounts) => void>();
  onError = vi.fn<(error: Error) => void>();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runRetentionLoop", () => {
  it("runs a pass immediately and again after the interval", async () => {
    await seedExpiredEnrollment("4001");
    const { run, controller } = startLoop();

    await vi.advanceTimersByTimeAsync(0);
    expect(deps.enrollments.rows).toHaveLength(0);
    expect(onPass).toHaveBeenCalledTimes(1);

    await seedExpiredEnrollment("4002");
    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(deps.enrollments.rows).toHaveLength(0);
    expect(onPass).toHaveBeenCalledTimes(2);

    controller.abort();
    await run;
  });

  it("keeps looping after a failing pass", async () => {
    let shouldFail = true;
    const original = deps.enrollments.deleteLeftOlderThan.bind(deps.enrollments);
    deps.enrollments.deleteLeftOlderThan = async (cutoff) => {
      if (shouldFail) {
        shouldFail = false;
        throw new Error("db down");
      }
      return original(cutoff);
    };
    await seedExpiredEnrollment("4003");
    const { run, controller } = startLoop();

    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "db down" }));
    expect(deps.enrollments.rows).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(INTERVAL);
    expect(deps.enrollments.rows).toHaveLength(0);
    expect(onPass).toHaveBeenCalledTimes(1);

    controller.abort();
    await run;
  });

  it("stops scheduling passes and waits for the in-flight pass on abort", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    deps.enrollments.deleteLeftOlderThan = async () => {
      await gate;
      return 0;
    };
    const { run, controller } = startLoop();

    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    let settled = false;
    void run.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(INTERVAL * 2);
    expect(settled).toBe(false);

    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
  });

  it("does not start a pass when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await startLoop({ signal: controller.signal }).run;
    expect(onPass).not.toHaveBeenCalled();
  });
});

describe("runRetentionLoop health endpoint", () => {
  it("reports pass outcomes on /healthz and stops on abort", async () => {
    vi.useRealTimers();
    let failing = true;
    const original = deps.enrollments.deleteLeftOlderThan.bind(deps.enrollments);
    deps.enrollments.deleteLeftOlderThan = async (cutoff) => {
      if (failing) throw new Error("db down");
      return original(cutoff);
    };
    const port = await freePort();
    const { run, controller } = startLoop({ intervalMs: 20, healthPort: port });

    await vi.waitFor(
      async () => {
        const res = await fetch(`http://127.0.0.1:${port}/healthz`);
        expect(res.status).toBe(503);
      },
      { timeout: 5_000 },
    );

    failing = false;
    await vi.waitFor(
      async () => {
        const res = await fetch(`http://127.0.0.1:${port}/healthz`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          lastSuccessAt: string | null;
          lastFailureAt: string | null;
          consecutiveFailures: number;
        };
        expect(body.lastSuccessAt).toEqual(expect.any(String));
        expect(body.lastFailureAt).toEqual(expect.any(String));
        expect(body.consecutiveFailures).toBe(0);
      },
      { timeout: 5_000 },
    );

    controller.abort();
    await run;
    await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow();
  });
});
