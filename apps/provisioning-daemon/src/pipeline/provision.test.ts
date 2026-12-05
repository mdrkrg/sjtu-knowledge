import type { Grant } from "@sjtu-knowledge/provisioning-core";
import { WeKnoraApiError } from "@sjtu-knowledge/weknora-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasApiError } from "../canvas.ts";
import {
  InMemoryCourseTeachersRepository,
  InMemoryDlqRepository,
  InMemoryGrantsRepository,
} from "../server/memory.ts";
import {
  makeCanvasDataSourceInput,
  makeCourseTeacher,
  makeDeps,
  makeDlqEntry,
  makeGrant,
  makeToken,
  type TestDeps,
} from "../test/fakes.ts";
import { provisionGrant, runProvisionPending, syncScheduleForCourse } from "./provision.ts";

/** Grants repo that throws on a chosen update call, then recovers. */
class FailingUpdateGrants extends InMemoryGrantsRepository {
  private failOnUpdate = 0;

  /** Fail the next update call. */
  failNextUpdate(): void {
    this.failOnUpdate = 1;
  }

  /** Fail the nth update call; earlier calls succeed. */
  failNthUpdate(n: number): void {
    this.failOnUpdate = n;
  }

  override async update(grant: Grant): Promise<void> {
    if (this.failOnUpdate === 1) {
      this.failOnUpdate = 0;
      throw new Error("db unavailable");
    }
    if (this.failOnUpdate > 1) this.failOnUpdate -= 1;
    return super.update(grant);
  }
}

/** Teachers repo whose pending read always fails. */
class FailingListPendingTeachers extends InMemoryCourseTeachersRepository {
  override async listPendingByCourse(): Promise<never> {
    throw new Error("db unavailable");
  }
}

/** Teachers repo that throws on the next status write, once. */
class FailingUpdateStatusTeachers extends InMemoryCourseTeachersRepository {
  private failNext = false;

  failNextUpdateStatus(): void {
    this.failNext = true;
  }

  override async updateStatus(
    courseId: number,
    teacherEmail: string,
    status: "pending" | "active",
  ): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("db unavailable");
    }
    return super.updateStatus(courseId, teacherEmail, status);
  }
}

/** Grants repo that lets another run reclaim a row the moment it is released. */
class ReclaimingGrants extends InMemoryGrantsRepository {
  reclaimOnRelease = false;

  override async releaseClaim(courseId: number): Promise<void> {
    await super.releaseClaim(courseId);
    if (this.reclaimOnRelease) {
      this.reclaimOnRelease = false;
      await this.claimById(courseId);
    }
  }
}

/** Grants repo that enqueues a fresh entry when a course goes active. */
class EnqueueOnActiveGrants extends InMemoryGrantsRepository {
  private readonly dlq: InMemoryDlqRepository;

  constructor(dlq: InMemoryDlqRepository) {
    super();
    this.dlq = dlq;
  }

  override async update(grant: Grant): Promise<void> {
    await super.update(grant);
    if (grant.status === "active") {
      // Simulate a concurrent writer: the entry lands after the run started.
      vi.setSystemTime(Date.now() + 1000);
      this.dlq.entries.push(
        makeDlqEntry({ id: 99, operation: "trigger_sync", createdAt: new Date() }),
      );
    }
  }
}

let deps: TestDeps;

/** A fresh environment with one pending grant and the primary teacher's token. */
beforeEach(() => {
  deps = makeDeps();
  deps.grants.grants = [makeGrant()];
  deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
  deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
});

