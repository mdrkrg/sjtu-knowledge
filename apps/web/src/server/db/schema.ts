import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type {
  AnswerPart,
  CitationDiagnostics,
  CitationIntegrityStatus,
  SourceReference,
} from "@/shared/contracts";

export const appAuthSessions = sqliteTable(
  "app_auth_sessions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    userId: text("user_id").notNull(),
    accessTokenCiphertext: text("access_token_ciphertext").notNull(),
    refreshTokenCiphertext: text("refresh_token_ciphertext").notNull(),
    tokenVersion: integer("token_version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    idleExpiresAt: text("idle_expires_at").notNull(),
    absoluteExpiresAt: text("absolute_expires_at").notNull(),
    refreshLeaseUntil: text("refresh_lease_until"),
    revokedAt: text("revoked_at"),
  },
  (table) => [
    uniqueIndex("ux_app_auth_sessions_token_hash").on(table.tokenHash),
    index("ix_app_auth_sessions_user_expiry").on(table.userId, table.idleExpiresAt),
    index("ix_app_auth_sessions_idle_expires_at").on(table.idleExpiresAt),
    index("ix_app_auth_sessions_revoked_at")
      .on(table.revokedAt)
      .where(sql`${table.revokedAt} IS NOT NULL`),
  ],
);

export const appOAuthTransactions = sqliteTable(
  "app_oauth_transactions",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    stateHash: text("state_hash").notNull(),
    nonceCiphertext: text("nonce_ciphertext").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    consumedAt: text("consumed_at"),
  },
  (table) => [
    uniqueIndex("ux_app_oauth_transactions_token_hash").on(table.tokenHash),
    index("ix_app_oauth_transactions_expires_at").on(table.expiresAt),
  ],
);

export const chatSessions = sqliteTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    workflowId: text("workflow_id").notNull(),
    autoTitlePending: integer("auto_title_pending", { mode: "boolean" }).notNull().default(false),
    sourceSessionId: text("source_session_id"),
    sourceMessageId: text("source_message_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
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

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    turnId: text("turn_id"),
    role: text("role").notNull(),
    partsJson: text("parts_json", { mode: "json" }).$type<AnswerPart[]>().notNull(),
    referencesJson: text("references_json", { mode: "json" }).$type<SourceReference[]>().notNull(),
    citationStatus: text("citation_status").$type<CitationIntegrityStatus>(),
    citationDiagnosticsJson: text("citation_diagnostics_json", {
      mode: "json",
    }).$type<CitationDiagnostics>(),
    createdAt: text("created_at").notNull(),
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

export const chatRetrievalSnapshots = sqliteTable(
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
    subChunkIdsJson: text("sub_chunk_ids_json", { mode: "json" }).$type<string[]>().notNull(),
    content: text("content").notNull(),
    unitFingerprintsJson: text("unit_fingerprints_json", { mode: "json" })
      .$type<string[]>()
      .notNull(),
  },
  (table) => [
    uniqueIndex("ux_chat_retrieval_snapshots_message_rank").on(
      table.assistantMessageId,
      table.rank,
    ),
  ],
);

export const chatTurns = sqliteTable(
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
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    heartbeatAt: text("heartbeat_at").notNull(),
  },
  (table) => [
    uniqueIndex("ux_chat_turns_session_idempotency").on(table.sessionId, table.idempotencyKey),
    uniqueIndex("ux_chat_turns_user_message").on(table.userMessageId),
    uniqueIndex("ux_chat_turns_assistant_message").on(table.assistantMessageId),
    index("ix_chat_turns_session_updated").on(table.sessionId, table.updatedAt),
  ],
);

export const chatSessionBootstraps = sqliteTable(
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

export const workspaceCards = sqliteTable(
  "workspace_cards",
  {
    id: text("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    content: text("content").notNull(),
    position: integer("position").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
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
