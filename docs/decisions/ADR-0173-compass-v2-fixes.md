# ADR-0173: Fixes with Compass v2 (practice answers, the left side, Reconnect, prices, learning signals)

- **Status:** Accepted (3 Dec 2026, the developer's brief "Compass v2", Parts A2, A4, A5 and G)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5, §6.1, §6.4, §8.1
- **Supersedes / superseded by:** amends ADR-0144 (the user's own question), ADR-0151 (Reconnect), ADR-0166 §6 (the Transcript key), ADR-0167 (usage).

## Context

The developer's first Compass test: 2 of 11 voice answers in practice came back empty twice; the Transcript key only switched tabs; the overlay's Reconnect button did nothing; the results model had no price.

## Decision

1. **Empty voice answers in practice.** With instructions that make the assistant play the other side, the user's own line often asks nothing. The contract asks for the two hidden lines alone then ("none"), and the silent second try sent the same words, so it gave the same empty reply. Two causes were reproduced in unit tests:
   - "none" twice. The second try now carries `mustReply`, which adds one line at the end of the prompt ("The user said this to you and waits for your reply…"), and its "none" no longer drops a reply that has text;
   - a reply whose only line looks like talk about the format ("Question: what does it cost?", "Actually, we have several questions you would have to answer first") was dropped by ADR-0143's rule. On the second try that text is shown; talk about the hidden lines stays out.

   Both apply only to a question to the assistant (mode chat), only on the second try, and only while nobody else has been heard in the call. Every other request keeps its bytes. No evaluation was run, as asked.
2. **The left side:** with Compass in the call, the green transcript button and Ctrl+Alt+T / ⌘⌥T show or hide the whole left side (Compass, transcript, strip); it comes back as it was. The tabs switch between Compass and Transcript. With Click-through on, the key works because the app holds it (Windows 1.7.11, Mac 1.8.7). Without Compass nothing changes. No desktop change.
3. **Reconnect:** `reconnect` was missing from the commands the live page accepts (`isCommand()`), so the overlay's button did nothing. Added.
4. **Prices** are in one place, `server/compass/prices.ts`: Luna 0.20 / 0.02 / 1.20, Terra 2.00 / 0.20 / 12.00 dollars per million tokens (input / cached / output).
5. **Learning signals** (`POST /api/compass/signals`, once per call, not a Compass run): counts per playbook and goal of plan edits, manual ticks and unticks, skips, and suggestions used or not used. A goal that is not the playbook's own is counted under where it came from, on the device and again on the server, so no id made from words is kept. Admin → Compass shows them. They need the table `compass_signal` (migration 0013, run by the developer); without it nothing is kept and the page says so.

## Consequences

- In practice a statement that came back empty costs one more request, as before, and now gets a reply.
- The learning signals start counting only after migration 0013.

## Alternatives considered

- **Changing the contract's "none" rule.** It would change every live answer and needs the full evaluation.
- **Counting signals in an existing table.** None fits: they belong to no account and no day.

## Validation

Unit tests: `useLiveAnswers.unanswered.test.tsx` (the second try, on one's own and in a call), `server/answer-meta-tolerant.test.ts`, `server/prompt-extra.test.ts` (unchanged bytes), `core/live/liveChannel.test.ts`, `CompactView.compass.test.tsx` (button, key, click-through), `server/compass/company.test.ts` (prices, signals), `core/compass/plan.test.ts` (no words in signals), `core/compass/separation.test.ts`.
