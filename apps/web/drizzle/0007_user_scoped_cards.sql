CREATE TABLE workspace_cards_user_scoped (
  id text PRIMARY KEY NOT NULL,
  workspace_id integer NOT NULL,
  user_id text NOT NULL,
  content text NOT NULL,
  position integer NOT NULL,
  source_session_id text,
  source_message_id text,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
--> statement-breakpoint
INSERT INTO workspace_cards_user_scoped (
  id,
  workspace_id,
  user_id,
  content,
  position,
  source_session_id,
  source_message_id,
  created_at,
  updated_at
)
SELECT
  card.id,
  card.workspace_id,
  session.user_id,
  card.content,
  row_number() OVER (
    PARTITION BY card.workspace_id, session.user_id
    ORDER BY card.position, card.id
  ) - 1,
  card.source_session_id,
  card.source_message_id,
  card.created_at,
  card.updated_at
FROM workspace_cards AS card
JOIN chat_sessions AS session
  ON session.id = card.source_session_id
  AND session.workspace_id = card.workspace_id;
--> statement-breakpoint
DROP TABLE workspace_cards;
--> statement-breakpoint
ALTER TABLE workspace_cards_user_scoped RENAME TO workspace_cards;
--> statement-breakpoint
CREATE UNIQUE INDEX ux_workspace_cards_user_position
  ON workspace_cards(workspace_id, user_id, position);
