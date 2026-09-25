import { createServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryGrantsRepository } from "./server/memory.ts";
import {
  makeActiveGrant,
  makeDeps,
  makeDlqEntry,
  makeGrant,
  makeRetryPolicy,
  makeToken,
  type TestDeps,
} from "./test/fakes.ts";
import { runWatch } from "./watch.ts";

/** Grants repo that counts claim attempts and can hang or fail on demand. */
class InstrumentedGrants extends InMemoryGrantsRepository {
  claimCount = 0;
  private releaseClaimGate: (() => void) | null = null;
  private claimGate: Promise<void> | null = null;
  private failNextClaim = false;

  hangNextClaim(): void {
    this.claimGate = new Promise((resolve) => {
      this.releaseClaimGate = resolve;
    });
  }

  releaseHangingClaim(): void {
    this.releaseClaimGate?.();
  }

  failNextClaimOnce(): void {
    this.failNextClaim = true;
  }

  override async claimPending(limit: number) {
    this.claimCount += 1;
    if (this.failNextClaim) {
      this.failNextClaim = false;
      throw new Error("claim failed");
    }
    if (this.claimGate) {
      const gate = this.claimGate;
      this.claimGate = null;
      await gate;
    }
    return super.claimPending(limit);
  }
}

const POLL = 30_000;
const SWEEP_MS = 6 * 60 * 60 * 1000;
const DLQ_INTERVAL = 5 * 60 * 1000;
const DLQ_BACKOFF = { baseBackoffMs: 60_000, maxRetries: 3 };

function seededDeps(grants: InstrumentedGrants) {
  const deps = makeDeps({ grants });
  deps.grants.grants = [makeActiveGrant()];
  deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
  deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
  deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn" }]);
  return deps;
}

/** Start the watch loop on the seeded deps under fake timers. */
function startWatch(): { run: Promise<void>; controller: AbortController } {
  vi.useFakeTimers();
  const controller = new AbortController();
  const run = runWatch(deps, {
    pollIntervalMs: POLL,
    sweepIntervalHours: 6,
    dlqReplayIntervalMs: DLQ_INTERVAL,
    dlqBackoff: DLQ_BACKOFF,
    managementRetry: makeRetryPolicy(),
    signal: controller.signal,
  });
  return { run, controller };
}

function abortAndSettle(run: Promise<void>, controller: AbortController): Promise<void> {
  controller.abort();
  return run;
}

let grants: InstrumentedGrants;
let deps: TestDeps;

beforeEach(() => {
  grants = new InstrumentedGrants();
  deps = seededDeps(grants);
});

