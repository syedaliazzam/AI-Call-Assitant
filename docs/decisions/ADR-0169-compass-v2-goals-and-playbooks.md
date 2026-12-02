# ADR-0169: Compass v2, the goal format and the playbooks

- **Status:** Accepted (3 Dec 2026, the developer's brief "Compass v2", Parts B and C)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.4 (Compass), §7.4, §8.1 (version 4.88.0)
- **Supersedes / superseded by:** amends ADR-0164 (goals), ADR-0167 (templates). ADR-0170 (planner), ADR-0171 (live automation), ADR-0172 (after the call) and ADR-0173 (fixes) build on it.

## Context

In the first version a goal was a label with an optional description, so the engine had to guess what counts as done and who has to say it. Templates held goals and a text; how Compass behaves was tied to one meeting type.

## Decision

1. **One goal format**, shared by everything (`packages/shared/src/compassGoals.ts`): id; title (at most 50 characters); kind `learn` or `say`; `doneWhen` (20 to 200); `completedBy` them, you or either (learn: them, say: you); `notCount` examples (at most 3); 1 to 3 ready questions (learn only); `source` playbook, document (file and exact words), last-call, suggested or user; priority.
2. **Ten active goals** at most. Further ones are in a collapsed "Nice to have" list (20 in all); the server refuses more than ten active ones.
3. **Seven playbooks**, one per meeting type: Sales, Interview (candidate), Interview (interviewer), Daily tech sync, Project / steering, Finance review, General. Each has a mode (lead, calm, tracker), default length, stages, goals, question style, talking-point triggers, wrap-up cues and the goals that come first near the end. They are in code and need no migration. "Technical" became "Project / steering".
4. **Admin editing:** editing a built-in playbook in Admin → Compass saves a company version of it (`forType`) that replaces it for its meeting type; "Reset to built-in" archives it. Every save is a version, as before.
5. **No migration for playbooks:** the new parts are stored with the goals as JSON in `compass_templates.goals` (a list there is a first-version template). 20 goals at their limits stay under the column's 40,000 characters.
6. **Older data** (setups, templates, results, exports, the Settings choice) is read through `normaliseSetup()`, `normaliseTemplate()` and `cleanGoals()`; nothing is rewritten in place. A first-version goal becomes the user's own goal with a default `doneWhen`.

## Consequences

- A call window opened before the deployment sends first-version goals, which the server refuses: Compass pauses in that call and nothing else changes. Reopening the app fixes it.
- A template saved by this version cannot be read by the first version's code (web rollback: such a template is left out of the lists).

## Alternatives considered

- **A new table for playbooks.** The existing columns hold them.
- **Migrating stored goals.** Reading them in today's format needs no step and cannot fail half-way.

## Validation

Unit tests: `core/compass/goals.test.ts` (format, limits, cap, older data, the seven playbooks), `server/compass/company.test.ts` (versions, one playbook per type, first-version rows), `server/compass/provider.test.ts` (request checks), `features/compass/setup.test.ts`, `core/storage/compass.test.ts` (export and import).
