ALTER TABLE "app_auth_sessions" ADD COLUMN "auth_method" text DEFAULT 'password' NOT NULL;--> statement-breakpoint
ALTER TABLE "app_auth_sessions" ADD CONSTRAINT "app_auth_sessions_auth_method_check" CHECK ("app_auth_sessions"."auth_method" IN ('password', 'oauth', 'lti'));
