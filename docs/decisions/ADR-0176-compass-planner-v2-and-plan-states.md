# ADR-0176: Compass planner v2, plan states, one-screen editor, "Fix it for me", and live suggestions chosen by code

- **Status:** Accepted (3 Dec 2026, the developer's brief "Build and release: Compass planner and suggestion fixes")
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.4
- **Supersedes / superseded by:** amends ADR-0169 (goal kinds, the playbooks), ADR-0170 (the planner, the plan card and its editor), ADR-0171 (how the next question is chosen and checked) and ADR-0175 (a confirmed plan is now a locked one).

## Context

The investigation `docs/investigations/2026-12-03-compass-plan-and-suggestions.md` found why the Northwind practice plan went wrong:

- The planner prompt showed playbook ids as `[need]`; the model copied the brackets, the code took every playbook goal for a new "Suggested" one, and added the eight playbook goals again (the 16-goal plan; 7 of 10 active goals "Suggested"; decision maker, timeline, pricing, value and next step pushed to "Nice to have").
- When ids matched, the code threw the planner's specific words away (50 of 50 goals), and a second goal under a used id was silently dropped.
- Nothing checked which side completes a goal ("Say: … done when they acknowledge…").
- Any edit could be replaced by a new draft (another meeting type, "Make the plan again", a save while drafting).
- The editor was a list of identical-looking rows.
- Live, a reworded question on screen was dropped as a "repeat" of itself, and importance came only from a wrong plan order.

The developer approved the proposed goal model (must-haves, nice-to-haves, say-points and the third kind "Agree"), kept Suggested goals at two per plan at most, and asked for "Fix it for me".

## Decision

1. **Goal kinds and sides** (`packages/shared/src/compass*.ts`). A third kind `agree` (something both sides settle: a dated next step, an approval, a decision). The side always follows the kind: learn → them, say → you, agree → either. A stored "learn" goal either side could complete is read as "agree". `doneWhenFitsKind()` refuses a "done when" for the wrong side ("They acknowledge…" or "Dana links…" on a say goal; "You…" on a learn goal; "You state…" on an agree goal). The editor's `goalProblem()` says so.
2. **The approved goal model** in the seven built-in playbooks (versions +1): must-haves active, nice-to-haves start in "Nice to have" (for example sales: need, budget, decision, timeline, value, pricing, next step; current tools and success measure are nice to have).
3. **Planner v2** (`core/compass/plan.ts`, `server/compass/prompt.ts`):
   - Ids are written `id=need` and read with or without brackets, quotes or `id=` (also in live replies).
   - Every playbook goal is in a plan exactly once, with the planner's specific title, "done when" and questions when they pass the checks, and the playbook's id, kind, side and place. A goal whose id was already used gets a new id instead of being dropped.
   - New goals carry `sameAs`. A goal that means the same as a playbook goal (named, or the same key words, same kind) goes into it, and a new goal that repeats another is left out. A goal from the user's own line ("aim") merges only into a playbook goal that still takes its words or already says it (half its word stems), so the user's aim is never lost in general words.
   - A new goal's kind follows its title ("Agree…" → agree, "State…" → say) and its words (an "agree" that only they tell is "learn").
   - Numbers, names, currencies and units must be in the documents or what the user typed (no invented "£").
   - Must-haves always stay active. At most two Suggested goals. Past ten active goals the cap moves Suggested goals first, then document goals, then aim goals to "Nice to have". Earlier calls' open items come as "Nice to have".
4. **Plan states** (`CompassPlan.state`): `draft` → `edited` (any change of the user's) → `locked` ("Looks good"; any later change makes it edited again). Another meeting type or playbook, and "Make the plan again", ask "Replace my plan?" before replacing an edited or locked plan. A draft that arrives late never replaces one. Connect and the call window never put a draft over a saved plan. `confirmed` stays, true exactly when locked.
5. **One-screen editor** (`features/compass/setup/{PlanCard,GoalsEditor,InlineText}.tsx`). The card is the editor:
   - Each row shows the kind chip (Learn, Say, Agree; one click changes it), the title and "done when" as text edited in place (Enter keeps, Esc drops), the source chip, one-click Must-have / Nice to have, delete, drag or arrows to reorder, and questions on demand.
   - The card shows Draft, Edited or Locked.
   - The playbook editor and the call window use the same rows.
6. **"Fix it for me"** (`core/compass/planEdit.ts`, `features/compass/setup/FixIt.tsx`). A line under the plan takes a change in the user's words.
   - `POST /api/compass/plan` has an `edit` mode with the same schema and rules (`planEditPrompt()`).
   - The device checks every changed or new line like a new plan: a playbook goal keeps its kind, a new goal that repeats a kept one is left out, and at most two Suggested.
   - The device lists the changes (added, removed, changed with what it was, moved). Nothing applies before **Apply**.
   - One planner run per use, counted like any other Compass run.
7. **Live suggestions chosen by code** (`core/compass/ask.ts` `pickTargets()`, `loop.ts`, the live contract):
   - Code chooses the goal to ask about: the highest open must-have by place in the plan, partly answered or missing, on the current topic, and closing goals first near the end or when the open must-haves need more time than is left (`shortOfTime()`: 2 minutes each). A goal just asked (3 min), skipped (5 min) or left behind rests. "Nice to have" only once every must-have is covered.
   - Each run sends the target and the next two goals. The model only rewords the target's ready question (or follows a goal the other side just raised).
   - Repeats are judged per goal within 3 minutes (was: any goal, 10 minutes). The goal on screen is never a repeat, and its question is reworded in place without a new log line.
   - A question about the goal on screen in any words within 60 s, or the other side starting to answer it (missing → partial), counts as asked. The card is never empty.
8. **"Still missing"** (`core/compass/panel.ts`, `CompassCard.tsx`). A line under the progress names the open must-haves, most important first (at most three, with what is still unclear, plus the Nice to have count). When time is short it turns amber: "5 min left · 3 must-haves open: …", closing goals first.

Unchanged: the answer path (Compass's snapshot for answers lists the agree goals as it listed them before), OpenAI only, Compass's own counter and kill switch, desktop only, admins only, text never logged (the plan and edit logs hold counts only).

## Consequences

- **Planner samples.** On the investigation's 10 invented sessions (19 paid runs completed of 20 started, $0.031; the last one failed on the network and was re-scored from the first round's saved reply with the final code):
  - 0 Suggested of 70 active goals (before: 12 of 82);
  - 0 goals on the wrong side (before: 3);
  - every must-have active (before: 7 not active);
  - 4 duplicate pairs (before: 14), all between related goals the model wrote, for example two goals about Go experience;
  - 1 debatable kind (a steering goal "Confirm forecast overrun basis" written as learn).
- Planner time stays 5 to 15 s per plan, about $0.0015 each. "Fix it for me" costs about the same per use.
- Live runs send a short target (about 40 tokens) outside the cached layers; the reply shape is unchanged.
- Rewording no longer shows up as `ask-repeat` drops; drops now mean the same question for the same goal within 3 minutes.
- A plan saved before ADR-0176 reads as locked (confirmed), edited (changes counted) or draft. Stored "learn, either side" goals read as "agree".
- Not measured live yet: the share of suggestions on the top open must-have, and how often "Fix it for me" is used. The developer's Northwind practice is the next check.

## Alternatives considered

- **Dedupe by meaning in code alone.** The investigation's word-overlap matcher merged unrelated goals. The model names `sameAs`, and code checks only within the same kind.
- **Keep the playbook's words and add specific goals beside them.** That was the duplicate generator.
- **A swap button at the 10-goal cap.** ADR-0175's rule (nothing moves by itself; the user chooses) stays; one-click "Nice to have" makes choosing quick.
- **Let the model choose the goal live.** Importance and time are code's to judge; the model is better at wording to the moment.
- **A separate route for "Fix it for me".** The planner route already has the schema, the limits and the counter.

## Validation

Unit tests:
- `core/compass/plan.test.ts`: the `[need]` and quoted ids, the 16-goal plan, a reused id, specific words kept, merges, the aim kept, side and kind rules, the invented currency, must-haves always active, at most two Suggested, the cap order.
- `core/compass/goals.test.ts`: kinds and sides, the approved model, plan states, id cleaning.
- `core/compass/planEdit.test.ts` and `features/compass/FixIt.test.tsx`: Fix it for me's checks, its preview and apply.
- `features/compass/setup.test.ts` and `features/session-setup/SessionWizard.compass.test.tsx`: plan states, "Replace my plan?".
- `features/compass/PlanCard.overCap.test.tsx`: every editor action.
- `core/compass/{ask,loop,state,validate}.test.ts`: the target, asked by goal, repeats per goal, rewording in place.
- `core/compass/panel-missing.test.ts`: Still missing.
- `server/compass/provider.test.ts`: prompts and schemas.

Pictures: headless captures of the plan card (draft and locked, light and dark), Fix it for me's preview and the live card (normal and short of time). Live: the developer's Northwind practice.

## Addendum, 3 Dec 2026: plan card layout (UI only)

At the developer's request the card was laid out again; every rule above stands (10 must-haves, any edit makes it Edited, Looks good locks, "Replace my plan?", the same save path). The header is the goal line (click to edit), the meeting type and length, and the state. The goals sit under **What we need to learn**, **What we need to say** and **What we need to agree** (one section per kind), then **Nice to have**, folded. A row is one line, the title, edited in place; its "done when", questions, source and **Move to** (the keyboard's way to do a drag) show only while the row has the focus. Hover shows a drag handle and ×; dropping a row in another section changes its kind (through `editGoal()`, so the side and a plain "done when" follow, as with the old chip) or moves it to Nice to have (`placeGoal()` in `features/compass/setup/draft.ts`). **+ Add** ends each kind's section. The kind chips, source badges, Must-have / Nice to have buttons, arrows and "Questions (n)" left the default view. **More**, folded, holds the talking points and the words to listen for. The template editor and the in-call editor keep `GoalsEditor.tsx`. Files: `PlanCard.tsx`, new `PlanGoals.tsx`; tests in `PlanCard.overCap.test.tsx` and `SessionWizard.compass.test.tsx` (a real drag through the handle).
