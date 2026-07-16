CREATE TABLE `workspaces` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `workspaces` (`id`, `name`, `created_at`, `updated_at`)
VALUES ('00000000-0000-4000-8000-000000000001', 'SE2303-01 软件工程', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE TABLE `__new_chat_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `workspace_id` text NOT NULL,
  `title` text NOT NULL,
  `workflow_id` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_chat_sessions` (`id`, `workspace_id`, `title`, `workflow_id`, `created_at`, `updated_at`)
SELECT `id`, '00000000-0000-4000-8000-000000000001', `title`, `workflow_id`, `created_at`, `updated_at`
FROM `chat_sessions`;
--> statement-breakpoint
CREATE TABLE `__new_chat_messages` (
  `id` text PRIMARY KEY NOT NULL,
  `session_id` text NOT NULL,
  `role` text NOT NULL,
  `parts_json` text NOT NULL,
  `references_json` text NOT NULL,
  `created_at` text NOT NULL,
  FOREIGN KEY (`session_id`) REFERENCES `__new_chat_sessions`(`id`) ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_chat_messages` (`id`, `session_id`, `role`, `parts_json`, `references_json`, `created_at`)
SELECT `id`, `session_id`, `role`, `parts_json`, `references_json`, `created_at`
FROM `chat_messages`;
--> statement-breakpoint
DROP TABLE `chat_messages`;
--> statement-breakpoint
DROP TABLE `chat_sessions`;
--> statement-breakpoint
ALTER TABLE `__new_chat_sessions` RENAME TO `chat_sessions`;
--> statement-breakpoint
ALTER TABLE `__new_chat_messages` RENAME TO `chat_messages`;
--> statement-breakpoint
CREATE INDEX `ix_chat_sessions_workspace_updated` ON `chat_sessions` (`workspace_id`, `updated_at`);
--> statement-breakpoint
CREATE INDEX `ix_chat_messages_session_created` ON `chat_messages` (`session_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `workspace_cards` (
  `id` text PRIMARY KEY NOT NULL,
  `workspace_id` text NOT NULL,
  `content` text NOT NULL,
  `position` integer NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_workspace_cards_workspace_position` ON `workspace_cards` (`workspace_id`, `position`);
--> statement-breakpoint
PRAGMA foreign_key_check;
