# Compass: plan quality, plan editing and live suggestions (investigation, 3 Dec 2026)

Investigation only: no code on `main` changed, nothing released. Paid calls: 20 planner runs on the Compass OpenAI key, **$0.029 in total** (cap $2). Invented content only.

## In short

- **One bug explains most of what you saw in "Northwind Robotics".** The planner sometimes writes playbook ids as `"[need]"` instead of `"need"`, because the prompt shows them that way. The code then treats every playbook goal as a new "Suggested" goal and adds all 8 playbook goals again. That gives 8 + 8 = **16 goals** (the 16-goal plan at Connect), **7 of 10 active goals "Suggested"**, duplicates such as "Confirm pilot budget" next to "Budget", and Decision maker, Timeline, Pricing, Value and Next step pushed to "Nice to have". It happened in 2 of 10 sample runs, and a sample built from your Northwind session reproduced it exactly.
- **When the ids are right, the code throws away the planner's specific wording.** In 50 of 50 cases a playbook goal went back to its generic words ("Our position" instead of "Propose moving $30,000 of Q4 events budget to paid search"). The live model therefore works from vague goals, and the planner tends to add "specific" copies as new goals, which are more duplicates.
- **Nothing checks which side completes a goal.** A "say" goal can end up as "Done when: they acknowledge…" (1 to 3 per 10 plans).
- **A proposed planner prompt plus proposed merge code** (tested on the same 10 sessions) gave: **0 Suggested goals** (today 15%, up to 70%), **0 must-haves pushed out** (today 7), **0 wrong-side goals** (today 3), duplicates down from 14 to 5, and specific wording kept.
- **"ask-repeat" drops come mostly from the card's own question.** When the model rewords the question already on screen, the code sees a "repeat" of it and drops it. Suggestions also miss the biggest gap because importance comes only from the plan's order, which was wrong.
- **Editing:** every row looks the same, its kind and side are hidden, and the 10-goal limit makes you move goals one by one. A one-screen editor with inline text, one-click Must/Nice/delete and a "Fix it for me" line is proposed below.

---

## 1. Causes of problems 1 to 7

