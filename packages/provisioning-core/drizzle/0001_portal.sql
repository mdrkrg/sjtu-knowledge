CREATE TABLE "portal_sessions" (
  "id" uuid PRIMARY KEY,
  "token_hash" text NOT NULL UNIQUE,
  "canvas_user_id" text NOT NULL,
  "email" text NOT NULL,
  "display_name" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "ix_portal_sessions_expires_at" ON "portal_sessions" ("expires_at");
--> statement-breakpoint
CREATE INDEX "ix_portal_sessions_canvas_user_id" ON "portal_sessions" ("canvas_user_id");
--> statement-breakpoint
CREATE TABLE "portal_oauth_transactions" (
  "id" uuid PRIMARY KEY,
  "state_hash" text NOT NULL UNIQUE,
  "session_id" uuid,
  "canvas_user_id" text,
  "email" text,
  "encrypted_access_token" text,
  "encrypted_refresh_token" text,
  "access_token_expires_at" timestamptz,
  "authorized_at" timestamptz,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "completed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "ix_portal_oauth_transactions_expires_at" ON "portal_oauth_transactions" ("expires_at");
--> statement-breakpoint
CREATE TABLE "portal_consents" (
  "teacher_email" text NOT NULL,
  "course_id" bigint NOT NULL,
  "authorized_at" timestamptz NOT NULL,
  "confirmed_at" timestamptz NOT NULL,
  "policy_version" text NOT NULL,
  CONSTRAINT "portal_consents_teacher_email_course_id_pk" PRIMARY KEY ("teacher_email", "course_id")
);
--> statement-breakpoint
CREATE TABLE "portal_admin_allowlist" (
  "email" text PRIMARY KEY,
  "enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "portal_audit_events" (
  "id" uuid PRIMARY KEY,
  "actor_canvas_user_id" text NOT NULL,
  "actor_email" text NOT NULL,
  "action" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "ix_portal_audit_events_created_at" ON "portal_audit_events" ("created_at");
