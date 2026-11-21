import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeActiveGrant,
  makeCanvasDataSourceInput,
  makeCourseTeacher,
  makeDeps,
  makeDlqEntry,
  makeEnrollment,
  makeGrant,
  makeToken,
  type TestDeps,
} from "../test/fakes.ts";
import { type DlqBackoff, runDlqReplay } from "./replay.ts";

const BACKOFF: DlqBackoff = { baseBackoffMs: 60_000, maxRetries: 3 };

const NOW = new Date("2026-01-01T00:00:00.000Z");

let deps: TestDeps;

/** A fresh environment with a mapped grant and the primary teacher's token. */
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  deps = makeDeps();
  deps.grants.grants = [makeActiveGrant()];
  deps.tokens.tokens.set("teacher@sjtu.edu.cn", makeToken());
  deps.canvas.courses.set(101, { id: 101, workflowState: "available" });
});

describe("runDlqReplay", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("replays provisioning entries through the pipeline and removes them on success", async () => {
    deps.grants.grants = [makeGrant({ status: "error", tenantId: "t1", kbId: null, dsId: null })];
    deps.dlq.entries = [makeDlqEntry({ operation: "create_knowledge_base", nextRetryAt: NOW })];

    await runDlqReplay(deps, BACKOFF);

    // The pipeline re-run completes the course and the entry is retired.
    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.grants.grants[0].kbId).toMatch(/^kb-\d+$/);
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("skips snapshot entries a successful replay already retired", async () => {
    deps.grants.grants = [makeGrant({ status: "error", tenantId: "t1", kbId: "kb1", dsId: "ds1" })];
    deps.dlq.entries = [
      makeDlqEntry({ id: 1, operation: "persist_knowledge_base", nextRetryAt: NOW }),
      makeDlqEntry({ id: 2, operation: "trigger_sync", nextRetryAt: NOW }),
    ];

    await runDlqReplay(deps, BACKOFF);

    // The first entry completes the course and retires both entries; the
    // second snapshot entry must not replay its stale payload.
    expect(deps.grants.grants[0]?.status).toBe("active");
    expect(deps.weknora.calls.filter((call) => call.op === "triggerSync")).toHaveLength(1);
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("backoff: failed replays retry with exponential backoff", async () => {
    deps.dlq.entries = [
      makeDlqEntry({ id: 7, operation: "trigger_sync", retries: 1, nextRetryAt: NOW }),
    ];
    deps.weknora.failures.set("triggerSync", new Error("boom"));

    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0].retries).toBe(2);
    expect(deps.dlq.entries[0].error).toBe("boom");
    // Retry number 2 waits base * 2^2 = 4 minutes.
    expect(deps.dlq.entries[0].nextRetryAt.toISOString()).toBe("2026-01-01T00:04:00.000Z");
  });

  it("releases the grant claim so a later replay can retry", async () => {
    deps.dlq.entries = [makeDlqEntry({ id: 7, operation: "trigger_sync", nextRetryAt: NOW })];
    deps.weknora.failures.set("triggerSync", new Error("boom"));

    await runDlqReplay(deps, BACKOFF);
    expect(deps.dlq.entries[0]?.error).toBe("boom");

    // Without releasing the claim, the retry would fail as "claimed by
    // another run" because the watch process reuses one grants repository.
    deps.weknora.failures.delete("triggerSync");
    vi.setSystemTime(new Date(NOW.getTime() + 5 * 60 * 1000));
    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries).toHaveLength(0);
    expect(deps.grants.grants[0]?.status).toBe("active");
  });

  it("does not release a claim the entry never acquired", async () => {
    // Another run currently holds the grant row; the membership entry below
    // never claims it, so replay must not release it either.
    expect(await deps.grants.claimById(101)).not.toBeNull();
    deps.dlq.entries = [
      makeDlqEntry({
        operation: "add_member",
        payload: { courseId: 101, sisUserId: "2001", email: "s1@sjtu.edu.cn" },
        nextRetryAt: NOW,
      }),
    ];

    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries).toHaveLength(0);
    expect(deps.enrollments.rows[0]?.status).toBe("active");
    // The claim still belongs to the run that took it.
    expect(await deps.grants.claimById(101)).toBeNull();
  });

  it("releases the parsed payload course id", async () => {
    deps.dlq.entries = [
      makeDlqEntry({
        id: 7,
        courseId: 0,
        operation: "trigger_sync",
        payload: { courseId: 101 },
        nextRetryAt: NOW,
      }),
    ];
    deps.weknora.failures.set("triggerSync", new Error("boom"));

    await runDlqReplay(deps, BACKOFF);
    expect(deps.dlq.entries[0]?.error).toBe("boom");

    // The claim was taken on the parsed course id, so it must be released on
    // that id too; otherwise the retry would fail as "claimed by another run".
    deps.weknora.failures.delete("triggerSync");
    vi.setSystemTime(new Date(NOW.getTime() + 5 * 60 * 1000));
    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries).toHaveLength(0);
    expect(deps.grants.grants[0]?.status).toBe("active");
  });

  it("does not touch entries whose retry time is still in the future", async () => {
    deps.dlq.entries = [makeDlqEntry({ id: 1, nextRetryAt: new Date(NOW.getTime() + 60_000) })];

    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0].retries).toBe(0);
  });

  it("parks entries at the retry cap instead of claiming them forever", async () => {
    deps.dlq.entries = [
      makeDlqEntry({
        id: 1,
        operation: "trigger_sync",
        error: "canvas down",
        retries: BACKOFF.maxRetries,
        nextRetryAt: NOW,
      }),
    ];

    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0].error).toBe("retry cap reached: canvas down");
    // Parking is a terminal marker, not another failed attempt.
    expect(deps.dlq.entries[0].retries).toBe(BACKOFF.maxRetries);
    // Parked a year out so it is no longer due.
    expect(deps.dlq.entries[0].nextRetryAt.getTime()).toBeGreaterThan(
      NOW.getTime() + 300 * 24 * 60 * 60 * 1000,
    );

    // A later pass must not claim and re-park the entry.
    await runDlqReplay(deps, BACKOFF);
    expect(deps.weknora.calls).toEqual([]);

    // When it does resurface, the marker and the exhausted counter hold.
    deps.dlq.entries[0].nextRetryAt = new Date(NOW.getTime() - 1000);
    await runDlqReplay(deps, BACKOFF);
    expect(deps.dlq.entries[0].error).toBe("retry cap reached: canvas down");
    expect(deps.dlq.entries[0].retries).toBe(BACKOFF.maxRetries);
  });

  it("replays a persist_tenant entry by finding the tenant by external ID", async () => {
    const tenant = await deps.weknora.createTenant({
      externalId: "canvas:101",
      name: "Renamed",
    });
    deps.weknora.calls = [];
    deps.grants.grants = [makeGrant({ status: "error", tenantId: null, kbId: null, dsId: null })];
    deps.dlq.entries = [
      makeDlqEntry({
        operation: "persist_tenant",
        // No captured id: the mapping is recovered by external ID.
        payload: { courseId: 101 },
        nextRetryAt: NOW,
      }),
    ];

    await runDlqReplay(deps, BACKOFF);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    expect(grant.tenantId).toBe(tenant.id);
    // The tenant is found, not recreated, and the pipeline resumes.
    expect(deps.weknora.calls.some((call) => call.op === "createTenant")).toBe(false);
    expect(deps.weknora.calls.some((call) => call.op === "createKnowledgeBase")).toBe(true);
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("replays a persist_knowledge_base entry by finding the knowledge base by external ID", async () => {
    const kb = await deps.weknora.createKnowledgeBase("t1", {
      externalId: "canvas:101:kb",
      name: "Edited",
    });
    deps.weknora.calls = [];
    deps.grants.grants = [makeGrant({ status: "error", tenantId: "t1", kbId: null, dsId: null })];
    deps.dlq.entries = [
      makeDlqEntry({
        operation: "persist_knowledge_base",
        payload: { courseId: 101 },
        nextRetryAt: NOW,
      }),
    ];

    await runDlqReplay(deps, BACKOFF);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    expect(grant.kbId).toBe(kb.id);
    expect(deps.weknora.calls.some((call) => call.op === "createKnowledgeBase")).toBe(false);
    expect(deps.weknora.calls.some((call) => call.op === "createDataSource")).toBe(true);
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("replays a persist_datasource entry by finding the datasource by external ID", async () => {
    const ds = await deps.weknora.createDataSource("t1", makeCanvasDataSourceInput(101, "kb1"));
    deps.weknora.calls = [];
    deps.grants.grants = [makeGrant({ status: "error", tenantId: "t1", kbId: "kb1", dsId: null })];
    deps.dlq.entries = [
      makeDlqEntry({
        operation: "persist_datasource",
        payload: { courseId: 101 },
        nextRetryAt: NOW,
      }),
    ];

    await runDlqReplay(deps, BACKOFF);

    const grant = deps.grants.grants[0];
    expect(grant.status).toBe("active");
    expect(grant.dsId).toBe(ds.id);
    expect(deps.weknora.calls.some((call) => call.op === "createDataSource")).toBe(false);
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("replays membership entries with their own handlers", async () => {
    deps.dlq.entries = [
      makeDlqEntry({
        operation: "add_member",
        payload: { courseId: 101, sisUserId: "2001", email: "s1@sjtu.edu.cn" },
        nextRetryAt: NOW,
      }),
    ];

    await runDlqReplay(deps, BACKOFF);

    expect(deps.weknora.calls.some((call) => call.op === "addMember")).toBe(true);
    expect(deps.enrollments.rows[0]).toMatchObject({
      studentSisUserId: "2001",
      studentEmail: "s1@sjtu.edu.cn",
      status: "active",
      weknoraUserId: expect.stringMatching(/^user-/),
    });
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("replays membership removal entries", async () => {
    deps.enrollments.rows = [
      makeEnrollment({
        studentSisUserId: "2001",
        studentEmail: "s1@sjtu.edu.cn",
        weknoraUserId: "u1",
        status: "left",
      }),
    ];
    deps.dlq.entries = [
      makeDlqEntry({
        operation: "remove_member",
        payload: { courseId: 101, sisUserId: "2001" },
        nextRetryAt: NOW,
      }),
    ];

    await runDlqReplay(deps, BACKOFF);

    expect(
      deps.weknora.calls.some((call) => call.op === "removeMember" && call.args[1] === "u1"),
    ).toBe(true);
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("replays teacher member entries through the provisioning pipeline", async () => {
    deps.courseTeachers.rows = [
      makeCourseTeacher({
        courseId: 101,
        teacherEmail: "teacher@sjtu.edu.cn",

        status: "pending",
      }),
    ];
    deps.dlq.entries = [
      makeDlqEntry({
        operation: "add_teacher_member",
        payload: { courseId: 101, teacherEmail: "teacher@sjtu.edu.cn" },
        nextRetryAt: NOW,
      }),
    ];

    await runDlqReplay(deps, BACKOFF);

    // The entry replays through the pipeline, which pre-creates the teacher
    // under the consent-time sis identity, grants the admin membership, and
    // retires the entry.
    expect(
      deps.weknora.calls.some(
        (call) =>
          call.op === "addMember" &&
          (call.args[1] as { email: string }).email === "1001@users.lti.invalid",
      ),
    ).toBe(true);
    expect(deps.courseTeachers.rows[0].status).toBe("active");
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("replays the provision_course fallback as a full pipeline run", async () => {
    deps.grants.grants = [makeGrant({ status: "error", tenantId: "t1", kbId: null, dsId: null })];
    deps.dlq.entries = [makeDlqEntry({ operation: "provision_course", nextRetryAt: NOW })];

    await runDlqReplay(deps, BACKOFF);

    expect(deps.grants.grants[0].status).toBe("active");
    expect(deps.dlq.entries).toHaveLength(0);
  });

  it("does not spend the retry budget while the grant row is claimed elsewhere", async () => {
    // Another daemon instance currently holds the grant row lock.
    await deps.grants.claimById(101);
    deps.dlq.entries = [makeDlqEntry({ operation: "create_knowledge_base", nextRetryAt: NOW })];

    await runDlqReplay(deps, BACKOFF);

    // The entry is untouched: contention is not a failure, so the next pass
    // retries it once the row frees up instead of backing off toward the cap.
    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0].error).toBeNull();
    expect(deps.dlq.entries[0].retries).toBe(0);
    expect(deps.dlq.entries[0].nextRetryAt.toISOString()).toBe(NOW.toISOString());
    expect(deps.weknora.calls).toEqual([]);

    // Once the other run releases the row, the replay converges.
    await deps.grants.releaseClaim(101);
    await runDlqReplay(deps, BACKOFF);
    expect(deps.dlq.entries).toHaveLength(0);
    expect(deps.grants.grants[0]?.status).toBe("active");
  });

  it("backs off a provisioning entry whose grant row is missing", async () => {
    deps.grants.grants = [];
    deps.dlq.entries = [
      makeDlqEntry({ id: 7, operation: "create_knowledge_base", nextRetryAt: NOW }),
    ];

    await runDlqReplay(deps, BACKOFF);

    // No grant row can appear on its own: the entry must consume its retry
    // budget toward the park path instead of spinning due forever.
    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0].error).toBe("no grant for course 101");
    expect(deps.dlq.entries[0].retries).toBe(1);
    expect(deps.weknora.calls).toEqual([]);
  });

  it("retires provisioning entries for archived courses", async () => {
    deps.grants.grants = [
      makeGrant({ status: "archived", tenantId: "t1", kbId: "kb1", dsId: "ds1" }),
    ];
    deps.dlq.entries = [makeDlqEntry({ operation: "create_knowledge_base", nextRetryAt: NOW })];

    await runDlqReplay(deps, BACKOFF);

    // The course is gone, so the failed provisioning is moot and nothing is
    // recreated or resumed.
    expect(deps.dlq.entries).toHaveLength(0);
    expect(deps.grants.grants[0].status).toBe("archived");
    expect(deps.weknora.calls).toEqual([]);
  });

  it("defers provisioning entries while the course is reauthorized", async () => {
    deps.grants.grants = [
      makeGrant({ status: "reauthorize", tenantId: "t1", kbId: "kb1", dsId: "ds1" }),
    ];
    deps.dlq.entries = [makeDlqEntry({ operation: "trigger_sync", nextRetryAt: NOW })];

    await runDlqReplay(deps, BACKOFF);

    // The pipeline waits for the teacher to re-authorize; the entry is marked
    // failed with a clear reason and retried on backoff.
    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0].error).toContain("reauthorized");
    expect(deps.grants.grants[0].status).toBe("reauthorize");
    expect(deps.weknora.calls).toEqual([]);
  });

  it("parks entries with an unknown operation for manual handling", async () => {
    deps.dlq.entries = [makeDlqEntry({ operation: "nope", payload: {}, nextRetryAt: NOW })];

    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries).toHaveLength(1);
    expect(deps.dlq.entries[0].error).toContain("unreplayable");
    expect(deps.dlq.entries[0].error).toContain("nope");
    // Parked a year out instead of backing off forever.
    expect(deps.dlq.entries[0].nextRetryAt.getTime()).toBeGreaterThan(
      NOW.getTime() + 300 * 24 * 60 * 60 * 1000,
    );
  });

  it("parks membership entries with a malformed payload", async () => {
    deps.dlq.entries = [
      makeDlqEntry({ operation: "add_member", payload: { courseId: 101 }, nextRetryAt: NOW }),
    ];

    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries[0].error).toContain("unreplayable");
    expect(deps.dlq.entries[0].error).toContain("sis user id");
  });

  it("leaves parked entries out of later replays", async () => {
    deps.dlq.entries = [makeDlqEntry({ operation: "nope", payload: {}, nextRetryAt: NOW })];

    await runDlqReplay(deps, BACKOFF);
    await runDlqReplay(deps, BACKOFF);

    expect(deps.dlq.entries).toHaveLength(1);
    // Park is terminal, so the retry counter is not spent.
    expect(deps.dlq.entries[0].retries).toBe(0);
    expect(deps.dlq.entries[0].error).toContain("unreplayable");
  });
});
