/**
 * File: apps/web/src/core/compass/lines.ts
 * Purpose: What Compass reads of the live transcript (ADR-0165): settled lines only, which of them are new, how many
 *          new words they hold, the last turns again for context, and the recheck window. In practice (nobody but
 *          the user is heard) the assistant's answers stand in for the other side.
 * Used by: src/features/live/useCompass.ts
 * Depends on: src/core/transcript/transcript.ts (types), src/core/transcript/voices.ts (who spoke), @kite/shared
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md
 *
 * Read only: nothing here changes the transcript. Text is never logged.
 */
import { COMPASS_LIMITS, type CompassLine } from '@kite/shared';
import type { Utterance } from '../transcript/transcript';
import { whoOf } from '../transcript/voices';

/** A finished line is settled this long after its last word (cloud transcription), ms. */
export const SETTLE_MS = 400;

/** The on-device engine rewrites its lines for a while, so they settle later, ms. */
export const SETTLE_ON_DEVICE_MS = 2_500;

/** How far back a time checkpoint looks again, ms. */
export const RECHECK_MS = 5 * 60_000;

/** A finished answer of the assistant, for practice. */
export interface AssistantAnswer {
  /** Its id. */
  id: string;
  /** Its text. Never logged. */
  text: string;
  /** When it was asked (Unix ms). */
  at: number;
}

/** A settled line. */
export interface SettledLine extends CompassLine {
  /** When it started (Unix ms). */
  tStart: number;
  /** When its last word changed (Unix ms). */
  tEnd: number;
}

/**
 * An assistant answer as a line of the conversation: on one line, without the marks that only lay it out, so a quote of
 * its words is found in it (practice).
 *
 * @param text The answer.
 * @returns The line.
 * Called from: settledLines(), core/compass/afterCall.ts; tests
 */
export function answerLine(text: string): string {
  return text
    .replace(/\*\*|__|`/g, '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, COMPASS_LIMITS.lineChars);
}

/**
 * The number of words in a text.
 *
 * @param text The text.
 * @returns The count.
 * Called from: newLines(); tests
 */
export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * The settled lines of a call, oldest first.
 *
 * @param lines              The transcript's visible lines.
 * @param options.now        The clock (Unix ms).
 * @param options.startedAt  When the call connected (Unix ms).
 * @param options.onDevice   The on-device engine writes them.
 * @param options.voiceNames The names given to the other side's voices.
 * @param options.answers    The assistant's finished answers, in practice (none otherwise).
 * @returns The lines.
 * Called from: features/live/useCompass.ts; tests
 */
export function settledLines(
  lines: readonly Utterance[],
  options: {
    /** The clock (Unix ms). */
    now: number;
    /** When the call connected (Unix ms). */
    startedAt: number;
    /** The on-device engine writes them. */
    onDevice: boolean;
    /** The names given to the other side's voices. */
    voiceNames?: Readonly<Record<string, string>>;
    /** The assistant's finished answers, in practice. */
    answers?: readonly AssistantAnswer[];
  },
): SettledLine[] {
  const wait = options.onDevice ? SETTLE_ON_DEVICE_MS : SETTLE_MS;
  const who = whoOf(lines, options.voiceNames);
  const at = (time: number) => Math.max(0, Math.floor((time - options.startedAt) / 1_000));
  const spoken = lines
    .filter(
      (line) =>
        line.final &&
        !line.gap &&
        !line.nonEnglish &&
        !line.refining &&
        line.text.trim() !== '' &&
        options.now - line.tEnd >= wait,
    )
    .map((line): SettledLine => {
      const name = line.speaker === 'them' ? who(line) : undefined;
      return {
        id: line.id,
        speaker: line.speaker,
        ...(name ? { who: name.slice(0, 60) } : {}),
        text: line.text.trim().slice(0, COMPASS_LIMITS.lineChars),
        at: at(line.tStart),
        tStart: line.tStart,
        tEnd: line.tEnd,
      };
    });
  const answers = (options.answers ?? [])
    .filter((answer) => answer.text.trim() !== '')
    .map((answer): SettledLine => ({
      id: `a:${answer.id}`,
      speaker: 'them',
      who: 'Assistant',
      text: answerLine(answer.text),
      at: at(answer.at),
      tStart: answer.at,
      tEnd: answer.at,
    }));
  return [...spoken, ...answers].sort((a, b) => a.tStart - b.tStart);
}

/** What is new since the last run. */
export interface NewLines {
  /** Lines not sent yet, or sent with fewer words (the newest COMPASS_LIMITS.liveLines). */
  lines: SettledLine[];
  /** How many words in them were not sent before. */
  words: number;
}

/**
 * The lines that are new, or grew, since they were last sent.
 *
 * @param settled The settled lines.
 * @param sent    What was sent, by line id.
 * @returns See NewLines.
 * Called from: features/live/useCompass.ts; tests
 */
export function newLines(
  settled: readonly SettledLine[],
  sent: ReadonlyMap<string, string>,
): NewLines {
  const fresh = settled.filter((line) => sent.get(line.id) !== line.text);
  const words = fresh.reduce(
    (total, line) => total + Math.max(0, wordCount(line.text) - wordCount(sent.get(line.id) ?? '')),
    0,
  );
  return { lines: fresh.slice(-COMPASS_LIMITS.liveLines), words };
}

/**
 * The last two turns before the new lines (one speaker's consecutive lines are a turn).
 *
 * @param settled The settled lines.
 * @param fresh   The new lines.
 * @returns At most 20 lines, oldest first.
 * Called from: features/live/useCompass.ts; tests
 */
export function lastTurns(
  settled: readonly SettledLine[],
  fresh: readonly SettledLine[],
): SettledLine[] {
  const newIds = new Set(fresh.map((line) => line.id));
  const before = settled.filter((line) => !newIds.has(line.id));
  const turns: SettledLine[] = [];
  let changes = 0;
  for (let i = before.length - 1; i >= 0 && turns.length < 20; i -= 1) {
    const line = before[i]!;
    if (turns.length > 0 && turns[0]!.speaker !== line.speaker) {
      changes += 1;
      if (changes === 2) break;
    }
    turns.unshift(line);
  }
  return turns;
}

/**
 * The lines of the last few minutes, for a time checkpoint.
 *
 * @param settled The settled lines.
 * @param now     The clock (Unix ms).
 * @returns At most COMPASS_LIMITS.recheckLines lines.
 * Called from: features/live/useCompass.ts; tests
 */
export function recheckWindow(settled: readonly SettledLine[], now: number): SettledLine[] {
  return settled
    .filter((line) => line.tEnd >= now - RECHECK_MS)
    .slice(-COMPASS_LIMITS.recheckLines);
}

/**
 * A line as a request carries it.
 *
 * @param line A settled line.
 * @returns Its wire fields.
 * Called from: features/live/useCompass.ts; tests
 */
export function wireLine(line: SettledLine): CompassLine {
  return {
    id: line.id,
    speaker: line.speaker,
    ...(line.who ? { who: line.who } : {}),
    text: line.text,
    at: line.at,
  };
}

/**
 * Whether nobody but the user has been heard: a conversation with the assistant on one's own.
 *
 * @param lines The transcript's lines.
 * @returns True while there is no finished line from the other side.
 * Called from: features/live/useCompass.ts; tests
 */
export function isPractice(lines: readonly Pick<Utterance, 'speaker' | 'final'>[]): boolean {
  return !lines.some((line) => line.speaker === 'them' && line.final);
}