describe("runWatch", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs provisioning and the roster sweep immediately, then on their intervals", async () => {
    const { run, controller } = startWatch();

    // The first tick performs one provision run and one sweep immediately.
    await vi.advanceTimersByTimeAsync(0);
    expect(grants.claimCount).toBe(1);
    expect(deps.rosterLog.entries).toHaveLength(1);

    // Every poll interval adds one provision run.
    await vi.advanceTimersByTimeAsync(POLL);
    expect(grants.claimCount).toBe(2);
    await vi.advanceTimersByTimeAsync(POLL);
    expect(grants.claimCount).toBe(3);

    await abortAndSettle(run, controller);
  });

  it("starts the sweep and the dlq replay only after the first provision pass", async () => {
    deps.dlq.entries = [
      makeDlqEntry({ id: 1, operation: "nope", payload: {}, nextRetryAt: new Date(0) }),
    ];
    // The first provision pass hangs, so neither the sweep nor the dlq replay
    // may start while it is in flight.
    grants.hangNextClaim();
    const { run, controller } = startWatch();

    await vi.advanceTimersByTimeAsync(0);
    expect(grants.claimCount).toBe(1);
    expect(deps.rosterLog.entries).toHaveLength(0);
    expect(deps.dlq.entries[0]?.error).toBeNull();

    // Once the provision pass settles, both ticks start.
    grants.releaseHangingClaim();
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.rosterLog.entries).toHaveLength(1);
    expect(deps.dlq.entries[0]?.error).toContain("unreplayable");

    await abortAndSettle(run, controller);
  });

  it("sweeps again after the sweep interval has passed", async () => {
    const { run, controller } = startWatch();

    await vi.advanceTimersByTimeAsync(0);
    expect(deps.rosterLog.entries).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(SWEEP_MS);
    expect(deps.rosterLog.entries).toHaveLength(2);

    await abortAndSettle(run, controller);
  });

  it("replays due dlq entries immediately and on the replay interval", async () => {
    deps.dlq.entries = [
      makeDlqEntry({ id: 1, operation: "nope", payload: {}, nextRetryAt: new Date(0) }),
    ];
    const { run, controller } = startWatch();

    await vi.advanceTimersByTimeAsync(0);
    const first = deps.dlq.entries.find((entry) => entry.id === 1);
    expect(first?.error).toContain("unreplayable");
    // Park is terminal, so the retry counter is not spent.
    expect(first?.retries).toBe(0);

    // A newly due entry is picked up on the next replay interval.
    deps.dlq.entries.push(
      makeDlqEntry({ id: 2, operation: "nope", payload: {}, nextRetryAt: new Date(0) }),
    );
    await vi.advanceTimersByTimeAsync(DLQ_INTERVAL);
    expect(deps.dlq.entries.find((entry) => entry.id === 2)?.error).toContain("unreplayable");

    await abortAndSettle(run, controller);
  });

  it("auto-replays a failed provisioning through the dlq", async () => {
    deps.grants.grants = [makeGrant({ courseId: 101 })];
    deps.weknora.failNext("createKnowledgeBase", new Error("boom"));

    const { run, controller } = startWatch();

    // The provision run fails; only the dlq replay can converge the course,
    // because a failed grant is no longer pending for the next poll tick.
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(DLQ_INTERVAL);

    expect(deps.grants.grants[0]?.status).toBe("active");
    expect(deps.dlq.entries).toHaveLength(0);

    await abortAndSettle(run, controller);
  });

  it("skips a tick while the previous run is still in flight", async () => {
    // The immediate run hangs, so every later poll tick must be skipped.
    grants.hangNextClaim();
    const { run, controller } = startWatch();

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(POLL * 4);
    expect(grants.claimCount).toBe(1);

    // Once the hanging run completes, the next tick runs again.
    grants.releaseHangingClaim();
    await vi.advanceTimersByTimeAsync(POLL);
    expect(grants.claimCount).toBe(2);

    await abortAndSettle(run, controller);
  });

  it("keeps the loop alive when a run fails", async () => {
    grants.failNextClaimOnce();
    const { run, controller } = startWatch();

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(POLL);
    expect(grants.claimCount).toBe(2);

    await abortAndSettle(run, controller);
  });

  it("stops scheduling new runs once aborted", async () => {
    const { run, controller } = startWatch();

    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await run;
    await vi.advanceTimersByTimeAsync(POLL * 2);
    expect(grants.claimCount).toBe(1);
  });

  it("waits for an in-flight run before resolving on abort", async () => {
    grants.hangNextClaim();
    const { run, controller } = startWatch();

    await vi.advanceTimersByTimeAsync(0);
    expect(grants.claimCount).toBe(1);

    controller.abort();
    let settled = false;
    void run.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(POLL * 2);
    expect(settled).toBe(false);

    grants.releaseHangingClaim();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
  });
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe("runWatch health server", () => {
  it("serves /healthz while running and stops on abort", async () => {
    vi.useRealTimers();
    const port = await freePort();
    const controller = new AbortController();
    const run = runWatch(deps, {
      pollIntervalMs: 60_000,
      sweepIntervalHours: 6,
      dlqReplayIntervalMs: DLQ_INTERVAL,
      dlqBackoff: DLQ_BACKOFF,
      managementRetry: makeRetryPolicy(),
      signal: controller.signal,
      healthPort: port,
    });

    await vi.waitFor(async () => {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    });

    controller.abort();
    await run;
    await expect(fetch(`http://127.0.0.1:${port}/healthz`)).rejects.toThrow();
  });
});
