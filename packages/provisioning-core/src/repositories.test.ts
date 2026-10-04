import { describe, expect, expectTypeOf, it } from "vitest";
import {
  applyLocalTransition,
  type ManagementFailure,
  managementFailureFields,
  nextActiveSyncTeacherSisUserId,
  type PortalGrantCommands,
  rebuiltPurgedGrantFields,
  revokeFailureFields,
} from "./repositories.js";
import { type GrantStatus, type LocalTransitionPlan, nextGrantState } from "./types.js";

const failure: ManagementFailure = {
  attempts: 3,
  error: "boom",
  nextRetryAt: new Date("2026-08-20T00:00:00Z"),
  exhaustedAt: null,
};

/** Every operation paired with its entity field prefix. */
const groups = [
  { operation: "pause", prefix: "syncPause" },
  { operation: "sync_request", prefix: "syncRequest" },
  { operation: "credential_push", prefix: "credentialPush" },
  { operation: "delete", prefix: "delete" },
] as const;

describe("managementFailureFields", () => {
  for (const { operation, prefix } of groups) {
    it(`writes only the ${operation} retry group`, () => {
      const fields = managementFailureFields(operation, failure);

      const expected = [
        `${prefix}Attempts`,
        `${prefix}ExhaustedAt`,
        `${prefix}LastError`,
        `${prefix}NextRetryAt`,
        "lastSyncError",
      ];
      // Deletion is the one operation that also moves the row's own status.
      if (operation === "delete") expected.push("status");

      // An exact key set: a rename, a dropped field, an extra column, or a
      // write into another operation's budget all fail here rather than
      // drifting between the two backends.
      expect(Object.keys(fields).sort()).toEqual(expected.sort());
      expect(fields).toMatchObject({
        [`${prefix}Attempts`]: 3,
        [`${prefix}ExhaustedAt`]: null,
        [`${prefix}LastError`]: "boom",
        [`${prefix}NextRetryAt`]: failure.nextRetryAt,
        lastSyncError: "boom",
      });
    });
  }

  it("marks the grant delete_error only for the delete operation", () => {
    expect(managementFailureFields("delete", failure)).toMatchObject({ status: "delete_error" });

    for (const { operation } of groups) {
      if (operation === "delete") continue;
      expect(managementFailureFields(operation, failure)).not.toHaveProperty("status");
    }
  });
});

describe("revokeFailureFields", () => {
  it("writes the revoke retry state without the grant-side error mirror", () => {
    expect(Object.keys(revokeFailureFields(failure)).sort()).toEqual(
      [
        "revokeAttempts",
        "revokeExhaustedAt",
        "revokeLastError",
        "revokeNextRetryAt",
        "status",
      ].sort(),
    );
    expect(revokeFailureFields(failure)).toMatchObject({
      revokeAttempts: 3,
      revokeExhaustedAt: null,
      revokeLastError: "boom",
      revokeNextRetryAt: failure.nextRetryAt,
    });
  });

  it("keeps the row revoking until the budget is exhausted", () => {
    expect(revokeFailureFields(failure).status).toBe("revoking");
    expect(
      revokeFailureFields({
        attempts: 8,
        error: "boom",
        nextRetryAt: null,
        exhaustedAt: new Date("2026-08-20T00:00:00Z"),
      }).status,
    ).toBe("revoke_failed");
  });
});

describe("rebuiltPurgedGrantFields", () => {
  it("clears the resource mappings and re-arms every retry budget", () => {
    const fields = rebuiltPurgedGrantFields();

    // An exact key set: a renamed column, an extra mapping left behind, or a
    // budget that stays exhausted all fail here instead of letting the
    // pipeline resume against a workspace that no longer exists.
    expect(Object.keys(fields).sort()).toEqual(
      [
        "credentialPushAttempts",
        "credentialPushExhaustedAt",
        "credentialPushLastError",
        "credentialPushNextRetryAt",
        "deleteAttempts",
        "deleteExhaustedAt",
        "deleteLastError",
        "deleteNextRetryAt",
        "dsId",
        "kbId",
        "lastSyncError",
        "status",
        "syncPauseAppliedAt",
        "syncPauseAttempts",
        "syncPauseExhaustedAt",
        "syncPauseLastError",
        "syncPauseNextRetryAt",
        "syncPauseReason",
        "syncPausedAt",
        "syncPausedBy",
        "syncRequestAttempts",
        "syncRequestExhaustedAt",
        "syncRequestLastError",
        "syncRequestNextRetryAt",
        "syncRequestedAt",
        "tenantId",
      ].sort(),
    );
  });

  it("leaves the lti context id alone so Canvas routing survives the rebuild", () => {
    expect(rebuiltPurgedGrantFields()).not.toHaveProperty("ltiContextId");
  });
});

describe("nextGrantState", () => {
  // One row per GrantStatus: adding a status without a decision fails here
  // instead of silently falling through, which is the class of bug behind #62.
  const matrix: Array<[GrantStatus, LocalTransitionPlan]> = [
    ["pending", { kind: "noop" }],
    ["active", { kind: "noop" }],
    ["archived", { kind: "noop" }],
    ["error", { kind: "requeue" }],
    ["reauthorize", { kind: "restore" }],
    ["purged", { kind: "rebuild" }],
    ["deleting", { kind: "defer" }],
    ["delete_error", { kind: "defer" }],
  ];

  it("decides every grant status without falling through", () => {
    expect(new Set(matrix.map(([status]) => status)).size).toBe(matrix.length);
    for (const [status, plan] of matrix) {
      expect(nextGrantState(status)).toEqual(plan);
    }
  });
});

