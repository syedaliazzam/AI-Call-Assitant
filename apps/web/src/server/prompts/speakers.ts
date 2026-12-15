/**
 * File: apps/web/src/server/prompts/speakers.ts
 * Purpose: The live prompt's wording for accounts with speaker labels in the press window (KITE_LIVE_SPEAKERS,
 *          15 Dec 2026, phase 1 of docs/investigations/2026-12-15-live-answer-quality.md): the interview-flavoured
 *          example "Can you hear me? Tell me about yourself" replaced by a neutral one that says nothing about the
 *          user's background, and two contract rules: never tell the user what to do (the second person only for
 *          the person being answered), and an invitation to ask or comment gets one or two specific questions in
 *          the user's own voice, never an offer to answer questions. Without the flag none of this is used, so
 *          every prompt keeps its bytes.
 * Used by: src/server/prompt.ts (rulesBlock(), recentLines())
 * Depends on: nothing
 * Architecture: docs/decisions/ADR-0157-answer-reads-the-conversation-since-the-last-answer.md (amendment,
 *               15 Dec 2026)
 */
import 'server-only';

/** The example the contract, the default prompt's small-talk shape and the press instruction used before. */
export const INTERVIEW_EXAMPLE = 'Can you hear me? Tell me about yourself';

/** The neutral example used instead: a check that the line works, then a real question about the work. */
export const NEUTRAL_EXAMPLE = 'Can you hear me? So, where are we on the rollout?';

/**
 * Whose words the reply is, and the invitation rule, added at the end of the locked contract for the flag's
 * accounts. A teammate's update answered as the user's own work (R1 of the report), "Ask Nik which blocker…" and
 * "Happy to answer any questions" after "please ask me anything" (R6) are the failures they name.
 */
export const SPEAKER_RULES = [
  "Whose words: lines from You are the user's own. Every other line is another person in the call (labelled by voice when there are several); their updates, work, plans and questions are theirs, never the user's. Write only what the user says next, in the user's own voice.",
  'Never tell the user what to do: no "Ask them…", "You should…", "Mention…" or "Try…". Use the second person only to address the person being answered.',
  'When someone invites the user to ask or comment ("any questions?", "please ask me anything", "thoughts?"), give one or two specific questions or comments about what was just said, in the user\'s own voice; never offer to answer their questions.',
].join('\n');

/**
 * The tail rule after a key press's window for the flag's accounts: whose lines are whose.
 */
export const SPEAKER_TAIL_RULE =
  "Lines labelled You are the user's; everyone else is another person in the meeting, labelled by voice.";

/**
 * Replaces the interview example with the neutral one wherever it appears (every occurrence).
 *
 * @param text A prompt text.
 * @returns The text with NEUTRAL_EXAMPLE instead of INTERVIEW_EXAMPLE (unchanged when it has none).
 * Called from: speakersContract(), speakersGlobalPrompt(); src/server/prompt.ts; tests
 */
export function withNeutralExample(text: string): string {
  return text.split(INTERVIEW_EXAMPLE).join(NEUTRAL_EXAMPLE);
}

/**
 * The locked contract for the flag's accounts: the neutral example, then SPEAKER_RULES at its end.
 *
 * @param contract LIVE_CONTRACT.
 * @returns The contract with the speaker rules.
 * Called from: rulesBlock() in src/server/prompt.ts; tests
 */
export function speakersContract(contract: string): string {
  return `${withNeutralExample(contract)}\n${SPEAKER_RULES}`;
}

/**
 * The global prompt for the flag's accounts: the default prompt's small-talk shape (or an admin's copy of it)
 * with the neutral example. Any other text is left as the admin wrote it.
 *
 * @param globalPrompt The global prompt the call pinned.
 * @returns The same prompt with the neutral example.
 * Called from: rulesBlock() in src/server/prompt.ts; tests
 */
export function speakersGlobalPrompt(globalPrompt: string): string {
  return withNeutralExample(globalPrompt);
}
