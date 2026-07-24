CREATE INDEX `ix_app_auth_sessions_idle_expires_at` ON `app_auth_sessions` (`idle_expires_at`);
--> statement-breakpoint
CREATE INDEX `ix_app_auth_sessions_revoked_at` ON `app_auth_sessions` (`revoked_at`) WHERE `revoked_at` IS NOT NULL;
