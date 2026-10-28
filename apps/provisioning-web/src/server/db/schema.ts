import {
  bigint,
  boolean,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export {
  contentSyncLog,
  courseTeachers,
  dlq,
  enrollments,
  grants,
  rosterSyncLog,
  tokens,
} from "@sjtu-knowledge/provisioning-core";

export const portalSessions = pgTable(
  "portal_sessions",
  {
    id: uuid("id").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    canvasUserId: text("canvas_user_id").notNull(),
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    sisUserId: text("sis_user_id"),
    ltiSub: text("lti_sub"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ix_portal_sessions_expires_at").on(table.expiresAt),
    index("ix_portal_sessions_canvas_user_id").on(table.canvasUserId),
  ],
);

export const portalOauthTransactions = pgTable(
  "portal_oauth_transactions",
  {
    id: uuid("id").primaryKey(),
    stateHash: text("state_hash").notNull().unique(),
    sessionId: uuid("session_id"),
    canvasUserId: text("canvas_user_id"),
    email: text("email"),
    encryptedAccessToken: text("encrypted_access_token"),
    encryptedRefreshToken: text("encrypted_refresh_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    intendedCourseId: bigint("intended_course_id", { mode: "number" }),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ix_portal_oauth_transactions_expires_at").on(table.expiresAt)],
);

export const portalConsents = pgTable(
  "portal_consents",
  {
    teacherEmail: text("teacher_email").notNull(),
    courseId: bigint("course_id", { mode: "number" }).notNull(),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }).notNull(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
    // TODO(#69): drop after the retired consent version ages out; new rows
    // are written with a fixed marker by the store.
    policyVersion: text("policy_version").notNull(),
  },
  (table) => [primaryKey({ columns: [table.teacherEmail, table.courseId] })],
);

export const portalAdminAllowlist = pgTable("portal_admin_allowlist", {
  email: text("email").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const portalAuditEvents = pgTable(
  "portal_audit_events",
  {
    id: uuid("id").primaryKey(),
    actorEmail: text("actor_email").notNull(),
    actorCanvasUserId: text("actor_canvas_user_id").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ix_portal_audit_events_created_at").on(table.createdAt)],
);
