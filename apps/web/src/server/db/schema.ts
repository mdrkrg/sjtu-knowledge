import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { AnswerPart, SourceReference } from "@/shared/contracts";

export const chatSessions = sqliteTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull(),
    title: text("title").notNull(),
    workflowId: text("workflow_id").notNull(),
    autoTitlePending: integer("auto_title_pending", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("ix_chat_sessions_workspace_updated").on(table.workspaceId, table.updatedAt)],
);

export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    partsJson: text("parts_json", { mode: "json" }).$type<AnswerPart[]>().notNull(),
    referencesJson: text("references_json", { mode: "json" }).$type<SourceReference[]>().notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("ix_chat_messages_session_created").on(table.sessionId, table.createdAt)],
);

export const workspaceCards = sqliteTable(
  "workspace_cards",
  {
    id: text("id").primaryKey(),
    workspaceId: integer("workspace_id").notNull(),
    content: text("content").notNull(),
    position: integer("position").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("ux_workspace_cards_workspace_position").on(table.workspaceId, table.position),
  ],
);
