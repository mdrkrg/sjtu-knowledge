import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { AnswerPart, SourceReference } from "@/shared/contracts";

export const workspaces = sqliteTable("workspaces", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  status: text("status").notNull().default("active"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const mockUsers = sqliteTable("mock_users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  email: text("email").notNull().unique(),
  avatar: text("avatar"),
  homeTenantId: integer("home_tenant_id").notNull(),
});

export const organizations = sqliteTable("organizations", {
  id: text("id").primaryKey(),
  tenantId: integer("tenant_id")
    .notNull()
    .unique()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  ownerId: text("owner_id")
    .notNull()
    .references(() => mockUsers.id),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const organizationMembers = sqliteTable(
  "organization_members",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => mockUsers.id),
    role: text("role", { enum: ["owner", "editor", "viewer"] }).notNull(),
    joinedAt: text("joined_at").notNull(),
  },
  (table) => [
    uniqueIndex("ux_organization_members_organization_user").on(table.organizationId, table.userId),
  ],
);

export const workspaceKnowledgeBases = sqliteTable("workspace_knowledge_bases", {
  id: text("id").primaryKey(),
  tenantId: integer("tenant_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const knowledgeBaseShares = sqliteTable(
  "knowledge_base_shares",
  {
    id: text("id").primaryKey(),
    knowledgeBaseId: text("knowledge_base_id")
      .notNull()
      .references(() => workspaceKnowledgeBases.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    permission: text("permission", { enum: ["viewer", "editor"] }).notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("ux_knowledge_base_shares_knowledge_base_organization").on(
      table.knowledgeBaseId,
      table.organizationId,
    ),
  ],
);

export const chatSessions = sqliteTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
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
    workspaceId: integer("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    position: integer("position").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("ux_workspace_cards_workspace_position").on(table.workspaceId, table.position),
  ],
);
