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
    email: text("email").notNull(),
    displayName: text("display_name").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ix_portal_sessions_expires_at").on(table.expiresAt)],
);

export const portalOauthTransactions = pgTable(
  "portal_oauth_transactions",
  {
    encryptedAccessToken: text("encrypted_access_token"),
    encryptedRefreshToken: text("encrypted_refresh_token"),
    canvasUserId: text("canvas_user_id"),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }),
    id: uuid("id").primaryKey(),
    stateHash: text("state_hash").notNull().unique(),
    sessionId: uuid("session_id").notNull(),
    email: text("email").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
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
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    metadata: jsonb("metadata").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ix_portal_audit_events_created_at").on(table.createdAt)],
);
