-- ADR-0182 (Compass coach): the manual Compass coach instruction's versions, kept apart from the old Compass
-- company instructions (compass_instructions), so neither replaces the other. Additive only (ADR-0050): one new
-- table; nothing existing changes, no row is copied.
CREATE TABLE "compass_coach_instruction" (
	"id" text PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compass_coach_instruction_text_check" CHECK (char_length("compass_coach_instruction"."text") <= 5000),
	CONSTRAINT "compass_coach_instruction_note_check" CHECK ("compass_coach_instruction"."note" is null or char_length("compass_coach_instruction"."note") <= 200)
);
--> statement-breakpoint
ALTER TABLE "compass_coach_instruction" ADD CONSTRAINT "compass_coach_instruction_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;