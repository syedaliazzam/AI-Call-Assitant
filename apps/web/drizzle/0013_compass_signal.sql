-- ADR-0173 (Compass v2): the learning signals, as counts per playbook and goal (no text, account or call).
-- Additive only (ADR-0050): one new table; nothing existing changes.
CREATE TABLE "compass_signal" (
	"playbook" text NOT NULL,
	"goal" text NOT NULL,
	"kind" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compass_signal_playbook_goal_kind_pk" PRIMARY KEY("playbook","goal","kind")
);
