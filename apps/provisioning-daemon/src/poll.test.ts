import { describe, expect, it, vi } from "vitest";
import { runCourseManagement } from "./course-management.ts";
import { runProvisionPending } from "./pipeline/provision.ts";
import { runPollOnce } from "./poll.ts";
import { makeDeps, makeRetryPolicy } from "./test/fakes.ts";

vi.mock("./course-management.ts", () => ({ runCourseManagement: vi.fn() }));
vi.mock("./pipeline/provision.ts", () => ({ runProvisionPending: vi.fn() }));

describe("runPollOnce", () => {
  it("awaits management before provisioning with the same dependencies", async () => {
    const deps = makeDeps();
    const policy = makeRetryPolicy();
    const calls: string[] = [];
    vi.mocked(runCourseManagement).mockImplementationOnce(async () => {
      await Promise.resolve();
      calls.push("management");
    });
    vi.mocked(runProvisionPending).mockImplementationOnce(async () => {
      calls.push("provision");
    });
    await runPollOnce(deps, policy);
    expect(calls).toEqual(["management", "provision"]);
    expect(runCourseManagement).toHaveBeenCalledWith(deps, policy);
    expect(runProvisionPending).toHaveBeenCalledWith(deps);
  });
});
