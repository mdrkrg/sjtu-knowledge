import type { E2eConfig } from "./config";
import { withClient } from "./db";

export interface GrantSeed {
  courseId: number;
  teacherEmail: string;
  teacherSisUserId: string | null;
  tenantId: string;
  kbId: string;
  dsId: string;
  ltiContextId: string;
  courseName?: string;
  courseCode?: string;
}

/**
 * Seed active grants for handoff routing. Mirrors what the daemon converges
 * to: status=active, tenant/kb/ds filled, lti_context_id backfilled from
 * Canvas. Upsert by course_id so fixture updates are idempotent.
 */
export async function seedGrants(config: E2eConfig, grants: GrantSeed[]): Promise<void> {
  await withClient(config.provisioningDbUrl, async (client) => {
    for (const grant of grants) {
      await client.query(
        `INSERT INTO grants
           (course_id, active_sync_teacher_email, active_sync_teacher_sis_user_id,
            status, tenant_id, kb_id, ds_id, lti_context_id, course_name, course_code)
         VALUES ($1, $2, $3, 'active', $4, $5, $6, $7, $8, $9)
         ON CONFLICT (course_id) DO UPDATE SET
           active_sync_teacher_email = EXCLUDED.active_sync_teacher_email,
           active_sync_teacher_sis_user_id = EXCLUDED.active_sync_teacher_sis_user_id,
           status = 'active',
           tenant_id = EXCLUDED.tenant_id,
           kb_id = EXCLUDED.kb_id,
           ds_id = EXCLUDED.ds_id,
           lti_context_id = EXCLUDED.lti_context_id,
           course_name = EXCLUDED.course_name,
           course_code = EXCLUDED.course_code,
           last_sync_error = NULL`,
        [
          grant.courseId,
          grant.teacherEmail,
          grant.teacherSisUserId,
          grant.tenantId,
          grant.kbId,
          grant.dsId,
          grant.ltiContextId,
          grant.courseName ?? `Course ${grant.courseId}`,
          grant.courseCode ?? `E2E-${grant.courseId}`,
        ],
      );
    }
  });
}

export async function readGrant(
  config: E2eConfig,
  courseId: number,
): Promise<Record<string, unknown> | null> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query("SELECT * FROM grants WHERE course_id = $1", [courseId]);
    return result.rows[0] ?? null;
  });
}

export async function readConsent(
  config: E2eConfig,
  teacherEmail: string,
  courseId: number,
): Promise<Record<string, unknown> | null> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query(
      "SELECT * FROM portal_consents WHERE teacher_email = $1 AND course_id = $2",
      [teacherEmail, courseId],
    );
    return result.rows[0] ?? null;
  });
}

export async function readCourseTeacher(
  config: E2eConfig,
  courseId: number,
  teacherEmail: string,
): Promise<Record<string, unknown> | null> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query(
      "SELECT * FROM course_teachers WHERE course_id = $1 AND teacher_email = $2",
      [courseId, teacherEmail],
    );
    return result.rows[0] ?? null;
  });
}

/** The newest portal session for a teacher (LTI launch assertions). */
export async function readLtiPortalSession(
  config: E2eConfig,
  email: string,
): Promise<Record<string, unknown> | null> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query(
      "SELECT * FROM portal_sessions WHERE email = $1 ORDER BY created_at DESC LIMIT 1",
      [email],
    );
    return result.rows[0] ?? null;
  });
}

export async function readEnrollment(
  config: E2eConfig,
  courseId: number,
  studentSisUserId: string,
): Promise<Record<string, unknown> | null> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query(
      "SELECT * FROM enrollments WHERE course_id = $1 AND student_sis_user_id = $2",
      [courseId, studentSisUserId],
    );
    return result.rows[0] ?? null;
  });
}

/**
 * Pre-insert an active enrollment row, simulating a converged roster from an
 * earlier sweep (used to guard against over-eager removals).
 */
export async function insertActiveEnrollment(
  config: E2eConfig,
  courseId: number,
  studentSisUserId: string,
): Promise<void> {
  await withClient(config.provisioningDbUrl, async (client) => {
    await client.query(
      `INSERT INTO enrollments (course_id, student_sis_user_id, student_email, status)
       VALUES ($1, $2, NULL, 'active')
       ON CONFLICT (course_id, student_sis_user_id) DO UPDATE SET status = 'active'`,
      [courseId, studentSisUserId],
    );
  });
}

/** Roster sync log rows for one course, newest first. */
export async function listRosterLogs(
  config: E2eConfig,
  courseId: number,
): Promise<Array<Record<string, unknown>>> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query(
      "SELECT * FROM roster_sync_log WHERE course_id = $1 ORDER BY id DESC",
      [courseId],
    );
    return result.rows;
  });
}

export async function listDlqForCourse(
  config: E2eConfig,
  courseId: number,
): Promise<Array<Record<string, unknown>>> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query("SELECT * FROM dlq WHERE course_id = $1 ORDER BY id DESC", [
      courseId,
    ]);
    return result.rows;
  });
}
