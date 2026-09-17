import { expect, test } from "@playwright/test";
import { resolveConfig, SPEC_TIMEOUT_MS } from "../harness/config";
import { runDaemonOnce } from "../harness/daemon";
import {
  insertDlqEntry,
  insertEnrollment,
  listDlqForCourse,
  readEnrollment,
} from "../harness/provisioning-seed";

const config = resolveConfig();
const DAY_MS = 24 * 60 * 60 * 1000;
const COURSE_ID = 990101;

/**
 * The retention cleanup deletes PII and expired rows on a schedule (compose
 * sidecar). Run it once against seeded rows past and within their retention
 * windows and assert it removes only the expired ones.
 */
test.describe("retention cleanup", () => {
  test.describe.configure({ timeout: SPEC_TIMEOUT_MS });

  test("deletes rows past their retention period and keeps recent ones", async () => {
    const old = new Date(Date.now() - 400 * DAY_MS);
    const recent = new Date(Date.now() - 5 * DAY_MS);

    await insertEnrollment(config, {
      courseId: COURSE_ID,
      studentSisUserId: "970001",
      status: "left",
      updatedAt: old,
    });
    await insertEnrollment(config, {
      courseId: COURSE_ID,
      studentSisUserId: "970002",
      status: "left",
      updatedAt: recent,
    });
    await insertEnrollment(config, {
      courseId: COURSE_ID,
      studentSisUserId: "970003",
      status: "active",
      updatedAt: old,
    });
    await insertDlqEntry(config, {
      courseId: COURSE_ID,
      operation: "trigger_sync",
      payload: { courseId: COURSE_ID },
      createdAt: old,
      nextRetryAt: old,
    });
    await insertDlqEntry(config, {
      courseId: COURSE_ID,
      operation: "trigger_sync",
      payload: { courseId: COURSE_ID },
      createdAt: recent,
      nextRetryAt: recent,
    });

    await runDaemonOnce(config, "retention-cleanup");

    // Left past retention is deleted; left within retention and active rows stay.
    expect(await readEnrollment(config, COURSE_ID, "970001")).toBeNull();
    expect(await readEnrollment(config, COURSE_ID, "970002")).not.toBeNull();
    expect(await readEnrollment(config, COURSE_ID, "970003")).not.toBeNull();

    const dlq = await listDlqForCourse(config, COURSE_ID);
    expect(dlq).toHaveLength(1);
    const kept = dlq[0] as { created_at: Date };
    expect(kept.created_at.getTime()).toBeGreaterThan(old.getTime());
  });
});
