import { describe, expect, it } from "vitest";
import {
  type ManagementFailure,
  managementFailureFields,
  revokeFailureFields,
} from "./repositories.js";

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
