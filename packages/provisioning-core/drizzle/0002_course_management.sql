ALTER TABLE "grants" RENAME COLUMN "primary_teacher_email" TO "active_sync_teacher_email";
--> statement-breakpoint
ALTER TABLE "grants" RENAME COLUMN "primary_teacher_sis_user_id" TO "active_sync_teacher_sis_user_id";
--> statement-breakpoint
DROP INDEX IF EXISTS "ix_grants_primary_teacher_email";
--> statement-breakpoint
CREATE INDEX "ix_grants_active_sync_teacher_email" ON "grants" ("active_sync_teacher_email");
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_paused_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_paused_by" text;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_pause_reason" text;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_requested_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "course_teachers" DROP COLUMN "role";
--> statement-breakpoint
ALTER TABLE "course_teachers" ADD COLUMN "authorized_at" timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
ALTER TABLE "course_teachers" ADD COLUMN "revoked_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sync_pause_applied_at" timestamptz;
