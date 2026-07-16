PRAGMA foreign_keys=OFF;
--> statement-breakpoint
CREATE TABLE `__new_workspaces` (`id` integer PRIMARY KEY NOT NULL, `name` text NOT NULL, `description` text NOT NULL DEFAULT '', `status` text NOT NULL DEFAULT 'active', `created_at` text NOT NULL, `updated_at` text NOT NULL);
--> statement-breakpoint
INSERT INTO `__new_workspaces` (`id`, `name`, `description`, `status`, `created_at`, `updated_at`) SELECT 10000, `name`, '', 'active', `created_at`, `updated_at` FROM `workspaces` LIMIT 1;
--> statement-breakpoint
CREATE TABLE `__new_chat_sessions` (`id` text PRIMARY KEY NOT NULL, `workspace_id` integer NOT NULL REFERENCES `__new_workspaces`(`id`) ON DELETE cascade, `title` text NOT NULL, `workflow_id` text NOT NULL, `auto_title_pending` integer NOT NULL DEFAULT false, `created_at` text NOT NULL, `updated_at` text NOT NULL);
--> statement-breakpoint
INSERT INTO `__new_chat_sessions` SELECT `id`, 10000, `title`, `workflow_id`, `auto_title_pending`, `created_at`, `updated_at` FROM `chat_sessions`;
--> statement-breakpoint
CREATE TABLE `__new_workspace_cards` (`id` text PRIMARY KEY NOT NULL, `workspace_id` integer NOT NULL REFERENCES `__new_workspaces`(`id`) ON DELETE cascade, `content` text NOT NULL, `position` integer NOT NULL, `created_at` text NOT NULL, `updated_at` text NOT NULL);
--> statement-breakpoint
INSERT INTO `__new_workspace_cards` SELECT `id`, 10000, `content`, `position`, `created_at`, `updated_at` FROM `workspace_cards`;
--> statement-breakpoint
DROP TABLE `workspace_cards`;
--> statement-breakpoint
DROP TABLE `chat_sessions`;
--> statement-breakpoint
DROP TABLE `workspaces`;
--> statement-breakpoint
ALTER TABLE `__new_workspaces` RENAME TO `workspaces`;
--> statement-breakpoint
ALTER TABLE `__new_chat_sessions` RENAME TO `chat_sessions`;
--> statement-breakpoint
ALTER TABLE `__new_workspace_cards` RENAME TO `workspace_cards`;
--> statement-breakpoint
CREATE INDEX `ix_chat_sessions_workspace_updated` ON `chat_sessions` (`workspace_id`,`updated_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_workspace_cards_workspace_position` ON `workspace_cards` (`workspace_id`,`position`);
--> statement-breakpoint
CREATE TABLE `mock_users` (`id` text PRIMARY KEY NOT NULL, `username` text NOT NULL UNIQUE, `email` text NOT NULL UNIQUE, `avatar` text, `home_tenant_id` integer NOT NULL);
--> statement-breakpoint
INSERT INTO `mock_users` VALUES ('mock-user-owner', 'owner', 'owner@example.com', NULL, 10000), ('mock-user-alice', 'alice', 'alice@example.com', NULL, 20001), ('mock-user-bob', 'bob', 'bob@example.com', NULL, 20002);
--> statement-breakpoint
CREATE TABLE `organizations` (`id` text PRIMARY KEY NOT NULL, `tenant_id` integer NOT NULL UNIQUE REFERENCES `workspaces`(`id`) ON DELETE cascade, `name` text NOT NULL, `description` text NOT NULL DEFAULT '', `owner_id` text NOT NULL REFERENCES `mock_users`(`id`), `created_at` text NOT NULL, `updated_at` text NOT NULL);
--> statement-breakpoint
INSERT INTO `organizations` SELECT 'org-10000', 10000, `name`, `description`, 'mock-user-owner', `created_at`, `updated_at` FROM `workspaces`;
--> statement-breakpoint
CREATE TABLE `organization_members` (`id` text PRIMARY KEY NOT NULL, `organization_id` text NOT NULL REFERENCES `organizations`(`id`) ON DELETE cascade, `user_id` text NOT NULL REFERENCES `mock_users`(`id`), `role` text NOT NULL, `joined_at` text NOT NULL, UNIQUE(`organization_id`,`user_id`));
--> statement-breakpoint
INSERT INTO `organization_members` SELECT 'member-owner-10000', 'org-10000', 'mock-user-owner', 'owner', `created_at` FROM `workspaces`;
--> statement-breakpoint
CREATE TABLE `workspace_knowledge_bases` (`id` text PRIMARY KEY NOT NULL, `tenant_id` integer NOT NULL REFERENCES `workspaces`(`id`) ON DELETE cascade, `name` text NOT NULL, `created_at` text NOT NULL, `updated_at` text NOT NULL);
--> statement-breakpoint
INSERT INTO `workspace_knowledge_bases` SELECT 'kb-10000', 10000, `name`, `created_at`, `updated_at` FROM `workspaces`;
--> statement-breakpoint
CREATE TABLE `knowledge_base_shares` (`id` text PRIMARY KEY NOT NULL, `knowledge_base_id` text NOT NULL REFERENCES `workspace_knowledge_bases`(`id`) ON DELETE cascade, `organization_id` text NOT NULL REFERENCES `organizations`(`id`) ON DELETE cascade, `permission` text NOT NULL, `created_at` text NOT NULL, UNIQUE(`knowledge_base_id`,`organization_id`));
--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
PRAGMA foreign_key_check;
