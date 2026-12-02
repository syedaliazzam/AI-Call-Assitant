# ADR-0167: Compass setup, templates and the admin tab

- **Status:** Accepted (2 Dec 2026, the developer's brief "Compass")
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (wizard, Settings, Admin), §7.4, §8.1
- **Supersedes / superseded by:** none. Builds on ADR-0164 (Compass architecture and context)

## Context

Compass needs to know what a meeting is for: its kind, its goal, what to learn and what to say. People should be able to set that up in a minute, reuse it, and start from the company's own playbooks. It must stay optional: a session without it is exactly as before.

## Decision

1. **A third, optional wizard step, "Meeting goals"**, shown only to accounts that may use Compass (`GET /api/compass/access`). Off by default. **Skip** saves the session with no `compass` field at all. Turning it on saves `Session.compass` after the session itself (`saveCompassSetup()`). Edit shows the same step; changes apply from the next call.
2. **Fields:** use Compass, meeting type, template, meeting goal, two goal lists ("Info we need from them", "Points we must make"; add, edit, delete, drag or arrow buttons), "Draft goals for me" (`POST /api/compass/draft`), "How should Compass help?", Compass documents, planned length, "Save as my template". Changing the meeting type takes over its built-in template only while the goals are untouched; choosing a template replaces the goals; drafted goals are added after typed ones.
3. **Compass documents are a separate store** (`compassDocuments`). They are read on the device with the existing extractor, and never enter `documents`, `/api/summary` or any answer request. "Draft goals for me" sends the start of them, and never the session's own documents.
4. **Templates:** six built-in ones in `packages/shared/src/compassTemplates.ts` (generic text; the repository is public), company ones (database, versions), and the account's own (synced).
5. **Settings → Compass:** "Turn Compass on automatically for" per meeting type (all off; in the browser the sessions are set up in, removed when another account signs in), and the account's own templates.
6. **Admin → Compass:** status and who may use it (read only, from the KITE_COMPASS_* variables; never the key or the list), company instructions and templates, and use per day and account with an estimated cost.
7. **Tables (migration 0012, additive, run by the developer):** `compass_instructions` and `compass_templates` keep every version (a removed template is a new archived version), and `compass_usage_day` counts runs, tokens and cost. Every read tolerates missing tables; a save then says to run the migration. Steps: `docs/deploy/compass-migration.md`.
8. **Its own counter.** Compass writes `compass_usage_day` only and never `usage_day`, so it never counts towards the 300-a-day answer limit. Daily cap: `COMPASS_LIMITS.runsPerDay`. Without the table, runs are counted in the server instance's memory.

## Consequences

- People without access see no change anywhere.
- Accounts that may use Compass have one more wizard step (Next, then Skip or Create).
- The session and its Compass setup are saved in two steps. If the second fails, the wizard says so and a second try does not create the session again.
- The price of GPT-5.6 Terra is not in the repository, so its runs count as $0 in the estimate; the admin page says so.
- A change to the company's instructions reaches a running call within a minute.

## Alternatives considered

- **Compass documents as a flag on session documents.** Rejected: one missed filter would put them in answers.
- **Counting runs in `app_setting` or `usage_day`.** Rejected: mixes Compass with the answers' limit.
- **Company templates as files in the repository.** Rejected: admins could not edit them, and the repository is public.

## Validation

- Unit: built-in templates (limits, both kinds, unique ids), the draft functions, the pref, the wizard (no step without access, Skip, turning on, turning off from Edit, documents in their own store), and company / usage functions against PGlite with and without the tables.
- Not checked: the migration on Neon (the developer runs it).
