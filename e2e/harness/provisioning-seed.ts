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

/** A portal session by row id; null once an entry has replaced it. */
export async function readPortalSessionById(
  config: E2eConfig,
  id: string,
): Promise<Record<string, unknown> | null> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query("SELECT * FROM portal_sessions WHERE id = $1", [id]);
    return result.rows[0] ?? null;
  });
}

/** How many portal sessions exist for a teacher (credential-binding assertions). */
export async function countPortalSessions(config: E2eConfig, email: string): Promise<number> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query(
      "SELECT count(*)::int AS count FROM portal_sessions WHERE email = $1",
      [email],
    );
    return result.rows[0].count as number;
  });
}

/** The newest OAuth transaction (credential-binding assertions). */
export async function readLatestOauthTransaction(
  config: E2eConfig,
): Promise<Record<string, unknown> | null> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query(
      "SELECT * FROM portal_oauth_transactions ORDER BY created_at DESC LIMIT 1",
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

/** Insert or replace an enrollment row with an explicit status and timestamp. */
export async function insertEnrollment(
  config: E2eConfig,
  row: {
    courseId: number;
    studentSisUserId: string;
    status: "active" | "left";
    updatedAt?: Date;
  },
): Promise<void> {
  await withClient(config.provisioningDbUrl, async (client) => {
    await client.query(
      `INSERT INTO enrollments (course_id, student_sis_user_id, student_email, status, updated_at)
       VALUES ($1, $2, NULL, $3, $4)
       ON CONFLICT (course_id, student_sis_user_id) DO UPDATE SET
         status = EXCLUDED.status, updated_at = EXCLUDED.updated_at`,
      [row.courseId, row.studentSisUserId, row.status, row.updatedAt ?? new Date()],
    );
  });
}

export interface DlqSeed {
  courseId: number;
  operation: string;
  payload: Record<string, unknown>;
  error?: string;
  retries?: number;
  nextRetryAt?: Date;
  createdAt?: Date;
}

/** Insert a dlq entry directly, for replay and retention scenarios. */
export async function insertDlqEntry(config: E2eConfig, entry: DlqSeed): Promise<void> {
  await withClient(config.provisioningDbUrl, async (client) => {
    await client.query(
      `INSERT INTO dlq (course_id, operation, payload, error, retries, next_retry_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        entry.courseId,
        entry.operation,
        JSON.stringify(entry.payload),
        entry.error ?? null,
        entry.retries ?? 0,
        entry.nextRetryAt ?? new Date(),
        entry.createdAt ?? new Date(),
      ],
    );
  });
}

/**
 * Update selected grant columns. Only keys carrying a defined value are set;
 * an explicit null clears a nullable column. A key that is present but
 * undefined is ignored, so callers can spread optional patches safely.
 */
export async function updateGrant(
  config: E2eConfig,
  courseId: number,
  patch: Partial<{
    status: string;
    tenantId: string | null;
    kbId: string | null;
    dsId: string | null;
    lastSyncError: string | null;
  }>,
): Promise<void> {
  const assignments: string[] = [];
  const values: unknown[] = [courseId];
  const set = (column: string, value: unknown): void => {
    values.push(value);
    assignments.push(`${column} = $${values.length}`);
  };
  if (patch.status !== undefined) set("status", patch.status);
  if (patch.tenantId !== undefined) set("tenant_id", patch.tenantId);
  if (patch.kbId !== undefined) set("kb_id", patch.kbId);
  if (patch.dsId !== undefined) set("ds_id", patch.dsId);
  if (patch.lastSyncError !== undefined) set("last_sync_error", patch.lastSyncError);
  if (assignments.length === 0) return;
  await withClient(config.provisioningDbUrl, async (client) => {
    await client.query(`UPDATE grants SET ${assignments.join(", ")} WHERE course_id = $1`, values);
  });
}

/** Portal audit rows for one action and target, newest first. */
export async function listAuditEvents(
  config: E2eConfig,
  action: string,
  targetId: string,
): Promise<Array<Record<string, unknown>>> {
  return withClient(config.provisioningDbUrl, async (client) => {
    const result = await client.query(
      "SELECT * FROM portal_audit_events WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC",
      [action, targetId],
    );
    return result.rows;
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
