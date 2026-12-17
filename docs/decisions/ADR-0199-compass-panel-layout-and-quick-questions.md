# ADR-0199: The Compass panel's layout, five quick questions and their keys

- **Status:** Accepted (18 Dec 2026), on the owner's request. Amended twice the same day: new wording, the plan's
  goals, readable buttons; then fact rules, a Goals field, a readable header (see the end).
- **Date:** 2026-12-18
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5, §6.4 (versions 4.112.0, 4.113.0, 4.114.0, 4.114.1)
- **Supersedes / superseded by:** replaces the four chips of ADR-0180 (Goals, Progress, What's left, Next question)
  and the input area's layout of ADR-0180 and ADR-0196. Prompts, models, token limits, the status pill, access rules
  and content protection are unchanged.

## Context

The answer is what the user reads during a call, and it had the least room: at the default 400 × 330 panel the
messages got about 140 px, because the question box was two lines tall and Ask and the model button had a row of their
own under it. The messages scrolled only when a message was added, so a streaming reply grew out of sight. The four
chips asked about the call ("How is the call progressing?"); the owner wants five that say what to do next.

## Decision

1. **From top to bottom: header, messages, quick questions, input bar.** The input bar is one row (question box, model
   button, Ask). The box is one line and grows to three, then scrolls. The messages get all the rest, at least 64 px.
   The window, its default and smallest sizes and its resize grips are unchanged; the input bar is inset to stay clear
   of the two bottom grips.
2. **The panel is a size container** (`[container:compass/size]`), so it adapts to its own size, not the window's:

   | Panel | What changes |
   |---|---|
   | 500 px wide or more | each button shows its key beside its label |
   | under 500 px | label only; the key is in the tooltip |
   | 360 px wide or less | narrower buttons, which wrap to a second row when they must |
   | 260 px tall or less | 32 px header with the status beside the title, lower buttons, less padding |

3. **The messages follow the newest reply.** They scroll to the end as it grows; a reply taller than the room keeps its
   first line at the top, because that line is what to say. Scrolling up stops the following until "Jump to latest" or
   a new question.
4. **Five quick questions** (`src/core/compass/quickQuestions.ts`): Answer, Advise, Goal check, Rescue, Ask next. A
   press sends the question exactly as typing it does, and leaves a typed draft alone. As the old chips, they are off
   while a reply streams.
5. **Ctrl+1 to Ctrl+5 (⌘1 to ⌘5 on a Mac), only while the panel has the focus.** The panel itself listens
   (`compassQuickNumber()` in `platform/keymap.ts`), so nothing is registered with the system and the desktop app does
   not change. No shortcut of the app, the Windows or Mac menu, or an app that has not updated uses them. The digit is
   read from the key's place (AZERTY). A click anywhere in the panel gives it the focus.
6. **The question box is read-only, not disabled, while a reply streams.** A disabled box loses the focus, and the keys
   (and the next question) would need a click after every reply.

## Consequences

- Both desktop apps get this on their next open or restart (web code); no desktop release, migration or setting.
- After a click on a quick button the overlay gives the keyboard back to the meeting app, as after any click on it
  (v1.3.2). The keys work again once the panel is clicked or opened with its own key.
- The quick questions are longer than the old chips, so they take two to four lines in the chat.
- "Goal check" compares the call with the session's description and instructions, and since the amendment with the
  goals saved in the session's plan.
- The keys are not listed in Settings → Hotkeys, whose table is shared with the desktop app.

## Alternatives considered

- **Global keys:** they would take Ctrl+1 to 5 (browser tabs) from every app during a call.
- **Following the end of a long reply:** its first line, the one to say, would scroll away while it streams.
- **One row of buttons that scrolls sideways when narrow (as the old chips):** it hides buttons.

## Validation

- Unit: `CompassChatPanel.test.tsx`, `quickQuestions.test.ts` (no key is used twice), `keymap.test.ts`.
- The real overlay component in Chromium, light and dark (18 Dec 2026). Room for the messages:

  | Panel | Messages | Button rows | Input at three lines |
  |---|---|---|---|
  | 240 × 200 (smallest) | 73 px | 2 | capped at 38 px; messages 67 px |
  | 340 × 330 (beside the answer) | 201 px | 1 | 72 px; messages 161 px |
  | 400 × 330 (default) | 201 px | 1 | 72 px; messages 161 px |
  | 700 × 560 | 431 px | 1, with keys | messages 411 px at two lines |

  Nothing was clipped, no control touched a resize grip, and the model menu stayed inside the panel at every size.
- The five questions on Opus 5.5 and Sonnet 5.5, two invented calls each (20 requests, $0.18): no reply cut (longest
  597 of 800 and 356 of 450 tokens), the status line present and removed in all 20.

## Rollback

`vercel rollback` to the deployment before this one. Nothing is stored.

## Amendment (18 Dec 2026): wording, the plan's goals, readable buttons

1. **Wording.** The owner reworded Answer, Goal check, Rescue and Ask next: start with the words to say, no price,
   product or personal fact that is not in the notes or the call, a [placeholder] where one is missing, and no line
   numbers. Advise is unchanged. The coach instruction is unchanged.
2. **The plan's goals reach the side chat.** They are saved on the session (`Session.compass`: the objective, "What do
   you want from this call?" and up to 20 goals), but `buildChatRequest()` left them out because ADR-0180 made the side
   chat work without goals. The request now has an optional `brief.plan`, and `chatPrompt()` lists it in the call
   details after the user's instructions. A session without goals sends and reads exactly what it did before. A
   playbook's own objective in a setup without a plan is not sent as the user's. No new storage, no migration; the
   goals are never logged.

   The screens that save goals have been hidden since ADR-0180's migration (`COMPASS_MANUAL_MIGRATION`), so only
   sessions planned before it, and their copies, have any. For a new session the objective goes in its description or
   instructions, as before.
3. **Readable buttons.** Muted text straight on the see-through panel could not be read when the window behind was as
   bright as the text. The buttons now use the call bars' nearly solid pill and the normal text colour; size, shape and
   border are the same. Label contrast, lowest of panel opacity 40 % to 100 % over pure white and pure black:

   | Theme | Before | After | Key hint after |
   |---|---|---|---|
   | Dark | 1.0:1 | 13.7:1 | 7.5:1 |
   | Light | 1.7:1 | 15.9:1 | 6.2:1 |

   `tests/unit/ui/theme.test.ts` keeps both above 4.5:1, at rest and on hover.

**Measured** on three invented calls with Opus 5.5 and Sonnet 5.5 (30 requests, $0.26; none cut, the status line present
and removed in all 30). The third call had its goals only in the saved plan: both models' Goal check named all four and
the objective. Answer began with the words to say 6 of 6 times; no Goal check showed a line number or stated a price.
Still seen: Ask next stated a flat price once and once began with advice; Rescue gave an invented reason once, beside a
placeholder; Answer and Advise each brought up flat pricing once, adding that the user must check it; and with Opus,
Answer, Advise and Rescue each showed a line label once.

## Second amendment (18 Dec 2026): fact rules, a Goals field, a readable header

1. **Fact rules.** A fixed block (`CHAT_FACT_RULES` in `server/compass/prompt.ts`) stands once in every side-chat
   prompt, between the coach instruction and the status line's suffix: only facts from the call details, the CV, the
   goals, the transcript or what the user wrote in the chat; a [placeholder] for anything else; no reason or story on
   the user's behalf; no line numbers, labels or times. It is code, so editing the coach instruction cannot remove it.
   It covers the people and the offer on the call, not general knowledge, so a technical question is still answered.
2. **Ask next** now says "Your first words must be the question itself, with nothing before it."
3. **A Goals field** in the session setup (Preferences, under "Use Compass for this call", while that is on): optional,
   one goal per line. Each line is saved as a goal of the existing format (`core/compass/goalsField.ts`); a title holds
   50 characters, so the whole line (up to 160) is in the goal's "done when". An older session shows its objective, its
   aim and its goals as lines: a line left alone keeps its goal as it was, a line removed removes it. No migration. This
   ends the gap in the first amendment, where a new session could have no goals. The after-call Compass results and
   "Ask Kite" read the same goals, as they always did.
4. **Readable header.** "Private side chat", Clear and × use the quick buttons' pill and text: at least 13.7:1 in dark
   (was 1.0:1) and 15.9:1 in light (was 1.7:1), over white and black at every opacity.

**Measured** (48 requests, $0.35): the five questions on the three calls with Opus 5.5 and Sonnet 5.5, and six typed
questions on Opus, Sonnet and Haiku 5.5. None empty or cut (longest 570 of 800, 382 of 450 and 281 of 450 tokens); the
status line was read and removed in all 48; no line label or time; no price that was not given; Goal check named every
saved goal. Still seen: six replies said the offline app "syncs" later, which the notes do not say; one Sonnet
interview answer said "I'm not leaving because anything is wrong"; one Sonnet Ask next opened with a sentence quoting
the call before its question; Haiku once told the user that they sign off, where the other person had said "me".

## Third amendment (18 Dec 2026): readable messages

The replies, the user's questions, their labels and the empty chat's hint have the quick buttons' pill behind them, only
as wide as the words; its edge is a shadow, so no text moved. The question box uses the chat bar's field colour. The
panel stays see-through around them. Lowest contrast over pure white and pure black at every opacity from 40 % to 100 %:

| Text | Dark before | Dark after | Light before | Light after |
|---|---|---|---|---|
| Reply (lists and all marks in it too) | 1.8:1 | 9.7:1 | 1.5:1 | 8.1:1 |
| The user's question | 2.5:1 | 13.6:1 | 2.9:1 | 15.8:1 |
| "You", "Compass", "More detail" | 1.0:1 | 5.3:1 | 1.7:1 | 9.3:1 |
| Placeholder | 1.5:1 | 6.6:1 | 1.7:1 | 9.8:1 |
