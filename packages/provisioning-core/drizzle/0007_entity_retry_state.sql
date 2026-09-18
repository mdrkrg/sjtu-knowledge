ALTER TABLE "course_teachers" ADD COLUMN "revoke_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "course_teachers" ADD COLUMN "revoke_next_retry_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "course_teachers" ADD COLUMN "revoke_last_error" text;
--> statement-breakpoint
ALTER TABLE "course_teachers" ADD COLUMN "revoke_exhausted_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_pause_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_pause_next_retry_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_pause_last_error" text;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_pause_exhausted_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_request_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_request_next_retry_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_request_last_error" text;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_request_exhausted_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "credential_push_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "credential_push_next_retry_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "credential_push_last_error" text;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "credential_push_exhausted_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "delete_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "delete_next_retry_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "delete_last_error" text;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "delete_exhausted_at" timestamptz;