describe("runProvisionPending", () => {
  it("does nothing when no grants are pending", async () => {
    deps.grants.grants = [];
    await runProvisionPending(deps);
    expect(deps.weknora.calls).toEqual([]);
    expect(deps.dlq.entries).toEqual([]);
  });

  it("processes every claimed pending grant in one run", async () => {
    deps.grants.grants = [makeGrant({ courseId: 1 }), makeGrant({ courseId: 2 })];
    deps.canvas.courses.set(1, { id: 1, workflowState: "available" });
    deps.canvas.courses.set(2, { id: 2, workflowState: "available" });
    await runProvisionPending(deps);
    expect(deps.grants.grants.every((grant) => grant.status === "active")).toBe(true);
  });

  it("does not release a claim another run acquired after the batch", async () => {
    const grants = new ReclaimingGrants();
    grants.grants = [makeGrant()];
    deps = makeDeps({ grants });
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    // As soon as the per-course finally releases the row, a concurrent run
    // claims it.
    grants.reclaimOnRelease = true;

    await runProvisionPending(deps);

    // The batch-level cleanup must not release the new owner's claim.
    expect(await grants.claimById(101)).toBeNull();
  });

  it("keeps provisioning the other grants when one course fails", async () => {
    deps.grants.grants = [makeGrant({ courseId: 1 }), makeGrant({ courseId: 2 })];
    deps.canvas.courses.set(1, { id: 1, workflowState: "available" });
    deps.canvas.courses.set(2, { id: 2, workflowState: "available" });
    deps.weknora.failNext("createKnowledgeBase", new Error("boom"));

    await runProvisionPending(deps);

    const byCourse = new Map(deps.grants.grants.map((grant) => [grant.courseId, grant.status]));
    expect(byCourse.get(1)).toBe("error");
    expect(byCourse.get(2)).toBe("active");
  });

  it("keeps provisioning the batch when failure recording throws", async () => {
    const grants = new FailingUpdateGrants();
    grants.grants = [makeGrant({ courseId: 101 }), makeGrant({ courseId: 102 })];
    deps = makeDeps({ grants });
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    deps.canvas.courses.set(102, { id: 102, workflowState: "available" });
    // The first update persists the tenant; the second is the failure recorder.
    grants.failNthUpdate(2);
    deps.weknora.failNext("createKnowledgeBase", new Error("boom"));

    await expect(runProvisionPending(deps)).rejects.toThrow("db unavailable");

    const byCourse = new Map(deps.grants.grants.map((grant) => [grant.courseId, grant.status]));
    // The recorder failure is surfaced, but the rest of the batch still runs
    // and the failed course is left claimable for a later run.
    expect(byCourse.get(102)).toBe("active");
    expect(byCourse.get(101)).toBe("pending");
    const reclaimed = await deps.grants.claimPending(10);
    expect(reclaimed.map((grant) => grant.courseId)).toContain(101);
  });
});

