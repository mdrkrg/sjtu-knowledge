CREATE TABLE "app_auth_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token_ciphertext" text NOT NULL,
	"refresh_token_ciphertext" text NOT NULL,
	"token_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"idle_expires_at" timestamp with time zone NOT NULL,
	"absolute_expires_at" timestamp with time zone NOT NULL,
	"refresh_lease_until" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "app_oauth_transactions" (
	"id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"state_hash" text NOT NULL,
	"nonce_ciphertext" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"sequence" integer NOT NULL,
	"turn_id" text,
	"role" text NOT NULL,
	"parts_json" jsonb NOT NULL,
	"references_json" jsonb NOT NULL,
	"citation_status" text,
	"citation_diagnostics_json" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "chat_messages_citation_status_check" CHECK ("chat_messages"."citation_status" IS NULL OR "chat_messages"."citation_status" IN ('complete', 'degraded'))
);
--> statement-breakpoint
CREATE TABLE "chat_retrieval_snapshots" (
	"assistant_message_id" text NOT NULL,
	"rank" integer NOT NULL,
	"result_id" text NOT NULL,
	"knowledge_id" text NOT NULL,
	"score" real NOT NULL,
	"match_type" text NOT NULL,
	"sub_chunk_ids_json" jsonb NOT NULL,
	"content" text NOT NULL,
	"unit_fingerprints_json" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_session_bootstraps" (
	"workspace_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"workflow_id" text NOT NULL,
	"auto_title_pending" boolean DEFAULT false NOT NULL,
	"source_session_id" text,
	"source_message_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_turns" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text NOT NULL,
	"user_message_id" text NOT NULL,
	"assistant_message_id" text,
	"error_code" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"heartbeat_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_cards" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"content" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"source_session_id" text,
	"source_message_id" text
);
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_session_id_chat_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_retrieval_snapshots" ADD CONSTRAINT "chat_retrieval_snapshots_assistant_message_id_chat_messages_id_fk" FOREIGN KEY ("assistant_message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_session_bootstraps" ADD CONSTRAINT "chat_session_bootstraps_session_id_chat_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_turns" ADD CONSTRAINT "chat_turns_session_id_chat_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ux_app_auth_sessions_token_hash" ON "app_auth_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "ix_app_auth_sessions_user_expiry" ON "app_auth_sessions" USING btree ("user_id","idle_expires_at");--> statement-breakpoint
CREATE INDEX "ix_app_auth_sessions_idle_expires_at" ON "app_auth_sessions" USING btree ("idle_expires_at");--> statement-breakpoint
CREATE INDEX "ix_app_auth_sessions_revoked_at" ON "app_auth_sessions" USING btree ("revoked_at") WHERE "app_auth_sessions"."revoked_at" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "ux_app_oauth_transactions_token_hash" ON "app_oauth_transactions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "ix_app_oauth_transactions_expires_at" ON "app_oauth_transactions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_chat_messages_session_sequence" ON "chat_messages" USING btree ("session_id","sequence");--> statement-breakpoint
CREATE INDEX "ix_chat_messages_session_sequence" ON "chat_messages" USING btree ("session_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_chat_retrieval_snapshots_message_rank" ON "chat_retrieval_snapshots" USING btree ("assistant_message_id","rank");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_chat_session_bootstraps_scope" ON "chat_session_bootstraps" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_chat_session_bootstraps_session" ON "chat_session_bootstraps" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "ix_chat_sessions_owner_workspace_updated" ON "chat_sessions" USING btree ("user_id","workspace_id","updated_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_chat_turns_session_idempotency" ON "chat_turns" USING btree ("session_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_chat_turns_user_message" ON "chat_turns" USING btree ("user_message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_chat_turns_assistant_message" ON "chat_turns" USING btree ("assistant_message_id");--> statement-breakpoint
CREATE INDEX "ix_chat_turns_session_updated" ON "chat_turns" USING btree ("session_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ux_workspace_cards_user_position" ON "workspace_cards" USING btree ("workspace_id","user_id","position");
