/**
 * File: apps/web/src/core/compass/calm.ts
 * Purpose: Calm mode (ADR-0165): in an interview the user is being asked in, Compass never distracts them while they
 *          answer. Also whether the user is speaking (every kind of meeting keeps the card still then, ADR-0171). Decides whether the user is answering, whether new suggestions are held, and whether the end has
 *          come, when "questions to ask them" may be suggested.
 * Used by: src/features/live/useCompass.ts
 * Depends on: src/core/transcript/transcript.ts (types)
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md
 *
 * Pure. Text is never logged.
 */
import type { CompassMode } from '@kite/shared';
import type { Utterance } from '../transcript/transcript';

/** The user counts as answering while one of their real lines changed this recently, ms. */
export const ANSWERING_MS = 2_500;

/** The last part of the planned time in which questions to the interviewer are suggested. */
export const CLOSING_SHARE = 0.85;

/** Words that are not an answer on their own ("okay", "yeah", "got it"). */
const BACKCHANNEL = new Set(
  (
    'okay ok yeah yes yep yup right sure mhm aha ah oh i see got it great good cool thanks thank you alright all ' +
    'perfect exactly of course'
  ).split(' '),
);

/** Sounds that are not words ("mm", "hmm", "um", "uh huh"). */
const SOUND = /^(?:m+|h+m+|u+m+|u+h+|a+h+|huh)$/;

/** A backchannel has at most this many words. */
const BACKCHANNEL_WORDS = 4;

/** The other side offering to take questions. */
const ASKS_FOR_QUESTIONS =
  /\b(?:(?:any|some|what|have|got|your)\s+(?:other\s+|more\s+)?questions?\b.{0,40}\b(?:for|to|from)?\s*(?:me|us|you|our|the team)\b|questions?\s+(?:for|to)\s+(?:me|us)\b|anything\s+(?:else\s+)?you(?:'d| would)?\s+(?:like|want)\s+to\s+(?:ask|know)|do you have any questions)/i;

/** A question, by its words when the mark is missing. */
const QUESTION_START =
  /^(?:(?:so|and|okay|right|now|well|great|good|thanks)[,\s]+)*(?:what|why|how|when|where|who|which|can you|could you|would you|will you|do you|did you|have you|are you|is there|tell me|walk me|describe|explain|give me|talk me)\b/i;

/** What calm mode sees. */
export interface CalmInput {
  /** How Compass behaves in the meeting (calm mode applies to 'calm' only). */
  mode: CompassMode;
  /** The transcript's visible lines, grey ones too, in time order. */
  lines: readonly Pick<Utterance, 'speaker' | 'text' | 'tStart' | 'tEnd' | 'final' | 'gap'>[];
  /** The clock (Unix ms). */
  now: number;
  /** When the call connected (Unix ms). */
  startedAt: number;
  /** The planned length, minutes, when given. */
  plannedMinutes?: number | undefined;
}

/** What calm mode says now. */
export interface CalmState {
  /** Calm mode applies. */
  calm: boolean;
  /** The user is answering, or is about to (the other side just asked). */
  answering: boolean;
  /** New suggestions are held. */
  hold: boolean;
  /** "Questions to ask them" may be suggested. */
  closing: boolean;
}

/**
 * Whether a line is more than a backchannel.
 *
 * @param text The line.
 * @returns True for real words.
 * Called from: calmState(); tests
 */
export function isRealLine(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter(Boolean);
  if (words.length === 0) return false;
  return (
    words.length > BACKCHANNEL_WORDS ||
    !words.every((word) => BACKCHANNEL.has(word) || SOUND.test(word))
  );
}

/**
 * Whether the user is speaking: one of their real lines changed a moment ago. The card stays as it is meanwhile, in
 * every kind of meeting (ADR-0171).
 *
 * @param lines The transcript's visible lines, grey ones too.
 * @param now   The clock (Unix ms).
 * @returns True while they speak.
 * Called from: ./loop.ts; tests
 */
export function isUserSpeaking(
  lines: readonly Pick<Utterance, 'speaker' | 'text' | 'tEnd' | 'gap'>[],
  now: number,
): boolean {
  return lines.some(
    (line) =>
      line.speaker === 'you' &&
      !line.gap &&
      now - line.tEnd <= ANSWERING_MS &&
      isRealLine(line.text),
  );
}

/**
 * Whether a turn asks something.
 *
 * @param text The other side's last turn.
 * @returns True for a question.
 * Called from: calmState(); tests
 */
export function asksSomething(text: string): boolean {
  const clean = text.trim();
  if (clean.endsWith('?')) return true;
  const last = clean.split(/(?<=[.!?])\s+/).at(-1) ?? clean;
  return QUESTION_START.test(last);
}

/**
 * Whether the other side offers to take the user's questions.
 *
 * @param text Their last turn.
 * @returns True for "any questions for us?".
 * Called from: calmState(); tests
 */
export function asksForQuestions(text: string): boolean {
  return ASKS_FOR_QUESTIONS.test(text);
}

/**
 * Calm mode now.
 *
 * @param input See CalmInput.
 * @returns See CalmState.
 * Called from: features/live/useCompass.ts; tests
 */
export function calmState(input: CalmInput): CalmState {
  if (input.mode !== 'calm') {
    return { calm: false, answering: false, hold: false, closing: false };
  }
  const lines = input.lines.filter((line) => !line.gap && isRealLine(line.text));
  const lastYou = [...lines].reverse().find((line) => line.speaker === 'you');
  const lastThem = [...lines].reverse().find((line) => line.speaker === 'them');
  // Their last turn: their lines after the user's last real one.
  const turn = lines
    .filter((line) => line.speaker === 'them' && (!lastYou || line.tStart >= lastYou.tStart))
    .map((line) => line.text)
    .join(' ');
  const offered = asksForQuestions(turn);
  const speaking = lastYou !== undefined && input.now - lastYou.tEnd <= ANSWERING_MS;
  const unanswered =
    turn !== '' && !offered && asksSomething(turn) && (!lastYou || lastThem!.tEnd > lastYou.tEnd);
  const answering = speaking || unanswered;
  // After an answer, suggestions wait for the other side's next finished turn.
  const theirTurnEnded = lastThem !== undefined && lastThem.final && turn !== '';
  const planned = input.plannedMinutes;
  const late =
    planned !== undefined && input.now - input.startedAt >= planned * CLOSING_SHARE * 60_000;
  return {
    calm: true,
    answering,
    hold: answering || !theirTurnEnded,
    closing: late || offered,
  };
}
