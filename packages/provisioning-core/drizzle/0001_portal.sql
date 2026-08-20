CREATE TABLE "portal_sessions" (
  "id" uuid PRIMARY KEY,
  "token_hash" text NOT NULL UNIQUE,
  "email" text NOT NULL,
  "display_name" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "ix_portal_sessions_expires_at" ON "portal_sessions" ("expires_at");
--> statement-breakpoint
CREATE TABLE "portal_oauth_transactions" (
  "id" uuid PRIMARY KEY,
  "state_hash" text NOT NULL UNIQUE,
  "encrypted_access_token" text,
  "encrypted_refresh_token" text,
  "canvas_user_id" text,
  "authorized_at" timestamptz,
  "session_id" uuid NOT NULL,
  "email" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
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
  "actor_email" text NOT NULL,
  "action" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "ix_portal_audit_events_created_at" ON "portal_audit_events" ("created_at");
