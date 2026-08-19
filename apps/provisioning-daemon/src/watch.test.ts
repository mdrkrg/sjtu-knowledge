import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryGrantsRepository } from "./server/memory.ts";
import { makeActiveGrant, makeDeps, makeToken, type TestDeps } from "./test/fakes.ts";
import { runWatch } from "./watch.ts";

/** Grants repo that counts claim attempts and can hang or fail on demand. */
class InstrumentedGrants extends InMemoryGrantsRepository {
  claimCount = 0;
  private releaseClaim: (() => void) | null = null;
  private claimGate: Promise<void> | null = null;
  private failNextClaim = false;

  hangNextClaim(): void {
    this.claimGate = new Promise((resolve) => {
      this.releaseClaim = resolve;
    });
  }

  releaseHangingClaim(): void {
    this.releaseClaim?.();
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

  it("sweeps again after the sweep interval has passed", async () => {
    const { run, controller } = startWatch();

    await vi.advanceTimersByTimeAsync(0);
    expect(deps.rosterLog.entries).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(SWEEP_MS);
    expect(deps.rosterLog.entries).toHaveLength(2);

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
});
