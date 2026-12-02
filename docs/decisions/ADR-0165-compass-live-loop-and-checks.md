# ADR-0165: Compass's live loop and its checks

- **Status:** Accepted (2 Dec 2026, the developer's brief "Build and release Compass", Part 3)
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.4 (Compass)
- **Supersedes / superseded by:** none. Builds on ADR-0164.

## Context

Compass must keep up with a conversation without spending a request on every word, never get in the way of an answer, and never show something that was not said.

## Decision

1. **Settled lines only** (`lines.ts`): final, not being rewritten, 400 ms after their last word (2.5 s with the on-device engine). Audio and transcription are untouched.
2. **When it runs** is decided in code (`trigger.ts`): a turn ended with at least 12 new words and 8 s since the last run started (turns that end during a run become one follow-up as it finishes); every 30 s of continuous talk; halfway, 10 and 2 minutes before the planned end (with the last five minutes again); and after Used, Skip, Undo or Refresh. Never while an answer request waits for its first word (hidden ones too), one run at a time, 12 s at most, 250 a call.
3. **The reply streams** in the order goals, facts, points, question, warning, summary; each part is applied as soon as its JSON is complete (`partial.ts`) and it passes its checks.
4. **Checks** (`validate.ts`): a quote must be in the exact text of the line it names, among the lines sent (only the kind of quote marks and the spacing are forgiven); unknown goals are dropped; sizes are enforced; a question is dropped when its confidence is under 0.6 (0.7 on the on-device engine), its goal is achieved, it is like one shown in the last 10 minutes or one that was skipped, or calm mode holds it.
5. **State rules** (`state.ts`): goals move forward, and back only on an explicit correction; Undo resets a goal and locks it for 2 minutes; Used marks the question as asked; Skip hides it for the call; a newer fact replaces the one of the same name (40 kept); a question stays 10 s unless acted on.
6. **Calm mode** (`calm.ts`, interview as candidate): the user is answering while a real line of theirs (not "okay" or "yeah") changed in the last 2.5 s, or the other side just asked something. Goals and facts still update; new questions are held until the other side's next turn ends, and are only "questions to ask them", in the last 15 % of the planned time or when they offer to take questions.
7. **Practice:** while nobody but the user is heard, the assistant's finished answers stand in for the other side, and the results say "Practice".
8. **Failures:** `disabled` or a cap → "Compass is off for this call."; two failures in a row → a 2-minute pause; a broken reply → only the parts that passed. Nothing is shown over the answers.
9. **Saving:** after each applied run, per call, on this device; without quotes when "Save transcript" is off. "Continue" is offered when the session's last call ended under 30 minutes ago.
10. **Call log:** trigger, times, tokens, outcome and what was dropped by reason; no text.

## Consequences

- A fact the model worded without copying the line is lost; a later run usually finds it again.
- Near-duplicate questions are judged by shared words, so two different questions about one subject may count as one.
- Practice ends with the other side's first finished line; what the assistant said before stays in the state.

## Alternatives considered

- **A run per line.** Costs far more and changes nothing the user can see.
- **Trusting the model's quotes.** Rejected: an invented quote is the worst failure Compass can have.

## Validation

Unit tests: `trigger`, `lines`, `partial`, `validate`, `state`, `calm`, `loop`, `panel`, `snapshot`. No replay or paid run.
