import { describe, expect, it } from "vitest";
import { runDlqReplay } from "../dlq/replay.ts";
import { runProvisionPending } from "../pipeline/provision.ts";
import { runRosterSweep } from "../roster/sweep.ts";
import {
  makeActiveGrant,
  makeCourseTeacher,
  makeDeps,
  makeEnrollment,
  makeGrant,
  makeToken,
} from "../test/fakes.ts";
import { type DryRunReporter, dryRunDeps } from "./dry-run.ts";

const WEKNORA_WRITE_OPS = new Set([
  "createTenant",
  "ensureUser",
  "addMember",
  "removeMember",
  "createKnowledgeBase",
  "createDataSource",
  "putCredentials",
  "triggerSync",
  "pauseDataSource",
  "resumeDataSource",
]);

function collecting(): { reporter: DryRunReporter; notes: string[] } {
  const notes: string[] = [];
  return { reporter: { note: (line) => notes.push(line) }, notes };
}

describe("dryRunDeps", () => {
  it("traces the provisioning steps without touching weknora or the repositories", async () => {
    const deps = makeDeps();
    await deps.grants.update(makeGrant());
    await deps.tokens.save(makeToken());
    await deps.courseTeachers.upsert(makeCourseTeacher());
    const { reporter, notes } = collecting();

    await runProvisionPending(dryRunDeps(deps, reporter));

    const stored = await deps.grants.getByCourseId(101);
    expect(stored?.status).toBe("pending");
    expect(stored?.tenantId).toBeNull();
    expect(stored?.kbId).toBeNull();
    expect(stored?.dsId).toBeNull();
    expect(await deps.dlq.claimDue(10)).toEqual([]);
    expect(deps.weknora.calls).toEqual([]);
    const trace = notes.join("\n");
    expect(trace).toContain("weknora.createTenant(course-101)");
    expect(trace).toContain("weknora.ensureUser(teacher@sjtu.edu.cn)");
    expect(trace).toContain("weknora.addMember(tenant-1, teacher@sjtu.edu.cn, admin)");
    expect(trace).toContain("weknora.createKnowledgeBase");
    expect(trace).toContain("weknora.createDataSource");
    expect(trace).toContain("weknora.putCredentials");
    expect(trace).toContain("weknora.triggerSync");
    expect(trace).toContain(
      "courseTeachers.updateStatus(course 101, teacher@sjtu.edu.cn -> active)",
    );
    expect(trace).toContain("grants.update(course 101 -> active)");
  });

  it("predicts the sweep decisions without changing enrollments or calling weknora", async () => {
    const deps = makeDeps();
    await deps.grants.update(makeActiveGrant());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn" }]);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ email: "new@example.edu" }], nextPage: null },
    ]);
    await deps.enrollments.upsert(
      makeEnrollment({ studentEmail: "old@example.edu", weknoraUserId: "u1" }),
    );
    const { reporter, notes } = collecting();

    await runRosterSweep(dryRunDeps(deps, reporter));

    const rows = await deps.enrollments.listByCourse(101);
    expect(rows.map((row) => row.studentEmail)).toEqual(["old@example.edu"]);
    expect(rows[0]?.status).toBe("active");
    expect(deps.weknora.calls.filter((call) => WEKNORA_WRITE_OPS.has(call.op))).toEqual([]);
    const trace = notes.join("\n");
    expect(trace).toContain("weknora.ensureUser(new@example.edu)");
    expect(trace).toContain("weknora.addMember(t1, new@example.edu, viewer)");
    expect(trace).toContain("weknora.removeMember(t1, u1)");
    expect(trace).toContain("enrollments.upsert(course 101, old@example.edu -> left)");
    expect(trace).toContain("rosterLog.append(course 101, success)");
  });

  it("traces the replay without consuming the queue", async () => {
    const deps = makeDeps();
    await deps.grants.update(makeGrant({ status: "error" }));
    await deps.tokens.save(makeToken());
    await deps.dlq.enqueue({
      courseId: 101,
      operation: "create_tenant",
      payload: { courseId: 101 },
      error: "boom",
    });
    const { reporter, notes } = collecting();

    await runDlqReplay(dryRunDeps(deps, reporter), { baseBackoffMs: 60_000, maxRetries: 10 });

    const due = await deps.dlq.claimDue(10);
    expect(due.map((entry) => entry.operation)).toEqual(["create_tenant"]);
    const trace = notes.join("\n");
    expect(trace).toContain("weknora.createTenant(course-101)");
    expect(trace).toContain("dlq.markSucceeded");
  });
});
