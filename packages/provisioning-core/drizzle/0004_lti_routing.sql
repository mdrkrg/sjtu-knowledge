-- LTI routing support. Before the first production deploy (no data in
-- existing environments yet), this file can be folded back into a
-- regenerated single 0000: delete 0001-0004, run
-- `pnpm --filter @sjtu-knowledge/provisioning-core run db:generate`, and
-- recreate dev databases so the runner re-applies the fresh 0000.
ALTER TABLE "grants" ADD COLUMN "lti_context_id" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_grants_lti_context_id" ON "grants" ("lti_context_id");
--> statement-breakpoint
ALTER TABLE "enrollments" ADD COLUMN "lti_binding_pushed_at" timestamp with time zone;
