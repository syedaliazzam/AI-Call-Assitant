-- ADR-0167 (Compass): the company's Compass instructions and templates (immutable versions) and the per-account
-- usage counters. Additive only (ADR-0050): three new tables; nothing existing changes.
CREATE TABLE "compass_instructions" (
	"id" text PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compass_instructions_text_check" CHECK (char_length("compass_instructions"."text") <= 2000),
	CONSTRAINT "compass_instructions_note_check" CHECK ("compass_instructions"."note" is null or char_length("compass_instructions"."note") <= 200)
);
--> statement-breakpoint
CREATE TABLE "compass_templates" (
	"template_id" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"meeting_type" text NOT NULL,
	"goal" text NOT NULL,
	"goals" text NOT NULL,
	"playbook" text NOT NULL,
	"planned_minutes" integer,
	"archived" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compass_templates_template_id_version_pk" PRIMARY KEY("template_id","version"),
	CONSTRAINT "compass_templates_name_check" CHECK (char_length("compass_templates"."name") <= 80),
	CONSTRAINT "compass_templates_goal_check" CHECK (char_length("compass_templates"."goal") <= 500),
	CONSTRAINT "compass_templates_goals_check" CHECK (char_length("compass_templates"."goals") <= 40000),
	CONSTRAINT "compass_templates_playbook_check" CHECK (char_length("compass_templates"."playbook") <= 3200)
);
--> statement-breakpoint
CREATE TABLE "compass_usage_day" (
	"user_id" text NOT NULL,
	"day" text NOT NULL,
	"live_runs" integer DEFAULT 0 NOT NULL,
	"other_runs" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"cached_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micros" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "compass_usage_day_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
ALTER TABLE "compass_instructions" ADD CONSTRAINT "compass_instructions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compass_templates" ADD CONSTRAINT "compass_templates_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compass_usage_day" ADD CONSTRAINT "compass_usage_day_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;