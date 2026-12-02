# ADR-0170: Compass v2, the planner and the plan card

- **Status:** Accepted (3 Dec 2026, the developer's brief "Compass v2", Part D)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5 (wizard), §6.4 (Compass), §7.2
- **Supersedes / superseded by:** replaces ADR-0167's form (two goal lists, "Draft goals for me", "How should Compass help?") and `POST /api/compass/draft`. Builds on ADR-0169.

## Context

Setting Compass up took a long form, and drafted goals could hold anything the model thought of. The session already holds what a plan needs: type, company, topic, instructions and documents.

## Decision

1. **The planner** (`POST /api/compass/plan`, the live model) reads, by itself: meeting type and playbook, company, role or topic, description, AI instructions, the session's documents (CV first; 60,000 characters each, 160,000 in all) and any extra Compass ones, what earlier calls left (ADR-0172), the user's habits, and one optional line, "What do you want from this call?". No calendar.
2. **The device checks every line** (`core/compass/plan.ts`) before it is used:
   - playbook goals keep the playbook's own words; only their questions may be reworded;
   - a document goal or talking point needs a quote that is in the document word for word (only quote marks and spacing are forgiven); its numbers must be in that quote (or typed by the user), its names in the documents or the typed text. What fails is dropped and counted;
   - anything else is labelled "Suggested" and may hold no number or name nobody gave;
   - open items come only from checked results; key terms must be in the documents as written;
   - ten active goals. Without the planner, the plan is the playbook and the open items.
3. **The plan card** replaces the form: the goal sentence, length and stages, goals, talking points and key terms, each line with a chip (Playbook, the document's name, Last call, Suggested, You); a document chip shows its words. **Edit** (add, remove, change, reorder, goal line, length) and **Looks good**. Extra documents are optional ("Add more").
4. **At Connect** a confirmed plan is used, with open items of earlier calls added. Without one the call starts on the playbook at once and the drafted plan takes its place a few seconds later ("Plan ready, edit any time"). Editing in a call happens in the call window (the overlay has no box to type in) and keeps the goals' progress.
5. **Key terms** go to Deepgram after the session's own, inside the existing 100 terms and 1,200 characters. The answers' key terms are unchanged.
6. **Habits** (`kite.compassHabits`, this device, removed with the account): goals removed, added and skipped per meeting type. A playbook goal removed in two calls starts in "Nice to have".
7. **"Save as my template"** is offered on the results after a call whose confirmed plan had at most two edits, or when the same edit was made again.

## Consequences

- **Privacy:** for a session with Compass on, the session's own documents and details now go to OpenAI when a plan is made. The wizard's note and the privacy page say so. The answers still get nothing of Compass.
- One planner request per plan (about 1 cent for 160,000 characters of documents, at list price).
- A true item can be dropped because the model did not copy its words exactly.

## Alternatives considered

- **Checking on the server.** The documents are the device's; the same check there would mean trusting a second copy.
- **Waiting for the plan at Connect.** The call must never wait for Compass.

## Validation

Unit tests: `core/compass/plan.test.ts` (quotes, numbers, names, labels, cap, carry-over, habits, what a call starts with), `features/compass/setup.test.ts` (chips, edits, what is saved), `SessionWizard.compass.test.tsx` (the step, Edit, Looks good), `core/stt/sessionHotwords.test.ts`, `api/compass.route.test.ts`. Not checked: a real plan (no paid calls; the developer's live test).
