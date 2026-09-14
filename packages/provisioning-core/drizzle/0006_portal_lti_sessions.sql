-- LTI identity columns on portal_sessions. canvas_user_id keeps
-- storing the numeric Canvas user id (OAuth profile id; LTI launches read it
-- from the custom user_id claim injected via $Canvas.user.id), while
-- sis_user_id and lti_sub are captured for audit and for the planned
-- re-keying of the authorization chain onto sis_user_id (ADR 0003).
ALTER TABLE "portal_sessions" ADD COLUMN "sis_user_id" text;
--> statement-breakpoint
ALTER TABLE "portal_sessions" ADD COLUMN "lti_sub" text;
