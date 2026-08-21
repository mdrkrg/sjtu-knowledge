ALTER TABLE "grants" ADD COLUMN "course_name" text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "course_code" text NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE "content_sync_log" (
  "id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "course_id" bigint NOT NULL,
  "status" text NOT NULL,
  "error" text,
  "started_at" timestamptz NOT NULL,
  "finished_at" timestamptz,
  "observed_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "ix_content_sync_log_course_id" ON "content_sync_log" ("course_id");
--> statement-breakpoint
CREATE INDEX "ix_content_sync_log_observed_at" ON "content_sync_log" ("observed_at");
--> statement-breakpoint
ALTER TABLE "portal_oauth_transactions" ADD COLUMN "intended_course_id" bigint;
