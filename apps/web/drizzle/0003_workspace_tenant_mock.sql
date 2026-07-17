PRAGMA foreign_keys=OFF;
--> statement-breakpoint
CREATE TABLE `__new_workspaces` (
  `id` integer PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `description` text DEFAULT '' NOT NULL,
  `status` text DEFAULT 'active' NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_workspaces` (`id`, `name`, `description`, `status`, `created_at`, `updated_at`)
SELECT 10000 + rowid - 1, `name`, '', 'active', `created_at`, `updated_at`
FROM `workspaces`;
--> statement-breakpoint
CREATE TABLE `__new_chat_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `workspace_id` integer NOT NULL,
  `title` text NOT NULL,
  `workflow_id` text NOT NULL,
  `auto_title_pending` integer DEFAULT false NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_chat_sessions` (`id`, `workspace_id`, `title`, `workflow_id`, `auto_title_pending`, `created_at`, `updated_at`)
SELECT `id`, 10000, `title`, `workflow_id`, `auto_title_pending`, `created_at`, `updated_at`
FROM `chat_sessions`;
--> statement-breakpoint
CREATE TABLE `__new_workspace_cards` (
  `id` text PRIMARY KEY NOT NULL,
  `workspace_id` integer NOT NULL,
  `content` text NOT NULL,
  `position` integer NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_workspace_cards` (`id`, `workspace_id`, `content`, `position`, `created_at`, `updated_at`)
SELECT `id`, 10000, `content`, `position`, `created_at`, `updated_at`
FROM `workspace_cards`;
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
CREATE INDEX `ix_chat_sessions_workspace_updated` ON `chat_sessions` (`workspace_id`, `updated_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_workspace_cards_workspace_position` ON `workspace_cards` (`workspace_id`, `position`);
--> statement-breakpoint
CREATE TABLE `mock_users` (
  `id` text PRIMARY KEY NOT NULL,
  `username` text NOT NULL UNIQUE,
  `email` text NOT NULL UNIQUE,
  `avatar` text,
  `home_tenant_id` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `mock_users` (`id`, `username`, `email`, `avatar`, `home_tenant_id`)
VALUES ('mock-user-owner', 'owner', 'owner@example.com', NULL, 10000);
--> statement-breakpoint
CREATE TABLE `organizations` (
  `id` text PRIMARY KEY NOT NULL,
  `tenant_id` integer NOT NULL UNIQUE,
  `name` text NOT NULL,
  `description` text DEFAULT '' NOT NULL,
  `owner_id` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`tenant_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade,
  FOREIGN KEY (`owner_id`) REFERENCES `mock_users`(`id`)
);
--> statement-breakpoint
INSERT INTO `organizations` (`id`, `tenant_id`, `name`, `description`, `owner_id`, `created_at`, `updated_at`)
SELECT 'org-' || `id`, `id`, `name`, `description`, 'mock-user-owner', `created_at`, `updated_at`
FROM `workspaces`;
--> statement-breakpoint
CREATE TABLE `organization_members` (
  `id` text PRIMARY KEY NOT NULL,
  `organization_id` text NOT NULL,
  `user_id` text NOT NULL,
  `role` text NOT NULL,
  `joined_at` text NOT NULL,
  FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE cascade,
  FOREIGN KEY (`user_id`) REFERENCES `mock_users`(`id`)
);
--> statement-breakpoint
INSERT INTO `organization_members` (`id`, `organization_id`, `user_id`, `role`, `joined_at`)
SELECT 'member-owner-' || `id`, 'org-' || `id`, 'mock-user-owner', 'owner', `created_at`
FROM `workspaces`;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_organization_members_organization_user` ON `organization_members` (`organization_id`, `user_id`);
--> statement-breakpoint
CREATE TABLE `workspace_knowledge_bases` (
  `id` text PRIMARY KEY NOT NULL,
  `tenant_id` integer NOT NULL,
  `name` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`tenant_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `knowledge_base_shares` (
  `id` text PRIMARY KEY NOT NULL,
  `knowledge_base_id` text NOT NULL,
  `organization_id` text NOT NULL,
  `permission` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`knowledge_base_id`) REFERENCES `workspace_knowledge_bases`(`id`) ON DELETE cascade,
  FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_knowledge_base_shares_knowledge_base_organization` ON `knowledge_base_shares` (`knowledge_base_id`, `organization_id`);
--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
PRAGMA foreign_key_check;
