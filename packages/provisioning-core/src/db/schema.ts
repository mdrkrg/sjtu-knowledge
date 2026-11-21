import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const grants = pgTable(
  "grants",
  {
    courseId: bigint("course_id", { mode: "number" }).primaryKey(),
    activeSyncTeacherEmail: text("active_sync_teacher_email").notNull(),
    activeSyncTeacherSisUserId: text("active_sync_teacher_sis_user_id"),
    status: text("status").notNull(),
    tenantId: text("tenant_id"),
    kbId: text("kb_id"),
    dsId: text("ds_id"),
    ltiContextId: text("lti_context_id"),
    lastSyncError: text("last_sync_error"),
    termId: text("term_id"),
    termName: text("term_name"),
    courseName: text("course_name").notNull().default(""),
    courseCode: text("course_code").notNull().default(""),
    /**
     * Canvas SIS course id (`sis_source_id`). Null when Canvas hides SIS data
     * from the caller or the course was never SIS-imported. Used for display
     * identity and support traceability, never as a routing key; deliberately
     * not unique, because a deleted course's SIS id may be reused for a new
     * course while its grant row survives as the rebuild anchor.
     */
    sisCourseId: text("sis_course_id"),
    syncPausedAt: timestamp("sync_paused_at", { withTimezone: true }),
    syncPauseAppliedAt: timestamp("sync_pause_applied_at", { withTimezone: true }),
    syncPausedBy: text("sync_paused_by"),
    syncPauseReason: text("sync_pause_reason"),
    syncRequestedAt: timestamp("sync_requested_at", { withTimezone: true }),
    syncPauseAttempts: integer("sync_pause_attempts").notNull().default(0),
    syncPauseNextRetryAt: timestamp("sync_pause_next_retry_at", { withTimezone: true }),
    syncPauseLastError: text("sync_pause_last_error"),
    syncPauseExhaustedAt: timestamp("sync_pause_exhausted_at", { withTimezone: true }),
    syncRequestAttempts: integer("sync_request_attempts").notNull().default(0),
    syncRequestNextRetryAt: timestamp("sync_request_next_retry_at", { withTimezone: true }),
    syncRequestLastError: text("sync_request_last_error"),
    syncRequestExhaustedAt: timestamp("sync_request_exhausted_at", { withTimezone: true }),
    credentialPushAttempts: integer("credential_push_attempts").notNull().default(0),
    credentialPushNextRetryAt: timestamp("credential_push_next_retry_at", { withTimezone: true }),
    credentialPushLastError: text("credential_push_last_error"),
    credentialPushExhaustedAt: timestamp("credential_push_exhausted_at", { withTimezone: true }),
    deleteAttempts: integer("delete_attempts").notNull().default(0),
    deleteNextRetryAt: timestamp("delete_next_retry_at", { withTimezone: true }),
    deleteLastError: text("delete_last_error"),
    deleteExhaustedAt: timestamp("delete_exhausted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ix_grants_status").on(table.status),
    index("ix_grants_active_sync_teacher_email").on(table.activeSyncTeacherEmail),
    uniqueIndex("uq_grants_lti_context_id").on(table.ltiContextId),
  ],
);

export const courseTeachers = pgTable(
  "course_teachers",
  {
    courseId: bigint("course_id", { mode: "number" }).notNull(),
    teacherEmail: text("teacher_email").notNull(),
    status: text("status").notNull(),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokeAttempts: integer("revoke_attempts").notNull().default(0),
    revokeNextRetryAt: timestamp("revoke_next_retry_at", { withTimezone: true }),
    revokeLastError: text("revoke_last_error"),
    revokeExhaustedAt: timestamp("revoke_exhausted_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.courseId, table.teacherEmail] }),
    index("ix_course_teachers_course_status").on(table.courseId, table.status),
  ],
);

export const tokens = pgTable("tokens", {
  teacherEmail: text("teacher_email").primaryKey(),
  encryptedAccessToken: text("encrypted_access_token").notNull(),
  encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true }),
});

export const enrollments = pgTable(
  "enrollments",
  {
    courseId: bigint("course_id", { mode: "number" }).notNull(),
    studentSisUserId: text("student_sis_user_id").notNull(),
    studentEmail: text("student_email"),
    weknoraUserId: text("weknora_user_id"),
    status: text("status").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.courseId, table.studentSisUserId] })],
);

export const rosterSyncLog = pgTable(
  "roster_sync_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    courseId: bigint("course_id", { mode: "number" }).notNull(),
    status: text("status").notNull(),
    error: text("error"),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ix_roster_sync_log_course_id").on(table.courseId),
    index("ix_roster_sync_log_run_at").on(table.runAt),
  ],
);

export const contentSyncLog = pgTable(
  "content_sync_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    courseId: bigint("course_id", { mode: "number" }).notNull(),
    status: text("status").notNull(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ix_content_sync_log_course_id").on(table.courseId),
    index("ix_content_sync_log_observed_at").on(table.observedAt),
  ],
);

export const dlq = pgTable(
  "dlq",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    courseId: bigint("course_id", { mode: "number" }).notNull(),
    operation: text("operation").notNull(),
    payload: jsonb("payload").notNull(),
    error: text("error"),
    retries: integer("retries").notNull().default(0),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ix_dlq_next_retry_at").on(table.nextRetryAt),
    index("ix_dlq_course_id").on(table.courseId),
  ],
);
