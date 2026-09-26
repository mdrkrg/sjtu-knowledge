import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type {
  AnswerPart,
  AuthMethod,
  CitationDiagnostics,
  CitationIntegrityStatus,
  SourceReference,
} from "@/shared/contracts";

const timestampColumn = (name: string) => timestamp(name, { withTimezone: true, mode: "string" });

export const appAuthSessions = pgTable(
  "app_auth_sessions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    userId: text("user_id").notNull(),
    accessTokenCiphertext: text("access_token_ciphertext").notNull(),
    refreshTokenCiphertext: text("refresh_token_ciphertext").notNull(),
    authMethod: text("auth_method").$type<AuthMethod>().notNull().default("password"),
    tokenVersion: integer("token_version").notNull().default(1),
    createdAt: timestampColumn("created_at").notNull(),
    lastSeenAt: timestampColumn("last_seen_at").notNull(),
    idleExpiresAt: timestampColumn("idle_expires_at").notNull(),
    absoluteExpiresAt: timestampColumn("absolute_expires_at").notNull(),
    refreshLeaseUntil: timestampColumn("refresh_lease_until"),
    revokedAt: timestampColumn("revoked_at"),
  },
  (table) => [
    check(
      "app_auth_sessions_auth_method_check",
      sql`${table.authMethod} IN ('password', 'oauth', 'lti')`,
    ),
    uniqueIndex("ux_app_auth_sessions_token_hash").on(table.tokenHash),
    index("ix_app_auth_sessions_user_expiry").on(table.userId, table.idleExpiresAt),
    index("ix_app_auth_sessions_idle_expires_at").on(table.idleExpiresAt),
    index("ix_app_auth_sessions_revoked_at")
      .on(table.revokedAt)
      .where(sql`${table.revokedAt} IS NOT NULL`),
  ],
);

export const appOAuthTransactions = pgTable(
  "app_oauth_transactions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    stateHash: text("state_hash").notNull(),
    nonceCiphertext: text("nonce_ciphertext").notNull(),
    createdAt: timestampColumn("created_at").notNull(),
    expiresAt: timestampColumn("expires_at").notNull(),
    consumedAt: timestampColumn("consumed_at"),
  },
  (table) => [
    uniqueIndex("ux_app_oauth_transactions_token_hash").on(table.tokenHash),
    index("ix_app_oauth_transactions_expires_at").on(table.expiresAt),
  ],
);

export const chatSessions = pgTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    workflowId: text("workflow_id").notNull(),
    autoTitlePending: boolean("auto_title_pending").notNull().default(false),
    sourceSessionId: text("source_session_id"),
    sourceMessageId: text("source_message_id"),
    createdAt: timestampColumn("created_at").notNull(),
    updatedAt: timestampColumn("updated_at").notNull(),
  },
  (table) => [
    index("ix_chat_sessions_owner_workspace_updated").on(
      table.userId,
      table.workspaceId,
      table.updatedAt,
      table.id,
    ),
  ],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    turnId: text("turn_id"),
    role: text("role").notNull(),
    partsJson: jsonb("parts_json").$type<AnswerPart[]>().notNull(),
    referencesJson: jsonb("references_json").$type<SourceReference[]>().notNull(),
    citationStatus: text("citation_status").$type<CitationIntegrityStatus>(),
    citationDiagnosticsJson: jsonb("citation_diagnostics_json").$type<CitationDiagnostics>(),
    createdAt: timestampColumn("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("ux_chat_messages_session_sequence").on(table.sessionId, table.sequence),
    index("ix_chat_messages_session_sequence").on(table.sessionId, table.sequence),
    check(
      "chat_messages_citation_status_check",
      sql`${table.citationStatus} IS NULL OR ${table.citationStatus} IN ('complete', 'degraded')`,
    ),
  ],
);

export const chatRetrievalSnapshots = pgTable(
  "chat_retrieval_snapshots",
  {
    assistantMessageId: text("assistant_message_id")
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    resultId: text("result_id").notNull(),
    knowledgeId: text("knowledge_id").notNull(),
    score: real("score").notNull(),
    matchType: text("match_type").notNull(),
    subChunkIdsJson: jsonb("sub_chunk_ids_json").$type<string[]>().notNull(),
    content: text("content").notNull(),
    unitFingerprintsJson: jsonb("unit_fingerprints_json").$type<string[]>().notNull(),
  },
  (table) => [
    uniqueIndex("ux_chat_retrieval_snapshots_message_rank").on(
      table.assistantMessageId,
      table.rank,
    ),
  ],
);

export const chatTurns = pgTable(
  "chat_turns",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").notNull(),
    userMessageId: text("user_message_id").notNull(),
    assistantMessageId: text("assistant_message_id"),
    errorCode: text("error_code"),
    createdAt: timestampColumn("created_at").notNull(),
    updatedAt: timestampColumn("updated_at").notNull(),
    heartbeatAt: timestampColumn("heartbeat_at").notNull(),
  },
  (table) => [
    uniqueIndex("ux_chat_turns_session_idempotency").on(table.sessionId, table.idempotencyKey),
    uniqueIndex("ux_chat_turns_user_message").on(table.userMessageId),
    uniqueIndex("ux_chat_turns_assistant_message").on(table.assistantMessageId),
    index("ix_chat_turns_session_updated").on(table.sessionId, table.updatedAt),
  ],
);

export const chatSessionBootstraps = pgTable(
  "chat_session_bootstraps",
  {
    workspaceId: integer("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("ux_chat_session_bootstraps_scope").on(table.workspaceId, table.userId),
    uniqueIndex("ux_chat_session_bootstraps_session").on(table.sessionId),
  ],
);

export const workspaceCards = pgTable(
  "workspace_cards",
  {
    id: text("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    content: text("content").notNull(),
    position: integer("position").notNull(),
    createdAt: timestampColumn("created_at").notNull(),
    updatedAt: timestampColumn("updated_at").notNull(),
    sourceSessionId: text("source_session_id"),
    sourceMessageId: text("source_message_id"),
  },
  (table) => [
    uniqueIndex("ux_workspace_cards_user_position").on(
      table.workspaceId,
      table.userId,
      table.position,
    ),
  ],
);
