ALTER TABLE "grants" ADD COLUMN "lti_context_id" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_grants_lti_context_id" ON "grants" ("lti_context_id");
--> statement-breakpoint
ALTER TABLE "enrollments" ADD COLUMN "lti_binding_pushed_at" timestamp with time zone;
