import { describe, expect, it } from "vitest";
import { makeCourseTeacher, makeDeps, makeGrant, makeToken } from "../test/fakes.ts";
import { provisionGrant, runProvisionPending } from "./provision.ts";

describe("runProvisionPending", () => {
  it("does nothing when no grants are pending", async () => {
    const deps = makeDeps();
    await runProvisionPending(deps);
    expect(deps.weknora.calls).toEqual([]);
    expect(deps.dlq.entries).toEqual([]);
  });

  it("processes every claimed pending grant in one run", async () => {
    const deps = makeDeps();
    deps.grants.grants = [makeGrant({ courseId: 1 }), makeGrant({ courseId: 2 })];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    await runProvisionPending(deps);
    expect(deps.grants.grants.every((grant) => grant.status === "active")).toBe(true);
  });

  it("keeps provisioning the other grants when one course fails", async () => {
    const deps = makeDeps();
    deps.grants.grants = [makeGrant({ courseId: 1 }), makeGrant({ courseId: 2 })];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.weknora.failNext("createKnowledgeBase", new Error("boom"));

    await runProvisionPending(deps);

    const byCourse = new Map(deps.grants.grants.map((grant) => [grant.courseId, grant.status]));
    expect(byCourse.get(1)).toBe("error");
    expect(byCourse.get(2)).toBe("active");
  });
});

describe("provisionGrant", () => {
  it("provisions a fresh course end to end and backfills every mapping", async () => {
    const deps = makeDeps();
    deps.grants.grants = [
      makeGrant({
        primaryTeacherEmail: "teacher@sjtu.edu.cn",
        termId: "term-1",
        termName: "2026 Spring",
      }),
    ];
    deps.courseTeachers.rows = [
      makeCourseTeacher({ teacherEmail: "teacher@sjtu.edu.cn", role: "primary" }),
      makeCourseTeacher({ teacherEmail: "ta@sjtu.edu.cn", role: "admin" }),
    ];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

    await runProvisionPending(deps);

    // The full sequence is tenant, teacher members, knowledge base,
    // datasource, credentials, first sync.
    expect(deps.weknora.calls.map((call) => call.op)).toEqual([
      "createTenant",
      "ensureUser",
      "addMember",
      "ensureUser",
      "addMember",
      "createKnowledgeBase",
      "createDataSource",
      "putCredentials",
      "triggerSync",
    ]);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    expect(grant.tenantId).toMatch(/^tenant-\d+$/);
    expect(grant.kbId).toMatch(/^kb-\d+$/);
    expect(grant.dsId).toMatch(/^ds-\d+$/);
    expect(grant.lastSyncError).toBeNull();

    // Both teachers are added as admins of the new tenant, keyed by email.
    const memberCalls = deps.weknora.calls.filter((call) => call.op === "addMember");
    expect(memberCalls.map((call) => call.args[1])).toEqual([
      { email: "teacher@sjtu.edu.cn", role: "admin" },
      { email: "ta@sjtu.edu.cn", role: "admin" },
    ]);
    expect(memberCalls.every((call) => call.args[0] === grant.tenantId)).toBe(true);

    // The datasource covers the whole course and syncs every six hours.
    const dsCall = deps.weknora.calls.find((call) => call.op === "createDataSource");
    expect(dsCall?.args[0]).toEqual({
      type: "canvas",
      knowledgeBaseId: grant.kbId,
      resourceIds: ["course:101"],
      syncSchedule: "0 */6 * * *",
      syncMode: "incremental",
      syncDeletions: true,
    });

    // The stored token is pushed to WeKnora as datasource credentials.
    const credsCall = deps.weknora.calls.find((call) => call.op === "putCredentials");
    expect(credsCall?.args[0]).toBe(grant.dsId);
    expect(credsCall?.args[1]).toEqual({ access_token: "access", refresh_token: "refresh" });

    // Pending teacher rows become active after their membership is granted.
    expect(deps.courseTeachers.rows.every((row) => row.status === "active")).toBe(true);
  });

  it("pushes decrypted tokens to WeKnora, never the vault envelopes", async () => {
    const deps = makeDeps();
    deps.grants.grants = [makeGrant()];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.vault.tokens.set("access", "plain-access");
    deps.vault.tokens.set("refresh", "plain-refresh");

    await runProvisionPending(deps);

    const credsCall = deps.weknora.calls.find((call) => call.op === "putCredentials");
    expect(credsCall?.args[1]).toEqual({
      access_token: "plain-access",
      refresh_token: "plain-refresh",
    });
    expect(deps.grants.grants[0].status).toBe("active");
  });

  it("reuses existing resources during reauthorization recovery", async () => {
    const deps = makeDeps();
    deps.grants.grants = [
      makeGrant({ status: "pending", tenantId: "t1", kbId: "kb1", dsId: "ds1" }),
    ];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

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

  it("keeps completed mappings and enqueues the failed step to the dlq", async () => {
    const deps = makeDeps();
    deps.grants.grants = [makeGrant()];
    deps.courseTeachers.rows = [makeCourseTeacher({ teacherEmail: "teacher@sjtu.edu.cn" })];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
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

  it("fails the grant when no teacher token is stored", async () => {
    const deps = makeDeps();
    deps.grants.grants = [makeGrant()];

    await runProvisionPending(deps);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("error");
    expect(grant.lastSyncError).toContain("teacher@sjtu.edu.cn");
    expect(deps.dlq.entries[0].operation).toBe("load_token");
  });

  it("records the failing teacher in the membership step payload", async () => {
    const deps = makeDeps();
    deps.grants.grants = [makeGrant()];
    deps.courseTeachers.rows = [
      makeCourseTeacher({ teacherEmail: "ta@sjtu.edu.cn", role: "admin" }),
    ];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
    deps.weknora.failures.set("addMember", new Error("boom"));

    await runProvisionPending(deps);

    expect(deps.dlq.entries[0]).toMatchObject({
      operation: "add_teacher_member",
      payload: { courseId: 101, teacherEmail: "ta@sjtu.edu.cn" },
    });
  });

  it("resumes from completed mappings when run again", async () => {
    const deps = makeDeps();
    const grant = makeGrant({ status: "error", tenantId: "t1", kbId: null, dsId: null });
    deps.grants.grants = [grant];
    deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());

    // The retry creates only the missing knowledge base and datasource.
    await provisionGrant(deps, grant);

    const result = deps.grants.grants[0];
    expect(result.status).toBe("active");
    expect(result.tenantId).toBe("t1");
    expect(result.kbId).toMatch(/^kb-\d+$/);
    expect(result.dsId).toMatch(/^ds-\d+$/);
    expect(deps.weknora.calls.some((call) => call.op === "createTenant")).toBe(false);
    expect(deps.weknora.calls.filter((call) => call.op === "createKnowledgeBase")).toHaveLength(1);
  });
});
