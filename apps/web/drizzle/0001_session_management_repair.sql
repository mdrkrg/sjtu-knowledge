ALTER TABLE `chat_sessions` ADD COLUMN `user_id` text NOT NULL DEFAULT 'migration-pending';
--> statement-breakpoint
CREATE INDEX `ix_chat_sessions_owner_workspace_updated` ON `chat_sessions` (`user_id`,`workspace_id`,`updated_at`,`id`);
--> statement-breakpoint
ALTER TABLE `chat_messages` ADD COLUMN `sequence` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `chat_messages` ADD COLUMN `turn_id` text;
--> statement-breakpoint
UPDATE `chat_messages`
SET `sequence` = (
  SELECT COUNT(*) FROM `chat_messages` AS prior
  WHERE prior.`session_id` = `chat_messages`.`session_id`
    AND (prior.`created_at` < `chat_messages`.`created_at`
      OR (prior.`created_at` = `chat_messages`.`created_at` AND prior.`id` <= `chat_messages`.`id`))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_chat_messages_session_sequence` ON `chat_messages` (`session_id`,`sequence`);
--> statement-breakpoint
CREATE INDEX `ix_chat_messages_session_sequence` ON `chat_messages` (`session_id`,`sequence`);
--> statement-breakpoint
CREATE TABLE `app_auth_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `token_hash` text NOT NULL,
  `user_id` text NOT NULL,
  `access_token_ciphertext` text NOT NULL,
  `refresh_token_ciphertext` text NOT NULL,
  `token_version` integer DEFAULT 1 NOT NULL,
  `created_at` text NOT NULL,
  `last_seen_at` text NOT NULL,
  `idle_expires_at` text NOT NULL,
  `absolute_expires_at` text NOT NULL,
  `refresh_lease_until` text,
  `revoked_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_app_auth_sessions_token_hash` ON `app_auth_sessions` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `ix_app_auth_sessions_user_expiry` ON `app_auth_sessions` (`user_id`,`idle_expires_at`);
--> statement-breakpoint
CREATE TABLE `chat_turns` (
  `id` text PRIMARY KEY NOT NULL,
  `session_id` text NOT NULL REFERENCES `chat_sessions`(`id`) ON DELETE CASCADE,
  `idempotency_key` text NOT NULL,
  `status` text NOT NULL,
  `user_message_id` text NOT NULL,
  `assistant_message_id` text,
  `error_code` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  `heartbeat_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_chat_turns_session_idempotency` ON `chat_turns` (`session_id`,`idempotency_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_chat_turns_user_message` ON `chat_turns` (`user_message_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_chat_turns_assistant_message` ON `chat_turns` (`assistant_message_id`);
--> statement-breakpoint
CREATE INDEX `ix_chat_turns_session_updated` ON `chat_turns` (`session_id`,`updated_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_chat_turns_active_session` ON `chat_turns` (`session_id`) WHERE `status` IN ('pending','streaming');
--> statement-breakpoint
CREATE TABLE `chat_session_bootstraps` (
  `workspace_id` integer NOT NULL,
  `user_id` text NOT NULL,
  `session_id` text NOT NULL REFERENCES `chat_sessions`(`id`) ON DELETE CASCADE,
  PRIMARY KEY (`workspace_id`,`user_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_chat_session_bootstraps_session` ON `chat_session_bootstraps` (`session_id`);