describe("provisionGrant", () => {
  it("provisions a fresh course end to end and backfills every mapping", async () => {
    deps.grants.grants = [
      makeGrant({
        activeSyncTeacherEmail: "teacher@sjtu.edu.cn",
        termId: "term-1",
        termName: "2026 Spring",
      }),
    ];
    deps.courseTeachers.rows = [
      makeCourseTeacher({ teacherEmail: "teacher@sjtu.edu.cn" }),
      makeCourseTeacher({ teacherEmail: "ta@sjtu.edu.cn" }),
    ];

    await runProvisionPending(deps);

    // The full sequence is find-or-create for tenant, teacher membership,
    // knowledge base, datasource, then credentials and the first sync.
    expect(deps.weknora.calls.map((call) => call.op)).toEqual([
      "findTenantByExternalId",
      "createTenant",
      "ensureUser",
      "addMember",
      "findKnowledgeBaseByExternalId",
      "createKnowledgeBase",
      "findDataSourceByExternalId",
      "createDataSource",
      "putCredentials",
      "triggerSync",
    ]);

    // The workspace and knowledge base carry the Canvas teaching-class name
    // and its metadata.
    const createTenant = deps.weknora.calls.find((call) => call.op === "createTenant");
    expect(createTenant?.args[0]).toEqual({
      externalId: "canvas:101",
      name: "Course 101",
      description: "Canvas 课程 #101 · 课程代码 CS101 · 学期 2026 Spring",
    });
    const createKb = deps.weknora.calls.find((call) => call.op === "createKnowledgeBase");
    expect(createKb?.args[1]).toEqual({
      externalId: "canvas:101:kb",
      name: "Course 101",
      description: "Canvas 课程 #101 · 课程代码 CS101 · 学期 2026 Spring",
    });

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    expect(grant.tenantId).toMatch(/^tenant-\d+$/);
    expect(grant.kbId).toMatch(/^kb-\d+$/);
    expect(grant.dsId).toMatch(/^ds-\d+$/);
    expect(grant.lastSyncError).toBeNull();

    // Provisioning runs without a Canvas token, so teacher accounts are
    // keyed by the SIS id the Portal captured at consent time. The
    // authorising teacher is pre-created under the deterministic identity
    // and added as an admin of the new tenant.
    expect(
      deps.weknora.calls.filter((call) => call.op === "ensureUser").map((call) => call.args),
    ).toEqual([["1001@users.lti.invalid", "1001"]]);
    const memberCalls = deps.weknora.calls.filter((call) => call.op === "addMember");
    expect(memberCalls.map((call) => call.args[1])).toEqual([
      { email: "1001@users.lti.invalid", role: "admin" },
    ]);
    expect(memberCalls.every((call) => call.args[0] === grant.tenantId)).toBe(true);

    // The datasource uses the same teaching-class name as the knowledge base,
    // but its identity and sync scope still use the numeric course id.
    const dsCall = deps.weknora.calls.find((call) => call.op === "createDataSource");
    expect(dsCall?.args[0]).toBe(grant.tenantId);
    expect(dsCall?.args[1]).toEqual({
      type: "canvas",
      externalId: "canvas:101:ds",
      name: "Course 101",
      knowledgeBaseId: grant.kbId,
      resourceIds: ["course:101"],
      syncSchedule: "0 41 1,7,13,19 * * *",
      syncMode: "incremental",
      syncDeletions: true,
    });

    // The stored token is pushed to WeKnora as datasource credentials.
    const credsCall = deps.weknora.calls.find((call) => call.op === "putCredentials");
    expect(credsCall?.args[0]).toBe(grant.tenantId);
    expect(credsCall?.args[1]).toBe(grant.dsId);
    expect(credsCall?.args[2]).toEqual({ access_token: "access", refresh_token: "refresh" });

    // The authorising teacher's pending row becomes active after the
    // membership is granted; other pending rows stay for the first sweep.
    expect(deps.courseTeachers.rows[0]?.status).toBe("active");
    expect(deps.courseTeachers.rows[1]?.status).toBe("pending");
  });

  it("pushes decrypted tokens to WeKnora, never the vault envelopes", async () => {
    deps.vault.tokens.set("access", "plain-access");
    deps.vault.tokens.set("refresh", "plain-refresh");

    await runProvisionPending(deps);

    const credsCall = deps.weknora.calls.find((call) => call.op === "putCredentials");
    expect(credsCall?.args[2]).toEqual({
      access_token: "plain-access",
      refresh_token: "plain-refresh",
    });
    expect(deps.grants.grants[0].status).toBe("active");
  });

  it("reuses existing resources during reauthorization recovery", async () => {
    deps.grants.grants = [
      makeGrant({ status: "pending", tenantId: "t1", kbId: "kb1", dsId: "ds1" }),
    ];

    await runProvisionPending(deps);

    // Recovery only restores credentials, resumes the datasource, and
    // triggers one sync; nothing is recreated.
    expect(deps.weknora.calls.map((call) => call.op)).toEqual([
      "putCredentials",
      "resumeDataSource",
      "triggerSync",
    ]);
    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    expect(grant.tenantId).toBe("t1");
    expect(grant.kbId).toBe("kb1");
    expect(grant.dsId).toBe("ds1");
  });

  it("does not resume or trigger a paused datasource during provisioning", async () => {
    deps.grants.grants = [
      makeGrant({
        status: "pending",
        tenantId: "t1",
        kbId: "kb1",
        dsId: "ds1",
        syncPausedAt: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ];

    await runProvisionPending(deps);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    // The paused course records the pending sync demand for resume instead
    // of resuming or triggering the datasource now.
    expect(grant.syncRequestedAt).not.toBeNull();
    expect(deps.weknora.calls.map((call) => call.op)).toEqual(["putCredentials"]);
  });

  it("keeps completed mappings and enqueues the failed step to the dlq", async () => {
    deps.courseTeachers.rows = [makeCourseTeacher({ teacherEmail: "teacher@sjtu.edu.cn" })];
    deps.weknora.failures.set("createKnowledgeBase", new Error("boom"));

    await runProvisionPending(deps);

    const grant = deps.grants.grants[0];
    // Mappings produced before the failing step are kept so a retry skips them.
    expect(grant.status).toBe("error");
    expect(grant.tenantId).not.toBeNull();
    expect(grant.kbId).toBeNull();
    expect(grant.lastSyncError).toBe("boom");

    // The failed step is recorded with enough payload to replay it later.
    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0]).toMatchObject({
      courseId: 101,
      operation: "create_knowledge_base",
      payload: { courseId: 101 },
      error: "boom",
    });
    // No sync is triggered for a course that never finished provisioning.
    expect(deps.weknora.calls.some((call) => call.op === "triggerSync")).toBe(false);
  });

  it.each([
    "User-edited tenant",
    "Course 101（Canvas #101）",
  ])("adopts resources by external ID without renaming workspace %s", async (name) => {
    const tenant = await deps.weknora.createTenant({
      externalId: "canvas:101",
      name,
      description: "Edited",
    });
    const kb = await deps.weknora.createKnowledgeBase(tenant.id, {
      externalId: "canvas:101:kb",
      name: "Edited knowledge base",
      description: "Edited",
    });
    const ds = await deps.weknora.createDataSource(
      tenant.id,
      makeCanvasDataSourceInput(101, kb.id),
    );
    deps.weknora.calls = [];
    deps.courseTeachers.rows = [makeCourseTeacher({ teacherEmail: "teacher@sjtu.edu.cn" })];

    await runProvisionPending(deps);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    expect(grant.tenantId).toBe(tenant.id);
    expect(grant.kbId).toBe(kb.id);
    expect(grant.dsId).toBe(ds.id);
    // Nothing is recreated; the adopted datasource is resumed and synced.
    expect(deps.weknora.calls.filter((call) => call.op.startsWith("create"))).toEqual([]);
    const ops = deps.weknora.calls.map((call) => call.op);
    expect(ops).toContain("resumeDataSource");
    expect(ops).toContain("triggerSync");

    // Re-running the converged course changes nothing and enqueues nothing.
    deps.weknora.calls = [];
    await provisionGrant(deps, deps.grants.grants[0], new Date());
    expect(deps.weknora.calls.filter((call) => call.op.startsWith("create"))).toEqual([]);
    expect(deps.dlq.entries).toEqual([]);
  });

  it("fails before creating a parent for a stale child mapping", async () => {
    deps.grants.grants = [makeGrant({ kbId: "orphan" })];
    await runProvisionPending(deps);
    expect(deps.grants.grants[0].status).toBe("error");
    expect(deps.weknora.calls).toHaveLength(0);
  });

  it("recovers the winner after a create conflict", async () => {
    const key = "canvas:101";
    const winner = await deps.weknora.createTenant({ name: "Renamed winner", externalId: key });
    vi.spyOn(deps.weknora, "findTenantByExternalId").mockResolvedValueOnce(null);
    deps.weknora.failNext("createTenant", new WeKnoraApiError("conflict", 409));
    await runProvisionPending(deps);
    expect(deps.grants.grants[0]).toMatchObject({ status: "active", tenantId: winner.id });
  });

  it("does not adopt a tenant with the same name when the conflicting key cannot be found", async () => {
    await deps.weknora.createTenant({ name: "Course 101", externalId: "other" });
    deps.weknora.failNext("createTenant", new WeKnoraApiError("conflict", 409));
    await runProvisionPending(deps);
    expect(deps.grants.grants[0]).toMatchObject({ status: "error", tenantId: null });
    expect(deps.dlq.entries[0]?.operation).toBe("create_tenant");
  });

  it("enqueues a failed find as its own step", async () => {
    deps.weknora.failures.set("findTenantByExternalId", new Error("weknora down"));

    await runProvisionPending(deps);

    expect(deps.grants.grants[0].status).toBe("error");
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "find_tenant",
      payload: { courseId: 101 },
      error: "weknora down",
    });
  });

  it("fails the grant when no teacher token is stored", async () => {
    deps.tokens.tokens.clear();

    await runProvisionPending(deps);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("error");
    expect(grant.lastSyncError).toContain("teacher@sjtu.edu.cn");
    expect(deps.dlq.entries[0].operation).toBe("load_token");
  });

  it("captures the canvas lti context id onto the grant", async () => {
    deps.canvas.courses.set(101, {
      id: 101,
      workflowState: "available",
      ltiContextId: "ctx-101",
    });

    await runProvisionPending(deps);

    expect(deps.grants.grants[0]).toMatchObject({ status: "active", ltiContextId: "ctx-101" });
    expect(deps.canvas.calls.some((call) => call.op === "getCourse")).toBe(true);
  });

  it("enqueues the context id backfill to the dlq when canvas fails", async () => {
    deps.canvas.failNext("getCourse", new Error("canvas down"));

    await runProvisionPending(deps);

    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "backfill_lti_context_id",
      error: "canvas down",
    });
    expect(deps.grants.grants[0].status).toBe("error");
  });

  it("refreshes the canvas token and retries when the backfill gets a 401", async () => {
    deps.canvas.failNext("getCourse", new CanvasApiError("Expired access token.", 401));

    await runProvisionPending(deps);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    expect(deps.canvas.calls.filter((call) => call.op === "refreshToken")).toHaveLength(1);
    expect(deps.tokens.tokens.get("teacher@sjtu.edu.cn")?.lastRefreshedAt).not.toBeNull();
    // The datasource receives the refreshed credentials, not the stale ones.
    expect(deps.weknora.calls.find((call) => call.op === "putCredentials")?.args[2]).toMatchObject({
      access_token: "new-access",
      refresh_token: "new-refresh",
    });
  });

  it("fails the backfill when the token cannot be refreshed", async () => {
    deps.canvas.failNext("getCourse", new CanvasApiError("Expired access token.", 401));
    deps.canvas.refreshError = new Error("refresh rejected");

    await runProvisionPending(deps);

    expect(deps.grants.grants[0].status).toBe("error");
    expect(deps.dlq.entries[0]).toMatchObject({ operation: "backfill_lti_context_id" });
  });

  it("records the failing teacher in the membership step payload", async () => {
    deps.courseTeachers.rows = [makeCourseTeacher({ teacherEmail: "teacher@sjtu.edu.cn" })];
    deps.weknora.failures.set("addMember", new Error("boom"));

    await runProvisionPending(deps);

    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "add_teacher_member",
      payload: { courseId: 101, teacherEmail: "teacher@sjtu.edu.cn" },
    });
  });

  it("resumes from completed mappings when run again", async () => {
    const grant = makeGrant({ status: "error", tenantId: "t1", kbId: null, dsId: null });
    deps.grants.grants = [grant];

    // The retry creates only the missing knowledge base and datasource.
    await provisionGrant(deps, grant, new Date());

    const result = deps.grants.grants[0];
    expect(result.status).toBe("active");
    expect(result.tenantId).toBe("t1");
    expect(result.kbId).toMatch(/^kb-\d+$/);
    expect(result.dsId).toMatch(/^ds-\d+$/);
    expect(deps.weknora.calls.some((call) => call.op === "createTenant")).toBe(false);
    expect(deps.weknora.calls.filter((call) => call.op === "createKnowledgeBase")).toHaveLength(1);
  });

  it("retires superseded provisioning entries once the course is active", async () => {
    deps.grants.grants = [
      makeGrant({ status: "pending", tenantId: "t1", kbId: "kb1", dsId: "ds1" }),
    ];
    deps.dlq.entries = [
      makeDlqEntry({ id: 1, operation: "trigger_sync", createdAt: new Date(0) }),
      makeDlqEntry({
        id: 2,
        operation: "add_member",
        payload: { courseId: 101, sisUserId: "2001" },
        createdAt: new Date(0),
      }),
    ];

    await runProvisionPending(deps);

    // Provisioning succeeded, so its stale entry is retired; the membership
    // entry belongs to the roster path and is left alone.
    expect(deps.grants.grants[0]?.status).toBe("active");
    expect(deps.dlq.entries.map((entry) => entry.id)).toEqual([2]);
  });

  it("keeps provisioning entries written after the run started", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
      const dlq = new InMemoryDlqRepository();
      const grants = new EnqueueOnActiveGrants(dlq);
      grants.grants = [makeGrant({ tenantId: "t1", kbId: "kb1", dsId: "ds1" })];
      deps = makeDeps({ grants, dlq });
      deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
      deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
      dlq.entries.push(makeDlqEntry({ id: 50, operation: "trigger_sync", createdAt: new Date(0) }));

      await runProvisionPending(deps);

      // The success cleanup retires entries older than the run, not the one a
      // concurrent writer enqueued while the course was converging.
      expect(deps.grants.grants[0]?.status).toBe("active");
      expect(deps.dlq.entries.map((entry) => entry.id)).toEqual([99]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("records the tenant mapping write as a named step when it fails", async () => {
    const grants = new FailingUpdateGrants();
    grants.grants = [makeGrant()];
    deps = makeDeps({ grants });
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    grants.failNextUpdate();

    await runProvisionPending(deps);

    // The tenant exists in WeKnora but the mapping could not be persisted;
    // replay recovers it by external ID.
    expect(deps.weknora.calls.some((call) => call.op === "createTenant")).toBe(true);
    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("error");
    expect(grant.tenantId).toBeNull();
    expect(grant.lastSyncError).toBe("db unavailable");
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "persist_tenant",
      payload: { courseId: 101 },
      error: "db unavailable",
    });
  });

  it("records the knowledge base mapping write as a named step when it fails", async () => {
    const grants = new FailingUpdateGrants();
    grants.grants = [makeGrant({ tenantId: "t1", kbId: null, dsId: null })];
    deps = makeDeps({ grants });
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    // The first update persists nothing here (tenant is preset); fail the
    // knowledge-base mapping write instead.
    grants.failNextUpdate();

    await runProvisionPending(deps);

    expect(deps.grants.grants[0]?.kbId).toBeNull();
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "persist_knowledge_base",
      payload: { courseId: 101 },
    });
  });

  it("names a failed pending-teacher read so its dlq entry is replayable", async () => {
    const teachers = new FailingListPendingTeachers();
    deps = makeDeps({ courseTeachers: teachers });
    deps.grants.grants = [makeGrant()];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });

    await runProvisionPending(deps);

    expect(deps.grants.grants[0].status).toBe("error");
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "load_pending_teachers",
      error: "db unavailable",
    });
  });

  it("records a failed teacher status write as a named step", async () => {
    const teachers = new FailingUpdateStatusTeachers();
    teachers.rows = [makeCourseTeacher({ teacherEmail: "teacher@sjtu.edu.cn" })];
    deps = makeDeps({ courseTeachers: teachers });
    deps.grants.grants = [makeGrant()];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    teachers.failNextUpdateStatus();

    await runProvisionPending(deps);

    // The membership step succeeded but the status write failed; the course
    // fails with the teacher context preserved for replay.
    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("error");
    expect(grant.tenantId).not.toBeNull();
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "mark_teacher_active",
      payload: { courseId: 101, teacherEmail: "teacher@sjtu.edu.cn" },
      error: "db unavailable",
    });
    expect(teachers.rows[0].status).toBe("pending");
  });

  it("records the final active transition as a named step when it fails", async () => {
    const grants = new FailingUpdateGrants();
    grants.grants = [makeGrant()];
    deps = makeDeps({ grants });
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
    // The tenant, kb, and ds mappings persist; only the last write fails.
    grants.failNthUpdate(4);

    await runProvisionPending(deps);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("error");
    expect(grant.tenantId).not.toBeNull();
    expect(grant.kbId).not.toBeNull();
    expect(grant.dsId).not.toBeNull();
    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "persist_active",
      payload: { courseId: 101 },
      error: "db unavailable",
    });
  });
});

