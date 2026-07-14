import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { AnswerPart, SourceReference } from "@/shared/contracts";

export const chatSessions = sqliteTable("chat_sessions", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  workflowId: text("workflow_id").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});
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
