-- LTI routing support. Before the first production deploy (no data in
-- existing environments yet), this file can be folded back into a
-- regenerated single 0000: delete 0001-0004, run
-- `pnpm --filter @sjtu-knowledge/provisioning-core run db:generate`, and
-- recreate dev databases so the runner re-applies the fresh 0000.
ALTER TABLE "grants" ADD COLUMN "lti_context_id" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_grants_lti_context_id" ON "grants" ("lti_context_id");
--> statement-breakpoint
ALTER TABLE "enrollments" DROP CONSTRAINT "enrollments_course_id_student_email_pk";
--> statement-breakpoint
ALTER TABLE "enrollments" ALTER COLUMN "student_email" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "enrollments" ALTER COLUMN "student_sis_user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_course_id_student_sis_user_id_pk" PRIMARY KEY("course_id","student_sis_user_id");
