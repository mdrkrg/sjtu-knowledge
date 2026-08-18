CREATE TABLE "course_teachers" (
	"course_id" bigint NOT NULL,
	"teacher_email" text NOT NULL,
	"role" text NOT NULL,
	"status" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_teachers_course_id_teacher_email_pk" PRIMARY KEY("course_id","teacher_email")
);
--> statement-breakpoint
CREATE TABLE "dlq" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dlq_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"course_id" bigint NOT NULL,
	"operation" text NOT NULL,
	"payload" jsonb NOT NULL,
	"error" text,
	"retries" integer DEFAULT 0 NOT NULL,
	"next_retry_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "enrollments" (
	"course_id" bigint NOT NULL,
	"student_email" text NOT NULL,
	"student_sis_user_id" text,
	"weknora_user_id" text,
	"status" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollments_course_id_student_email_pk" PRIMARY KEY("course_id","student_email")
);
--> statement-breakpoint
CREATE TABLE "grants" (
	"course_id" bigint PRIMARY KEY NOT NULL,
	"primary_teacher_email" text NOT NULL,
	"primary_teacher_sis_user_id" text,
	"status" text NOT NULL,
	"tenant_id" text,
	"kb_id" text,
	"ds_id" text,
	"last_sync_error" text,
	"term_id" text,
	"term_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roster_sync_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "roster_sync_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"course_id" bigint NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tokens" (
	"teacher_email" text PRIMARY KEY NOT NULL,
	"encrypted_access_token" text NOT NULL,
	"encrypted_refresh_token" text NOT NULL,
	"expires_at" timestamp with time zone,
	"last_refreshed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "ix_course_teachers_course_status" ON "course_teachers" USING btree ("course_id","status");--> statement-breakpoint
CREATE INDEX "ix_dlq_next_retry_at" ON "dlq" USING btree ("next_retry_at");--> statement-breakpoint
CREATE INDEX "ix_dlq_course_id" ON "dlq" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "ix_grants_status" ON "grants" USING btree ("status");--> statement-breakpoint
CREATE INDEX "ix_grants_primary_teacher_email" ON "grants" USING btree ("primary_teacher_email");--> statement-breakpoint
CREATE INDEX "ix_roster_sync_log_course_id" ON "roster_sync_log" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "ix_roster_sync_log_run_at" ON "roster_sync_log" USING btree ("run_at");