describe("nextActiveSyncTeacherSisUserId", () => {
  const current = {
    activeSyncTeacherEmail: "alice@example.edu",
    activeSyncTeacherSisUserId: "sis-alice",
  };

  it("prefers the id the authorizing teacher supplied", () => {
    expect(
      nextActiveSyncTeacherSisUserId(
        { teacherEmail: "bob@example.edu", teacherSisUserId: "sis-bob", requestedAt: new Date(0) },
        current,
      ),
    ).toBe("sis-bob");
    expect(
      nextActiveSyncTeacherSisUserId(
        {
          teacherEmail: "alice@example.edu",
          teacherSisUserId: "sis-new",
          requestedAt: new Date(0),
        },
        current,
      ),
    ).toBe("sis-new");
  });

  it("keeps the outgoing id only when the same teacher supplied none", () => {
    expect(
      nextActiveSyncTeacherSisUserId(
        { teacherEmail: "alice@example.edu", teacherSisUserId: null, requestedAt: new Date(0) },
        current,
      ),
    ).toBe("sis-alice");
    expect(
      nextActiveSyncTeacherSisUserId(
        { teacherEmail: "bob@example.edu", teacherSisUserId: null, requestedAt: new Date(0) },
        current,
      ),
    ).toBeNull();
  });
});

describe("PortalGrantCommands", () => {
  it("hands the portal only the commands it may raise", () => {
    // The portal creates the desired state and applies local transitions via
    // named commands; the pipeline's claims, its whole-row writes and
    // `markPurged` stay daemon-owned.
    expectTypeOf<PortalGrantCommands>().toHaveProperty("insertPending");
    expectTypeOf<PortalGrantCommands>().toHaveProperty("applyLocalTransition");
    expectTypeOf<PortalGrantCommands>().not.toHaveProperty("claimPending");
    expectTypeOf<PortalGrantCommands>().not.toHaveProperty("update");
    expectTypeOf<PortalGrantCommands>().not.toHaveProperty("markPurged");
  });
});

/**
 * The single implementation of what one local transition does to a grant row,
 * shared by the postgres and in-memory backends: both apply exactly these
 * fields.
 */
describe("applyLocalTransition", () => {
  const requestedAt = new Date("2026-08-21T00:00:00Z");
  const current = {
    activeSyncTeacherEmail: "alice@example.edu",
    activeSyncTeacherSisUserId: "sis-alice",
    syncRequestedAt: null,
  };

  it("backfills the primary sis id on a no-op and leaves a co-teacher alone", () => {
    expect(
      applyLocalTransition(
        { ...current, activeSyncTeacherSisUserId: null },
        { kind: "noop" },
        { teacherEmail: "alice@example.edu", teacherSisUserId: "sis-new", requestedAt },
      ),
    ).toEqual({ activeSyncTeacherSisUserId: "sis-new" });
    expect(
      applyLocalTransition(
        { ...current, activeSyncTeacherSisUserId: null },
        { kind: "noop" },
        { teacherEmail: "bob@example.edu", teacherSisUserId: "sis-bob", requestedAt },
      ),
    ).toEqual({});
  });

  it("defers while a deletion rolls forward, moving nothing", () => {
    // Cancelling a deletion mid-flight is not safe, and this stage keeps no
    // durable record of the intent, so nothing may move and the caller has to
    // report that the re-authorization was not applied.
    expect(
      applyLocalTransition(
        current,
        { kind: "defer" },
        { teacherEmail: "bob@example.edu", teacherSisUserId: "sis-bob", requestedAt },
      ),
    ).toEqual({});
  });

  it("resets the mappings and every budget when the workspace is gone", () => {
    expect(
      applyLocalTransition(
        current,
        { kind: "rebuild" },
        {
          teacherEmail: "bob@example.edu",
          teacherSisUserId: null,
          requestedAt,
        },
      ),
    ).toEqual({
      ...rebuiltPurgedGrantFields(),
      activeSyncTeacherEmail: "bob@example.edu",
      // A co-teacher taking over without a consent sis id does not inherit the
      // outgoing primary's id.
      activeSyncTeacherSisUserId: null,
    });
  });

  it("requeues a failed provisioning with the mappings kept", () => {
    expect(
      applyLocalTransition(
        current,
        { kind: "requeue" },
        {
          teacherEmail: "alice@example.edu",
          teacherSisUserId: null,
          requestedAt,
        },
      ),
    ).toEqual({
      status: "pending",
      lastSyncError: null,
      activeSyncTeacherEmail: "alice@example.edu",
      activeSyncTeacherSisUserId: "sis-alice",
    });
  });

  it("restores a dead credential with one complete-sync demand", () => {
    expect(
      applyLocalTransition(
        current,
        { kind: "restore" },
        {
          teacherEmail: "alice@example.edu",
          teacherSisUserId: "sis-alice",
          requestedAt,
        },
      ),
    ).toMatchObject({ status: "active", lastSyncError: null, syncRequestedAt: requestedAt });
    // An outstanding sync demand keeps its place instead of being pushed out.
    const earlier = new Date("2026-08-19T00:00:00Z");
    expect(
      applyLocalTransition(
        { ...current, syncRequestedAt: earlier },
        { kind: "restore" },
        { teacherEmail: "alice@example.edu", teacherSisUserId: null, requestedAt },
      ),
    ).toMatchObject({ syncRequestedAt: earlier });
  });
});
