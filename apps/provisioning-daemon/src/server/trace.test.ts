import { describe, expect, it } from "vitest";
import { runRetentionCleanup } from "../cleanup/retention.ts";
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
import { type TraceSink, traceDeps } from "./trace.ts";

const WEKNORA_WRITE_OPS = new Set([
  "createTenant",
  "ensureUser",
  "addMember",
  "removeMember",
  "createKnowledgeBase",
  "createDataSource",
  "putCredentials",
  "clearCredentials",
  "triggerSync",
  "pauseDataSource",
  "resumeDataSource",
]);

function dryRunSink(): { sink: TraceSink; notes: string[] } {
  const notes: string[] = [];
  return { sink: { debug: () => {}, info: (line) => notes.push(line) }, notes };
}

describe("traceDeps", () => {
  it("traces the provisioning steps without writing to weknora or the repositories", async () => {
    const deps = makeDeps();
    await deps.grants.update(makeGrant());
    await deps.tokens.save(makeToken());
    await deps.courseTeachers.upsert(makeCourseTeacher());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    const { sink, notes } = dryRunSink();

    await runProvisionPending(traceDeps(deps, sink, true));

    const stored = await deps.grants.getByCourseId(101);
    expect(stored?.status).toBe("pending");
    expect(stored?.tenantId).toBeNull();
    expect(stored?.kbId).toBeNull();
    expect(stored?.dsId).toBeNull();
    expect(await deps.dlq.claimDue(10)).toEqual([]);
    // Only the writes are report-only: the find reads pass through and the
    // pipeline never reaches the gateway for a create.
    expect(deps.weknora.calls.map((call) => call.op)).toContain("findTenantByExternalId");
    expect(deps.weknora.calls.filter((call) => WEKNORA_WRITE_OPS.has(call.op))).toEqual([]);
    const trace = notes.join("\n");
    expect(trace).toContain("weknora.createTenant(Course 101（Canvas #101）)");
    expect(trace).toContain("weknora.ensureUser(1001@users.lti.invalid)");
    expect(trace).toContain("weknora.addMember(tenant-1, 1001@users.lti.invalid, admin)");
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
    await deps.tokens.save(makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    deps.canvas.teachers.set(101, [{ email: "teacher@sjtu.edu.cn" }]);
    deps.canvas.enrollmentPages.set(101, [
      { items: [{ sisUserId: "2002", email: "new@example.edu" }], nextPage: null },
    ]);
    await deps.enrollments.upsert(
      makeEnrollment({
        studentSisUserId: "2001",
        studentEmail: "old@example.edu",
        weknoraUserId: "u1",
      }),
    );
    const { sink, notes } = dryRunSink();

    await runRosterSweep(traceDeps(deps, sink, true));

    const rows = await deps.enrollments.listByCourse(101);
    expect(rows.map((row) => row.studentSisUserId)).toEqual(["2001"]);
    expect(rows[0]?.status).toBe("active");
    expect(deps.weknora.calls.filter((call) => WEKNORA_WRITE_OPS.has(call.op))).toEqual([]);
    const trace = notes.join("\n");
    expect(trace).toContain("weknora.ensureUser(2002@users.lti.invalid)");
    expect(trace).toContain("weknora.addMember(t1, 2002@users.lti.invalid, viewer)");
    expect(trace).toContain("weknora.removeMember(t1, u1)");
    expect(trace).toContain("enrollments.upsert(course 101, 2001 -> left)");
    expect(trace).toContain("rosterLog.append(course 101, success)");
  });

  it("traces the replay without consuming the queue", async () => {
    const deps = makeDeps();
    await deps.grants.update(makeGrant({ status: "error" }));
    await deps.tokens.save(makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    await deps.dlq.enqueue({
      courseId: 101,
      operation: "create_tenant",
      payload: { courseId: 101 },
      error: "boom",
    });
    const { sink, notes } = dryRunSink();

    await runDlqReplay(traceDeps(deps, sink, true), { baseBackoffMs: 60_000, maxRetries: 10 });

    const due = await deps.dlq.claimDue(10);
    expect(due.map((entry) => entry.operation)).toEqual(["create_tenant"]);
    expect(notes.join("\n")).toContain("dlq.markSucceeded");
  });

  it("traces the retention cleanup without deleting anything", async () => {
    const deps = makeDeps();
    const expired = new Date("2024-01-01T00:00:00.000Z");
    await deps.enrollments.upsert(makeEnrollment({ status: "left", updatedAt: expired }));
    deps.rosterLog.entries = [
      {
        id: 1,
        courseId: 101,
        status: "failed",
        error: "boom",
        runAt: expired,
      },
    ];
    deps.contentSyncLog.entries = [
      {
        id: 2,
        courseId: 101,
        status: "failed",
        error: "boom",
        startedAt: expired,
        finishedAt: expired,
        observedAt: expired,
      },
    ];
    const { sink, notes } = dryRunSink();

    const counts = await runRetentionCleanup(traceDeps(deps, sink, true), {
      leftEnrollmentRetentionDays: 365,
      rosterLogRetentionDays: 90,
      tokenRetentionDays: 90,
      dlqRetentionDays: 365,
    });

    expect(counts).toEqual({
      leftEnrollments: 0,
      rosterLog: 0,
      contentSyncLog: 0,
      dlq: 0,
      tokens: 0,
    });
    expect(await deps.enrollments.listByCourse(101)).toHaveLength(1);
    expect(deps.rosterLog.entries).toHaveLength(1);
    expect(deps.contentSyncLog.entries).toHaveLength(1);
    const trace = notes.join("\n");
    expect(trace).toContain("enrollments.deleteLeftOlderThan(");
    expect(trace).toContain("rosterLog.deleteOlderThan(");
    expect(trace).toContain("contentSyncLog.deleteOlderThan(");
    expect(trace).toContain("dlq.deleteOlderThan(");
    expect(trace).toContain("tokens.deleteInactiveOlderThan(");
  });

  it("traces every operation while executing it", async () => {
    const deps = makeDeps();
    await deps.grants.update(makeGrant());
    await deps.tokens.save(makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    const notes: string[] = [];
    const debug: string[] = [];
    const sink: TraceSink = {
      debug: (line) => debug.push(line),
      info: (line) => notes.push(line),
    };

    await runProvisionPending(traceDeps(deps, sink, false));

    const stored = await deps.grants.getByCourseId(101);
    expect(stored?.status).toBe("active");
    expect(stored?.tenantId).toBe("tenant-1");
    expect(deps.weknora.calls.map((call) => call.op)).toContain("createTenant");
    expect(notes).toContain("weknora.createTenant(Course 101（Canvas #101）)");
    expect(notes).toContain("grants.update(course 101 -> active)");
    expect(debug).toContain("grants.claimPending(100)");
    expect(debug).toContain("tokens.get(teacher@sjtu.edu.cn)");
  });

  it("traces the management retry and claim entry points", async () => {
    const deps = makeDeps();
    const notes: string[] = [];
    const debug: string[] = [];
    const traced = traceDeps(
      deps,
      { debug: (line) => debug.push(line), info: (line) => notes.push(line) },
      false,
    );

    await traced.grants.listByActiveSyncTeacher("teacher@sjtu.edu.cn");
    await traced.grants.claimActiveForManagement(10, new Date());
    await traced.grants.recordOperationFailure(101, "pause", {
      attempts: 1,
      error: "canvas down",
      nextRetryAt: new Date(),
      exhaustedAt: null,
    });
    await traced.courseTeachers.resolveRevocationsForCourse(101);
    await traced.dlq.findById(1);

    expect(debug).toContain("grants.listByActiveSyncTeacher(teacher@sjtu.edu.cn)");
    expect(debug).toContain("grants.claimActiveForManagement(10)");
    expect(debug).toContain("dlq.findById(1)");
    expect(notes).toContain("grants.recordOperationFailure(course 101, pause)");
    expect(notes).toContain("courseTeachers.resolveRevocationsForCourse(course 101)");
  });
});