### 1. Duplicates ("Confirm picking-error pain" next to "Need and pain")
- The planner prompt lists playbook goals as `- [need] Need and pain. Done when: …` ([prompt.ts:130](../../apps/web/src/server/compass/prompt.ts#L130)) and asks for "its id in fromId" ([prompt.ts:436](../../apps/web/src/server/compass/prompt.ts#L436)). In 2 of 10 runs (13 goals) the model copied the brackets: `"fromId": "[need]"`.
- The code matches ids exactly ([plan.ts:340](../../apps/web/src/core/compass/plan.ts#L340)), so `"[need]"` matches nothing. Anything that is not a document becomes **source "suggested"** with a new id `own-<title>` ([plan.ts:358-377](../../apps/web/src/core/compass/plan.ts#L358-L377)), even though the model said `source: "playbook"`.
- Then "the playbook's goals the planner left out are still there": all 8 are added again ([plan.ts:381](../../apps/web/src/core/compass/plan.ts#L381)). Nothing compares goals by meaning; the only de-duplication is by id ([plan.ts:319](../../apps/web/src/core/compass/plan.ts#L319)), and `own-…` ids never equal playbook ids.
- Second source of duplicates (all runs): new document goals that repeat a playbook goal ("Handle the sandbox-key blocker" next to "Blockers", "Confirm pilot milestone" next to "Dates"). The prompt never says "do not add a goal that a playbook goal already covers".

### 2. Wrong side ("Say" goal done when "they acknowledge…")
- The planner may choose `completedBy` freely ([prompt.ts:437](../../apps/web/src/server/compass/prompt.ts#L437)), and "doneWhen: exactly what must be heard" never says *who* must say it.
- The code accepts any side: `cleanGoal()` keeps the model's `completedBy` ([compassGoals.ts:147-150](../../packages/shared/src/compassGoals.ts#L147-L150)). No rule says a "say" goal is completed by the user or that its done-when must describe the user's words.
- Samples: "Confirm date options: *They acknowledge* the preferred and fallback move weekends" (say), "Connect RoboPick to their need: *Dana links* RoboPick's voice prompts…" (say), "Check board priorities" (say, completed by "either").
- Live, the check counts only lines from the side in "by" ([validate.ts:98-120](../../apps/web/src/core/compass/validate.ts#L98-L120)). For a "say" goal whose done-when waits for *them*, the user's own line does not match the rule and their line is not allowed, so it can never tick cleanly.

### 3. Misclassified ("no change to their warehouse system" inside a "Find out" goal)
- The prompt has no rule that something the user must *tell* them (a price, "nothing changes for you", "support is included") is its own say goal. Say goals are only mentioned for CVs ([prompt.ts:445](../../apps/web/src/server/compass/prompt.ts#L445)).
- The model folds such facts into the nearest goal: in the sample, "WMS-One connection… without changing their warehouse system" went into the value goal, written as what *Dana* does. In your session it went into a "Find out" goal.
- The code never checks kind against wording.

### 4. Too much model judgment (7 of 10 Suggested; wanted playbook goals in "Nice to have")
- In the Northwind case the 7 "Suggested" goals are **the playbook goals themselves, reworded, with bracketed ids** (cause 1). They are not the model's own ideas.
- Order: the planner's goals come first and the left-out playbook goals after them ([plan.ts:379-381](../../apps/web/src/core/compass/plan.ts#L379-L381)). Then `capGoals()` keeps the first 10 active and moves the rest to "Nice to have" ([compassGoals.ts:210-222](../../packages/shared/src/compassGoals.ts#L210-L222), called at [plan.ts:415](../../apps/web/src/core/compass/plan.ts#L415)). Nothing protects must-have goals, and nothing limits Suggested goals.
- The live contract then says of "Nice to have": "track them, **do not ask about them**" ([prompt.ts:150](../../apps/web/src/server/compass/prompt.ts#L150)). So decision maker, timeline, next step and pricing were never suggested.
- The same cap also pushed "Salary expectation" out of an interviewer plan (12 goals, no must-have protection).

### 5. Re-drafting (plan changed between visits; 16-goal plan at Connect)
- **At Connect:** fixed today by ADR-0175. The session is re-read after a pull, and any saved plan is used as it is ([planSession.ts:229-249](../../apps/web/src/core/compass/planSession.ts#L229-L249)). The 16 goals were cause 1 (8 reworded + 8 playbook).
- **Still open, in the wizard** ([PlanStep.tsx](../../apps/web/src/features/compass/setup/PlanStep.tsx)):
  - Changing the meeting type or "Start from" wipes the plan (`plan: undefined` in [draft.ts:106](../../apps/web/src/features/compass/setup/draft.ts#L106), via `withTemplate()` [draft.ts:224-234](../../apps/web/src/features/compass/setup/draft.ts#L224-L234)), and a new one is drafted at once ([PlanStep.tsx:157-165](../../apps/web/src/features/compass/setup/PlanStep.tsx#L157-L165)). Your edits and "Looks good" are lost.
  - "Make the plan again" replaces the plan with no question asked ([PlanStep.tsx:332-340](../../apps/web/src/features/compass/setup/PlanStep.tsx#L332-L340)). Only goals you typed yourself survive ([draft.ts:263-285](../../apps/web/src/features/compass/setup/draft.ts#L263-L285)); deleted goals come back.
  - Saving the session while "Making your plan…" is shown saves **no** plan (`goals: plan ? goals : []`, [draft.ts:495-497](../../apps/web/src/features/compass/setup/draft.ts#L495-L497)). The late reply is dropped, and Connect drafts a new plan.
  - "Looks good" is only a flag: nothing treats a confirmed plan as locked.

### 6. Editing is too hard
- Each row ([GoalsEditor.tsx:134-209](../../apps/web/src/features/compass/setup/GoalsEditor.tsx#L134-L209)) is two unlabelled text boxes (title, done-when) followed by two buttons that read the same on every row: "Questions and details" and "Nice to have". Learn/say and who completes it are hidden behind "Questions and details". Delete is an unlabelled bin icon next to the up and down arrows. I did not render the call window, so I can't confirm why the boxes looked empty to you. On a narrow, dark call window the unlabelled boxes can easily read as blank, and the repeated buttons become the only visible text.
- Cause 1 made the plan 14 to 16 goals long. ADR-0175's rule then hides "Looks good" until you move goals to "Nice to have" one by one ([PlanCard.tsx:208](../../apps/web/src/features/compass/setup/PlanCard.tsx#L208), [GoalsEditor.tsx:253](../../apps/web/src/features/compass/setup/GoalsEditor.tsx#L253)).
- There is no way to say what you want ("remove duplicates") in one step.

### 7. Live suggestions: "ask-repeat" drops, time-outs, missing the biggest gap
- **Time-outs:** fixed today by ADR-0175 (8 s limit, 300 output tokens, a failed run no longer grows the next one). Not yet measured live.
- **"ask-repeat", main cause:** a question is logged as "shown" when it appears ([state.ts:287-307](../../apps/web/src/core/compass/state.ts#L287-L307)). The contract asks the model to "keep the question on screen… return the same text" ([prompt.ts:78](../../apps/web/src/server/compass/prompt.ts#L78)). Only *identical* text is let through ([validate.ts:459](../../apps/web/src/core/compass/validate.ts#L459)); any rewording of the on-screen question matches its own "shown" entry and is dropped as a repeat ([validate.ts:460-469](../../apps/web/src/core/compass/validate.ts#L460-L469)).
- **Other causes:**
  - Every question ever shown, including ones moved off-screen after 2 off-topic turns ([state.ts:364-367](../../apps/web/src/core/compass/state.ts#L364-L367)), blocks anything similar for **10 minutes** ([validate.ts:43](../../apps/web/src/core/compass/validate.ts#L43)). That holds even when its goal is still the most important open one.
  - The model sees only the newest 12 shown questions ([brief.ts:110](../../apps/web/src/core/compass/brief.ts#L110)), but the device checks all of them.
  - The similarity test is loose and ignores the goal ([similar.ts:137-145](../../apps/web/src/core/compass/similar.ts#L137-L145)). Synonyms such as start→timeline and system→tool, and dividing by the *shorter* question, make short questions about different goals collide.
  - Each alternative is checked too, so one run can log up to 3 "ask-repeat" drops.
- **Missing the most important gap:**
  - Importance is only the plan's order ("prefer the goals earlier in the list", [prompt.ts:76](../../apps/web/src/server/compass/prompt.ts#L76)), and the order was wrong (cause 4).
  - "Nice to have" goals are never asked, and that is where the playbook goals were.
  - The code's fallback (`nextQuestion()`, [ask.ts:156-223](../../apps/web/src/core/compass/ask.ts#L156-L223)) rotates through goals: a goal that was shown once goes behind *every* goal not yet tried, however unimportant. "Say" goals always go last.
  - There is no notion of must-have, and time pressure counts only in the closing stage.
  - The fallback questions are generic ("What can you tell me about budget?").

---

## 2. Planner samples

**Method.** 10 invented sessions (2 sales, 2 interview-as-candidate, 1 interviewer, 1 daily sync, 1 project/steering, 1 finance, 2 general), with short invented documents. One sales session copies the Northwind setup (pain $40k a month, WMS-One, $18,000 8-week pilot, support included, no change to their system). Each was run with **today's production prompt and code**, and again with a **proposed prompt plus proposed merge code** (sections 4 and 7). Model `gpt-5.6-luna`, reasoning off, run from the dev machine straight to OpenAI. I judged duplicates, side and classification by reading every plan; the numbers below are those judgments.

| Meeting type (runs) | Version | Duplicates (active) | Wrong side | Misclassified | Suggested share | Must-haves not active | Specific wording kept |
|---|---|---|---|---|---|---|---|
| Sales (2) | today | 2 (+6 copies in Nice) | 1 | 1 | 7/18 (Northwind 7/10) | 5 | no |
| | proposed | 0 | 0 | 0 | 0/17 | 0 | yes |
| Interview, candidate (2) | today | 2 | 0 | 0 | 0/18 | 0 | no |
| | proposed | 1 | 0 | 0 | 0/20 | 0 | yes |
| Interview, interviewer (1) | today | 0 | 0 | 0 | 0/10 | 1 (salary) | no |
| | proposed | 2 (Go, PostgreSQL twice) | 0 | 0 | 0/10 | 0 | yes |
| Daily tech sync (1) | today | 3 | 1 | 1 | 0/7 | 0 | no |
| | proposed | 0 | 0 | 0 | 0/5 | 0 | yes |
| Project / steering (1) | today | 1 | 0 | 0 | 0/7 | 0 | no |
| | proposed | 0 | 0 * | 0 | 0/6 | 0 | partly * |
| Finance review (1) | today | 0 | 0 | 0 | 0/6 | 0 | no ("Our position") |
| | proposed | 1 | 0 | 0 | 0/7 | 0 | yes |
| General (2) | today | 6 (5 exact pairs) | 1 | 0 | 5/16 | 1 (IT equipment from your line, silently dropped) | no |
| | proposed | 1 | 0 | 2 ("agree" written as "say") | 0/12 | 0 | yes |
| **All (10)** | **today** | **14** | **3** | **2** | **12/82 (15%)** | **7** | **0 of 50** |
| | **proposed** | **5** | **0** | **2** | **0/77** | **0** | **most** |

\* In the steering plan the model changed two playbook goals from "find out" to "say" ("Approve £25,000 overrun", "Agree 22 February go-live") and **added a currency the document never gave** (£). The proposed code kept the playbook's kind and generic words, so your stated aim (approve the overrun, move go-live) was only covered generically. Fixes: keep such goals as their own goals instead of dropping the words, and add currency symbols to the specifics check.

**Vague done-when:** today, every plan used generic done-when for playbook goals, because the specific ones were thrown away. With the proposed version, done-when rules name the actual figure, person or date ("You state that the 8-week, one-warehouse RoboPick pilot costs $18,000 fixed price"; "They identify who approves the $30,000 move and whether it is granted, refused, or due by a date").

**Money and time:** 20 runs, **$0.029** ($0.0144 today's prompt, $0.0146 proposed). Per plan: 1.2k to 1.9k input tokens, 0.5k to 1.4k output tokens, $0.0006 to $0.0021. Time 5 to 15 s (median about 10 s with either prompt). Compass spend recorded in Kite's own usage table this month before this work: $0.08. These 20 runs went straight to OpenAI and are not in that table.

**What the proposed code alone does** (same 20 replies, no new requests): with today's prompt it already removes the Northwind failure (8 goals, 0 Suggested, nothing pushed out). Matching duplicates by word overlap in code is unreliable, though: it merged two unrelated candidate goals into "Why this role". Duplicates should be declared by the model (a `sameAs` field) and only checked by code.

---

## 3. Recommended goal model per meeting type

Rules for every type: at most **10 active goals**. **Must-haves** come first and are never moved out by code. Each goal has a short title, **one** done-when test that a listener could check (a name, number, date, amount, or yes/no), the side that completes it, and 1 to 2 prepared questions (none for "say"). Three kinds:

- **Find out** (they say it; completedBy them)
- **Say** (you say it; completedBy you; done when *you* have said it, never "when they acknowledge")
- **Agree** (both; completedBy either; done when it is agreed)

Must-haves are made specific from the documents and your one line, never duplicated. This follows proven structures: sales qualification checklists (need, budget, authority, timing, next step), structured interview kits (one scorecard item per required skill, with prepared questions) and steering agendas (status, risks, decisions, owners).

### Sales (lead)
| | Goal | Kind | Done when | Questions |
|---|---|---|---|---|
| Must | Need and its cost | Find out | They name the problem and how often it happens or what it costs | "What's the biggest problem you want to fix here?" · "How often does it happen, and what does it cost you?" |
| Must | Budget | Find out | They give an amount, a range or a clear limit (not "it depends") | "What range have you set aside for this?" · "What would fixing this be worth this year?" |
| Must | Who decides | Find out | They name who signs off, and at least one step before a yes | "Who else needs to see this before you can go ahead?" |
| Must | Timeline | Find out | They give a date, month or event that sets when they need it | "When do you need this running, and what's driving that date?" |
| Must | Value for their need | Say | You link the offer to the problem they described | — |
| Must | Price | Say | You state the price or range from your documents | — |
| Must | Next step | Agree | A next action with a date or a booked meeting is agreed | "Could we put the next step in the calendar now?" |
| Nice | Current tools / competitors | Find out | They name what they use or who else they're looking at | "What are you using for this today?" |
| Nice | Success measure | Find out | They name how they'd judge success (metric or target) | "How would you know it worked?" |
| Say-points | from documents only: "nothing changes in your system", "support included", objection answers | Say | You say it | — |

### Interview, as candidate (calm)
| | Goal | Kind | Done when | Questions |
|---|---|---|---|---|
| Must | Most relevant project | Say | You name a project close to the role and *your own* part | — |
| Must | A measurable result | Say | You state a number or before/after you were responsible for | — |
| Must | Proof per top requirement (1 to 3, CV against job description) | Say | You give a real example for that requirement | — |
| Must | Why this role | Say | You give a reason tied to this role or company | — |
| Must | Next steps | Find out | They name the next step or when you'll hear | "What are the next steps, and when can I expect to hear?" |
| Nice | The team | Find out | They say how big it is or who you'd work with | "How is the team set up?" |
| Nice | Biggest challenge | Find out | They describe the hardest current problem | "What's the biggest challenge for the team right now?" |
| Nice | Early success | Find out | They say what the hire should achieve in 3 months | "What would a great first three months look like?" |

### Interview, as interviewer (lead)
| | Goal | Kind | Done when | Questions |
|---|---|---|---|---|
| Must | Evidence per must-have skill (one goal each, from the job description, at most 4) | Find out | A real situation, their own actions, an outcome | "Tell me about a time you used [skill]. What was your part?" · "How did you know it worked?" |
| Must | Problem solving | Find out | A hard problem, the options they saw, why they chose one | "What was the hardest problem there, and what options did you weigh?" |
| Must | Motivation | Find out | A reason specific to this role or company | "What interests you about this role in particular?" |
| Must | Availability | Find out | A start date or notice period | "When could you start?" |
| Must | Salary | Find out | A figure, a range, or "the posted band fits" | "What salary range are you looking for?" |
| Must | What happens next | Say | You say the next step and when they'll hear | — |
| Nice | Working with others | Find out | A real situation with another person and their part | "Tell me about a disagreement at work and how it ended." |
| Nice | Doubts cleared | Find out | They explain a gap or short stay, or there was none | "Could you tell me more about that move?" |
| Nice | The role and team | Say | You describe the job and the team | — |

### Daily tech sync (tracker)
| | Goal | Kind | Done when | Questions |
|---|---|---|---|---|
| Must | Everyone's update | Agree | Each named person says what they did or do next | "[Name], what are you on today?" |
| Must | Blockers | Agree | Each blocker is named with who unblocks it, or "none" | "Is anything blocking you? Who can unblock it?" |
| Must | Actions with owner and date | Agree | Each agreed action has a person and a date | "Who takes that, and by when?" |
| Must | Decisions | Agree | A decision is stated, or "none needed" | "What did we decide on that?" |
| Nice | Upcoming deadline (from documents, e.g. a release) | Agree | Someone says whether it is still on track | "Is anything at risk for [deadline]?" |

### Project / steering (tracker)
| | Goal | Kind | Done when | Questions |
|---|---|---|---|---|
| Must | Status per workstream | Agree | Each workstream is on track, late or done, with one fact | "Where does each workstream stand against plan?" |
| Must | Top risks | Agree | Each risk is named with its effect and an owner, or "none" | "What could still go wrong, and what would it cost?" |
| Must | Decisions needed | Agree | Each decision is made or given to someone | "What do we need to decide today?" |
| Must | Approvals | Agree | Someone approves, refuses or says who approves, by when | "Who approves this, and by when?" |
| Must | Next milestone date | Agree | A date for the next milestone is said | "Which date are we holding ourselves to?" |
| Must | Actions with owner and date | Agree | Each action has a person and a date | "Who takes that, and by when?" |
| Say-points | your aim, made specific (for example "request approval of the 25,000 overrun with its reason", "propose 22 February") | Say | You say it | — |

### Finance review (lead)
| | Goal | Kind | Done when | Questions |
|---|---|---|---|---|
| Must | Figures against plan | Agree | An actual, its plan and the period are said | "Is that against plan or last year? Month or quarter?" |
| Must | Largest variance | Agree | A cause is named for the biggest gap, with its size | "What drives most of that difference?" |
| Must | Forecast | Agree | A next-period figure and one assumption are said | "What do you expect next period, and what does it rest on?" |
| Must | Your position | Say | You state the proposal with a figure and a reason | — |
| Must | Approval | Agree | Someone approves, refuses or says who approves, by when | "Who has to approve this, and by when?" |
| Must | Owners and dates | Agree | Each correction or action has a person and a date | "Who takes that, and by when?" |
| Nice | One-off items | Agree | Which part of a gap is one-off is said | "Which part of that is one-off?" |

### General (lead)
| | Goal | Kind | Done when | Questions |
|---|---|---|---|---|
| Must | What they want | Find out | They say what they want to leave with | "What would make this meeting a success for you?" |
| Must | Current situation | Find out | One concrete fact about today | "Where do things stand today?" |
| Must | Concerns | Find out | A worry or obstacle, or "none" | "What could get in the way?" |
| Must | Your aim (from your one line; one goal per thing named) | Agree or Say | As written: for example "The move weekend is agreed" or "Who handles IT equipment is agreed" | from the line |
| Must | Next steps with owners | Agree | An action has a person and a time | "Who does what next, and by when?" |
| Nice | Decisions | Agree | A decision is stated, or who decides | "What do we want to decide today?" |

### "Still missing" while the call runs
Replace the progress line's "still missing: X +N" with a line that is ordered by **importance, then time**:

`Still missing: Budget · Who decides · Next step  (+1 nice) · 12 of 30 min`

- Only must-haves are named (at most 3); "Nice to have" ones are only counted.
- A partly answered goal shows its gap: `Budget (only "depends on Q1")`.
- In the last 25% of the time, or when time left is less than about 2 minutes per open must-have, the line turns amber, reads `5 min left · 2 must-haves open: Next step, Who decides`, and closing goals come first.
- Clicking the line opens the full list (as today).

---

## 4. Recommended planner rules and plan locking

### Planner (prompt and code together)
1. **Ids without brackets.** Show ids as `id=need` in the prompt. In code, strip brackets and spaces and ignore case. If the model says `source: playbook` but the id is unknown, match the playbook goal by meaning (same kind). *Fixes the 16-goal plan.*
2. **Every playbook goal exactly once.** Code guarantees it whatever the model returns.
3. **Make playbook goals specific instead of duplicating them.** Use the model's title and done-when for a playbook goal when they pass today's checks (exact quotes, numbers, names, plus a new **currency/unit** check), keeping the playbook's kind and side. If the model changed the kind, keep the playbook goal's own words and add the model's version as its own goal, so your stated aim is not lost.
4. **A reused id is never silently dropped.** The second goal under the same id becomes its own goal (after the duplicate check).
5. **Duplicates declared, then checked.** Every new goal carries `sameAs` (a playbook id or ''). With `sameAs`, its specifics go into that playbook goal and it is not added. Code double-checks only within the same kind, as a backstop.
6. **Side rules enforced in code.** Say → completedBy you, and the done-when must describe the user's words (reject "they acknowledge / have heard / agree / understand", or a named person, as the subject). Find out → them; a done-when starting "You…/The user…" is wrong. Agree → either. A playbook goal that fails keeps its playbook words; a new goal that fails is dropped and counted.
7. **Something the user must tell them is its own Say goal** (price, "nothing changes in your system", "support included"), never part of a Find out goal. Say this in the prompt.
8. **Order and cap.** Must-haves first, in playbook order, then goals from your one line, then document goals (at most 4), then Suggested (**at most 2 active**, beyond that "Nice to have"), then open items from earlier calls (Nice to have, as ADR-0175). Code never moves a must-have out; must-haves are at most 7 per playbook, so they always fit within 10.
9. **When Suggested goals are allowed:** only for something important that no playbook, document or typed goal covers, usually none. With documents attached, the planner should rarely need any.

The variant tested in section 2 had rules 1, 2, 3 (prompt side), 6, 7, 8 and 9. It still needs the "Agree" kind (it wrote "agree the move weekend" as Say) and `sameAs`.

### Plan locking
| State | How it gets there | What may change it |
|---|---|---|
| None | Compass switched on, no plan yet | Drafted once, automatically |
| Draft | The planner's plan, untouched | Re-drafted automatically only if you change the meeting type, playbook or your one line *and* you have not edited it |
| Edited | Any edit of yours (text, delete, move, Must/Nice) | Only you. No automatic re-draft, ever |
| Locked | "Looks good" | Only you (edits keep it locked). "Make the plan again" asks first and shows what would change |

- **Your one line ("What do you want from this call?"):** while the plan is an untouched draft, changing the line re-drafts when you leave the field. Once it is edited or locked, the card offers "Update the plan for this aim?". That runs a targeted change (the "Fix it for me" call with "the aim is now: …") and shows the change before applying it, instead of a new draft.
- **Meeting type or playbook change** after an edit: ask "Switch to Finance review? Your goals stay; its must-haves are added." Never wipe silently.
- **Saving while the plan is being made:** wait for it (show "Saving with your plan…") or store the late reply into the saved session, so Connect never drafts again.
- **At Connect:** as ADR-0175: any saved plan is used as it is.

---

## 5. Live suggestions: proposed selection logic

1. **The device chooses the target goal; the model words the question.** Each run, code scores the open, active goals:
   - importance: must-have 100, from your line 80, document 60, suggested 40; Nice to have is never targeted;
   - status: partly answered +30 (follow up while the topic is warm), missing +20;
   - topic fit: +40 when the last two turns are on the goal's topic (today's `onTopic()`);
   - time: in the closing phase (wrap-up cue heard, at least 85% of the time used, or less than about 2 min per open must-have left), closing goals +100 and Nice-to-have goals are ignored;
   - cooldown: asked but not answered within the last 3 min −60; shown twice and not asked −30; skipped: excluded for this call.

   The run gets `Target: [budget] Budget for the 8-week pilot. Ready question: …. Alternatives: [decision], [timeline]`. The model rewords the ready question to fit what was just said, keeps it if it already fits, or (only when the other side just raised another open goal) names that goal instead. It no longer chooses among all goals.
2. **Repeats are judged per goal, not per wording.** The goal on screen may be reworded freely; the card updates the text in place and logs nothing new. A question for goal G counts as a repeat only of earlier questions for G, and only inside G's cooldown. Pass every question shown in the window to the model, not only the newest 12. Count a dropped alternative separately (`alt-repeat`), so the numbers show real problems.
3. **The card is never empty and never stale.** If the model's question is dropped, show the target goal's ready question at once (today `ensureAsk()` keeps the old question). When every ready question for the top goal was used, use a follow-up form built from its done-when and note ("You mentioned Q1: what range would that be?"), not the generic "What can you tell me about budget?".
4. **Detecting that a question was asked.** Judge by goal, not wording. It was asked when, within 60 s of being shown, the user says a question line on that goal's topic (title, done-when and question words), or the other side starts answering it (the goal moves to partial or achieved). The model's `askUsed` stays as a second signal. Then the goal enters its cooldown and the next target is shown.
5. **Closing.** On entering the closing phase, the card switches to "Close" and targets, in order: Next step / Actions (agree), then any unanswered must-have as a "before we finish" question, then a recap prompt if all are done.
6. **Say goals** appear as "Say: …" only when they fit the topic or in the closing phase if still not made. In calm mode (candidate) they stay in "Points not mentioned yet", as today.

---

## 6. Simpler editing (mock-ups)

One screen is both the plan card and the editor. Every word is edited by clicking it. Kind is a symbol: **?** find out, **!** say, **⇄** agree.

```
┌ Call plan · Sales · 30 min ─────────────────────────────── Draft ─┐
│ Aim: Agree a paid RoboPick pilot                          (edit)  │
│                                                                   │
│ MUST COVER  8 of 10                                               │
│ ⋮⋮ ?  Budget for the 8-week pilot                    [→ Nice]  ✕  │
│       Done when: they give an amount or limit for the pilot       │
│ ⋮⋮ ?  Who signs off above Dana                       [→ Nice]  ✕  │
│       Done when: they name who approves and the steps before yes  │
│ ⋮⋮ ?  Pilot start and peak season                    [→ Nice]  ✕  │
│       Done when: they give a start month or the peak-season date  │
│ ⋮⋮ !  Price: $18,000 fixed, 8 weeks      notes.txt   [→ Nice]  ✕  │
│       Done when: you state the price and length                   │
│ ⋮⋮ !  No change to WMS-One                notes.txt  [→ Nice]  ✕  │
│       Done when: you say it connects through the standard API     │
│ ⋮⋮ ⇄  Dated next step                                [→ Nice]  ✕  │
│       Done when: a next action with a date is agreed              │
│   + Find out   + Say   + Agree                                    │
│                                                                   │
│ NICE TO HAVE  2   (tracked, not asked)                            │
│ ⋮⋮ ?  Current tools                                  [→ Must]  ✕  │
│                                                                   │
│ ✎ Fix it for me: [ remove duplicates, add support included … ] ⏎  │
│                                                                   │
│ [ Looks good · lock the plan ]                 Make the plan again│
└───────────────────────────────────────────────────────────────────┘
```

- Title and done-when are always visible; click to edit in place (Enter saves, Esc cancels). Kind: click the symbol to cycle ? ! ⇄ (the side follows).
- `[→ Nice]` / `[→ Must]` and `✕` are one click each, with Undo in a small bar for 5 s. Drag ⋮⋮ to reorder or to move between the two lists. Prepared questions open with a small "2 questions ▸" under a Find out row (rarely needed).
- When Must is full, "→ Must" on a Nice goal swaps it with the bottom Must goal and shows "Moved 'Current tools' to Nice · Undo". No "choose N to move" wall.
- "Fix it for me" sends your sentence and the current plan to the planner in edit mode and shows the change before it applies:

```
✎ "remove duplicates, add support included as a point"
   − ?  Confirm picking-error pain      same as "Need and its cost"
   − ?  Confirm pilot budget            same as "Budget for the 8-week pilot"
   + !  Support is included             Done when: you say setup, training
                                        and support cost nothing extra
   [ Apply ]  [ Cancel ]
```

- Locked state:

```
┌ Call plan · Sales · 30 min ────────────── 🔒 Locked · 3 Dec 14:05 ┐
│ … the same rows, still editable; your edits keep it locked …      │
│ Compass uses this plan exactly as it is, also at Connect.         │
│                                          Make the plan again…     │
└───────────────────────────────────────────────────────────────────┘
```

- In the call window, "Edit plan" opens the same rows (no separate editor); changes apply at once.
- Live card:

```
┌ Compass ─────────────────────────────────────── 12 of 30 min ┐
│ Still missing: Budget · Who decides · Next step   (+1 nice)   │
│ ▓▓▓▓▓░░░░░  4 of 8 must-haves                                 │
│ ASK NEXT · budget is only partly clear ("depends on Q1")      │
│ "For the 8-week pilot, what range would work in Q1?"          │
│                                         Skip · Other          │
└───────────────────────────────────────────────────────────────┘
          … near the end …
│ 5 min left · 2 must-haves open: Next step, Who decides        │
│ CLOSE · "Could we put a date in for the pilot decision?"      │
```

---

## 7. Cost and speed with the proposed changes

| Part | Today | Proposed | Basis |
|---|---|---|---|
| Planner, per plan | $0.0006 to $0.0021, 6 to 13.5 s | about the same: $0.0006 to $0.0021, 5 to 15 s (+about 200 prompt tokens, optional `sameAs`) | measured, 20 runs |
| "Fix it for me", per use | — | about $0.001, 2 to 5 s (plan about 1.5k tokens in, about 300 out) | estimate |
| Live run | about $0.0005 (cached about 3.5k at $0.02/M, uncached about 1k at $0.20/M, about 200 out at $1.20/M), target 2 to 4 s | about $0.0004 (target goal chosen in code, shorter reply), same or faster | estimate; not measured live yet |
| Live runs per 30-min call | about 80 to 120 (a run after each turn of 12+ words, at least 8 s apart) | same | from trigger.ts |
| Live loop per 30-min call | about $0.04 to $0.07 | about $0.03 to $0.06 | estimate |
| Results after the call (terra) | about $0.03 to $0.06 | unchanged | estimate |
| "Still missing" line, selection, locking | — | $0 (code only) | — |

A 30-minute call stays at about **$0.08 to $0.13** in all, under $1 for ten calls. Compass's whole recorded spend this month before this work was $0.08.

---

## 8. Build list (smallest first)

1. **Ids without brackets** in the planner prompt, plus id normalisation in `assemblePlan()`, with unit tests. Tiny; removes the 16-goal plans, the false "Suggested" goals and the pushed-out playbook goals.
2. **Every playbook goal once, a reused id never dropped, must-haves first, at most 2 Suggested active** (code in `plan.ts` and the cap). Small.
3. **Keep the planner's specific wording** for playbook goals when the checks pass and the kind is kept; add the currency/unit check. Small to medium.
4. **Side and kind checks in code** (Say → you; wrong-side done-when rejected; Agree → either). Small.
5. **Ask-repeat fixes:** on-screen rewording replaces the text in place; repeat judged per goal; 3-min per-goal cooldown instead of 10 min for everything; all shown questions sent; `alt-repeat` counted apart. Small to medium.
6. **Plan locking:** no automatic re-draft after an edit or Looks good; meeting-type change asks; Save waits for or keeps the draft; "Make the plan again" confirms and shows the change. Medium.
7. **Planner prompt v2:** the tested rules, the Agree kind and `sameAs` (a schema change). Then re-run the 10-session sample harness as a mini-check (about $0.015). Medium.
8. **"Still missing" line** ordered by must-have and time left. Small (code and card).
9. **Target-goal selection in code** plus the closing switch; the model only words the question. Medium; then a live practice test.
10. **One-screen editor** (inline text, symbols, one-click Must/Nice/delete, drag, swap at the cap, Undo). Medium to large.
11. **"Fix it for me"** (planner edit mode with a change preview). Medium.
12. **Measure** in a 10-minute practice: ask-repeat drops per run, share of shown questions that target the top open must-have, time to first must-have, runs under 5 s.

Steps 1 to 4 together fix problems 1 to 4 for the plans tested here, without a prompt change.

---

## 9. What I need from you

1. **Approve the goal model** (section 3), above all which goals are must-haves. Proposed changes from today's playbooks: sales "Current tools" becomes Nice; interviewer "Working with others" becomes Nice, and "Salary" and "Availability" become must; the general type gets "your aim" as must-have goals and "Decisions" becomes Nice; a third kind, **Agree**.
2. **Suggested goals:** keep them, at most 2 (recommended), or turn them off when documents are attached?
3. **Plan locking and the editor are architecture changes:** they need an ADR (planner v2 and plan states) before building, per CLAUDE.md.
4. **"Fix it for me"** adds a paid call per use (about $0.001): OK?
5. After build steps 1 to 4, **a live Northwind practice** to compare with your first session.

## Housekeeping

- The throwaway harness `apps/web/scripts/tmp-compass-plan-samples.ts` has been **deleted**. No branch or worktree was created.
- The invented samples and all 20 replies (no secrets) are in the session scratchpad: `C:\Users\izain\AppData\Local\Temp\claude\7ad2570823422f30\fc94b19f-ab29-4f44-a6ef-5758ac4ac359\scratchpad\` (`samples.json`, `out\current`, `out\proposed`, `final\`). They can be removed at any time.
- The key was read only as an environment variable from the repo root's `.env.local` (git-ignored). It was not printed, logged or copied. A Vercel pull of production variables was tried first; the key is "sensitive" there, so only a placeholder came back, and that file was deleted at once.
- This report is an untracked file; nothing was committed.
