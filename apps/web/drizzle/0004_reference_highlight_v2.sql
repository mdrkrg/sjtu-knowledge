ALTER TABLE `chat_messages` ADD `citation_status` text CHECK (`citation_status` IN ('complete', 'degraded'));--> statement-breakpoint
ALTER TABLE `chat_messages` ADD `citation_diagnostics_json` text;--> statement-breakpoint
CREATE TABLE `chat_retrieval_snapshots` (
  `assistant_message_id` text NOT NULL,
  `rank` integer NOT NULL,
  `result_id` text NOT NULL,
  `knowledge_id` text NOT NULL,
  `score` real NOT NULL,
  `match_type` text NOT NULL,
  `sub_chunk_ids_json` text NOT NULL,
  `content` text NOT NULL,
  `unit_fingerprints_json` text NOT NULL,
  FOREIGN KEY (`assistant_message_id`) REFERENCES `chat_messages`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX `ux_chat_retrieval_snapshots_message_rank` ON `chat_retrieval_snapshots` (`assistant_message_id`, `rank`);
