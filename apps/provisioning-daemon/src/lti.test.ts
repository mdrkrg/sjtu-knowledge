import type { Grant } from "@sjtu-knowledge/provisioning-core";
import { describe, expect, it } from "vitest";
import { backfillLtiContextId } from "./lti.ts";
import { InMemoryGrantsRepository } from "./server/memory.ts";
import { makeDeps, makeGrant, type TestDeps } from "./test/fakes.ts";

/** Grants repo that counts update writes. */
class RecordingGrants extends InMemoryGrantsRepository {
  updates = 0;

  override async update(grant: Grant): Promise<void> {
    this.updates += 1;
    return super.update(grant);
  }
}

function depsWithRecording(): { deps: TestDeps; grants: RecordingGrants } {
  const grants = new RecordingGrants();
  return { deps: makeDeps({ grants }), grants };
}

describe("backfillLtiContextId", () => {
  it("persists a new context id and returns the updated grant", async () => {
    const { deps, grants } = depsWithRecording();
    const grant = makeGrant();

    const updated = await backfillLtiContextId(deps, grant, {
      id: 101,
      workflowState: "available",
      ltiContextId: "ctx-101",
    });

    expect(updated).toMatchObject({ courseId: 101, ltiContextId: "ctx-101" });
    expect(grants.updates).toBe(1);
    expect((await grants.getByCourseId(101))?.ltiContextId).toBe("ctx-101");
  });

  it("returns null without writing when Canvas reports no context id", async () => {
    const { deps, grants } = depsWithRecording();

    const updated = await backfillLtiContextId(deps, makeGrant(), {
      id: 101,
      workflowState: "available",
    });

    expect(updated).toBeNull();
    expect(grants.updates).toBe(0);
  });

  it("returns null without writing when the context id is unchanged", async () => {
    const { deps, grants } = depsWithRecording();

    const updated = await backfillLtiContextId(deps, makeGrant({ ltiContextId: "ctx-101" }), {
      id: 101,
      workflowState: "available",
      ltiContextId: "ctx-101",
    });

    expect(updated).toBeNull();
    expect(grants.updates).toBe(0);
  });
});