describe("syncScheduleForCourse", () => {
  it("gives a course a stable slot on the six-hour grid", () => {
    expect(syncScheduleForCourse(101)).toBe("0 41 1,7,13,19 * * *");
    expect(syncScheduleForCourse(300)).toBe("0 0 5,11,17,23 * * *");
  });

  it("uses WeKnora's six-field cron format with a distinct four-run day", () => {
    for (const courseId of [0, 59, 60, 101, 359, 360, 999_999]) {
      const fields = syncScheduleForCourse(courseId).split(" ");
      expect(fields).toHaveLength(6);
      const [secondField, minuteField, hourField, ...dayFields] = fields;
      expect(secondField).toBe("0");
      expect(dayFields).toEqual(["*", "*", "*"]);
      const minute = Number(minuteField);
      const hours = (hourField ?? "").split(",").map(Number);
      expect(minute).toBeGreaterThanOrEqual(0);
      expect(minute).toBeLessThan(60);
      expect(hours).toHaveLength(4);
      expect(new Set(hours).size).toBe(4);
      expect(hours.every((hour) => hour >= 0 && hour <= 23)).toBe(true);
      for (let index = 1; index < hours.length; index += 1) {
        expect(hours[index] - hours[index - 1]).toBe(6);
      }
    }
  });

  it("spreads neighbouring courses across different minutes", () => {
    expect(syncScheduleForCourse(101)).not.toBe(syncScheduleForCourse(102));
  });
});
