import type { Grant, LocalTransitionRequest } from "@sjtu-knowledge/provisioning-core";
import { describe, expect, it } from "vitest";
import { makeGrant } from "../test/fakes.ts";
import { InMemoryGrantsRepository } from "./memory.ts";

const REQUESTED_AT = new Date("2026-10-01T00:00:00Z");

const ALICE = "alice@sjtu.edu.cn";
const BOB = "bob@sjtu.edu.cn";

function request(teacherEmail: string, teacherSisUserId: string | null): LocalTransitionRequest {
  return { teacherEmail, teacherSisUserId, requestedAt: REQUESTED_AT };
}

/** One seeded grant the local transition runs against. */
function seededGrant(grant: Grant) {
  const grants = new InMemoryGrantsRepository();
  grants.grants.push(grant);
  return grants;
}

/**
 * The in-memory dev backend must apply the same local transitions the postgres
 * repository does (`packages/provisioning-core/src/db/postgres-repositories.test.ts`
 * holds the mirroring cases). Both go through `nextGrantState` and
 * `applyLocalTransition`; these cases pin the field surgery the portal's
 * synchronous command path rests on.
 */
describe("InMemoryGrantsRepository local transitions", () => {
  it("rebuilds a purged grant: fresh mappings, hand-off to the authorizer", async () => {
    const grants = seededGrant(
      makeGrant({
        status: "purged",
        activeSyncTeacherEmail: ALICE,
        activeSyncTeacherSisUserId: "1001",
        ltiContextId: "canvas-course-101",
        lastSyncError: "workspace deleted",
        syncPausedAt: REQUESTED_AT,
        syncPausedBy: ALICE,
        deleteAttempts: 3,
        deleteExhaustedAt: REQUESTED_AT,
        credentialPushAttempts: 2,
      }),
    );

    expect(await grants.applyLocalTransition(101, request(BOB, "2002"))).toEqual({
      courseId: 101,
      plan: { kind: "rebuild" },
    });

    expect(grants.grants[0]).toMatchObject({
      status: "pending",
      tenantId: null,
      kbId: null,
      dsId: null,
      activeSyncTeacherEmail: BOB,
      activeSyncTeacherSisUserId: "2002",
      ltiContextId: "canvas-course-101",
      lastSyncError: null,
      syncPausedAt: null,
      syncPausedBy: null,
      deleteAttempts: 0,
      deleteExhaustedAt: null,
      credentialPushAttempts: 0,
    });
  });

  it("keeps the outgoing primary sis id when the same teacher re-authorizes without one", async () => {
    const grants = seededGrant(
      makeGrant({
        status: "reauthorize",
        activeSyncTeacherEmail: ALICE,
        activeSyncTeacherSisUserId: "1001",
        syncRequestedAt: null,
      }),
    );

    expect(await grants.applyLocalTransition(101, request(ALICE, null))).toEqual({
      courseId: 101,
      plan: { kind: "restore" },
    });

    expect(grants.grants[0]).toMatchObject({
      status: "active",
      activeSyncTeacherEmail: ALICE,
      activeSyncTeacherSisUserId: "1001",
      syncRequestedAt: REQUESTED_AT,
    });
  });

  it("drops the outgoing primary sis id when a different teacher takes over", async () => {
    const grants = seededGrant(
      makeGrant({
        status: "error",
        activeSyncTeacherEmail: ALICE,
        activeSyncTeacherSisUserId: "1001",
        lastSyncError: "boom",
      }),
    );

    expect(await grants.applyLocalTransition(101, request(BOB, null))).toEqual({
      courseId: 101,
      plan: { kind: "requeue" },
    });

    expect(grants.grants[0]).toMatchObject({
      status: "pending",
      activeSyncTeacherEmail: BOB,
      activeSyncTeacherSisUserId: null,
      lastSyncError: null,
      // A failed provisioning resumes with the mappings the earlier attempt
      // recorded: requeue keeps the ledger.
      tenantId: null,
    });
  });

  it("restores a reauthorize grant and raises one sync demand", async () => {
    const grants = seededGrant(
      makeGrant({
        status: "reauthorize",
        activeSyncTeacherEmail: ALICE,
        tenantId: "t1",
        kbId: "kb1",
        dsId: "ds101",
        lastSyncError: "canvas 401",
        syncRequestAttempts: 2,
        syncRequestExhaustedAt: REQUESTED_AT,
      }),
    );

    expect(await grants.applyLocalTransition(101, request(ALICE, "1001"))).toEqual({
      courseId: 101,
      plan: { kind: "restore" },
    });

    expect(grants.grants[0]).toMatchObject({
      status: "active",
      tenantId: "t1",
      kbId: "kb1",
      dsId: "ds101",
      lastSyncError: null,
      syncRequestedAt: REQUESTED_AT,
      syncRequestAttempts: 0,
      syncRequestExhaustedAt: null,
    });
  });

  it("backfills the primary sis id on a no-op", async () => {
    const grants = seededGrant(
      makeGrant({
        status: "active",
        activeSyncTeacherEmail: ALICE,
        activeSyncTeacherSisUserId: null,
      }),
    );

    expect(await grants.applyLocalTransition(101, request(ALICE, "1001"))).toEqual({
      courseId: 101,
      plan: { kind: "noop" },
    });

    expect(grants.grants[0]).toMatchObject({
      status: "active",
      activeSyncTeacherSisUserId: "1001",
    });
  });

  it("defers while a deletion rolls forward, moving nothing", async () => {
    // Cancelling a deletion mid-flight is not safe, and this stage keeps no
    // durable record of the intent, so the row is left exactly as it is and
    // the caller has to report that nothing was applied.
    const grants = seededGrant(
      makeGrant({
        status: "deleting",
        activeSyncTeacherEmail: ALICE,
        activeSyncTeacherSisUserId: "1001",
        tenantId: "t1",
        kbId: "kb1",
        dsId: "ds1",
        lastSyncError: "boom",
      }),
    );
    const before = { ...grants.grants[0] };

    expect(await grants.applyLocalTransition(101, request(BOB, "2002"))).toEqual({
      courseId: 101,
      plan: { kind: "defer" },
    });
    expect(grants.grants[0]).toEqual(before);
  });

  it("reports a stale request when the grant row is gone", async () => {
    const grants = seededGrant(makeGrant());

    expect(await grants.applyLocalTransition(999, request(ALICE, "1001"))).toBeNull();
  });
});
