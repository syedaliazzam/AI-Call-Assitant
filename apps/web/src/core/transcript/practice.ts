/**
 * File: apps/web/src/core/transcript/practice.ts
 * Purpose: Decides whether a call is practice with the assistant (ADR-0175): nobody but the user has really been heard.
 *          A few stray words on the other side's channel (a system sound, or words the speech engine invented from
 *          silence) do not end practice; a real other side says more than that.
 * Used by: src/core/compass/lines.ts (Compass reads the assistant's answers as the other side),
 *          src/features/live/useLiveAnswers.ts (a question to the assistant on one's own must get a reply)
 * Depends on: ./transcript.ts (types)
 * Architecture: docs/decisions/ADR-0175-compass-fast-runs-and-practice-fixes.md
 *
 * Pure. Lives with the transcript, not with Compass, so the answer path can use it without importing Compass.
 */
import type { Utterance } from './transcript';

/**
 * The fewest words the other side's finished lines must hold, together, before the call is no longer practice.
 * ADR-0175: the developer's practice test lost practice to stray words; "Hi, how are you" (four words) is a real
 * other side.
 */
export const PRACTICE_THEM_WORDS = 4;

/**
 * Whether nobody but the user has been heard: a conversation with the assistant on one's own.
 *
 * @param lines The transcript's lines (speaker, finished, words).
 * @returns True while the other side's finished lines hold fewer than PRACTICE_THEM_WORDS words together.
 * Called from: core/compass/lines.ts isPractice(), features/live/useLiveAnswers.ts; tests
 */
export function heardOnlyUser(
  lines: readonly Pick<Utterance, 'speaker' | 'final' | 'text'>[],
): boolean {
  let words = 0;
  for (const line of lines) {
    if (line.speaker !== 'them' || !line.final) continue;
    words += line.text.trim().split(/\s+/).filter(Boolean).length;
    if (words >= PRACTICE_THEM_WORDS) return false;
  }
  return true;
}
