import { describe, expect, it, vi } from "vitest";
import type { CanvasCourse } from "./canvas.ts";
import { backfillCanvasCourseRefs } from "./canvas-refs.ts";
import { makeGrant } from "./test/fakes.ts";

const course = { id: 101, workflowState: "available" } satisfies CanvasCourse;
const refs = { ltiContextId: "ctx-101", sisCourseId: "SIS-101" };

describe("backfillCanvasCourseRefs", () => {
  it.each([
    ["first observation", {}, refs, refs],
    ["SIS re-key", refs, { sisCourseId: "SIS-102" }, { ...refs, sisCourseId: "SIS-102" }],
    ["hidden SIS ID", { sisCourseId: "SIS-101" }, { ltiContextId: "ctx-101" }, refs],
  ] as const)("persists changed references: %s", async (_, previous, observed, expected) => {
    const grants = { update: vi.fn() };
    const updated = await backfillCanvasCourseRefs(grants, makeGrant(previous), {
      ...course,
      ...observed,
    });
    expect(updated).toMatchObject(expected);
    expect(grants.update).toHaveBeenCalledExactlyOnceWith(updated);
  });

  it.each([{}, refs])("skips the write when Canvas has no new references: %j", async (observed) => {
    const grants = { update: vi.fn() };
    const grant = makeGrant(refs);
    const result = await backfillCanvasCourseRefs(grants, grant, { ...course, ...observed });
    expect(result).toBe(grant);
    expect(grants.update).not.toHaveBeenCalled();
  });
});
