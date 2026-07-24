CREATE TABLE `app_oauth_transactions` (
  `id` text PRIMARY KEY NOT NULL,
  `token_hash` text NOT NULL,
  `state_hash` text NOT NULL,
  `nonce_ciphertext` text NOT NULL,
  `created_at` text NOT NULL,
  `expires_at` text NOT NULL,
  `consumed_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_app_oauth_transactions_token_hash` ON `app_oauth_transactions` (`token_hash`);
--> statement-breakpoint
CREATE INDEX `ix_app_oauth_transactions_expires_at` ON `app_oauth_transactions` (`expires_at`);
