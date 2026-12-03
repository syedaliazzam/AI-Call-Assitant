/**
 * File: apps/web/src/core/compass/lines.ts
 * Purpose: What Compass reads of the live transcript (ADR-0165): settled lines only, which of them are new, how many
 *          new words they hold, the last turns again for context, and the recheck window. In practice (nobody but
 *          the user is heard) the assistant's answers stand in for the other side, labelled "them".
 *          ADR-0175: a run stays small: at most the newest LIVE_SEND_LINES new lines, each cut to LIVE_LINE_CHARS, with
 *          at most RECENT_SEND_LINES lines of the last turns; older new lines (and the lines of a failed run) are folded
 *          into a short note sent with the running summary instead of being sent again.
 * Used by: src/features/live/useCompass.ts
 * Depends on: src/core/transcript/transcript.ts (types), src/core/transcript/voices.ts (who spoke),
 *             src/core/transcript/practice.ts, @kite/shared
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md, ADR-0175
 *
 * Read only: nothing here changes the transcript. Text is never logged.
 */
import { COMPASS_LIMITS, type CompassLine } from '@kite/shared';
import type { Utterance } from '../transcript/transcript';
import { heardOnlyUser } from '../transcript/practice';
import { whoOf } from '../transcript/voices';

/** A finished line is settled this long after its last word (cloud transcription), ms. */
export const SETTLE_MS = 400;

/** The on-device engine rewrites its lines for a while, so they settle later, ms. */
export const SETTLE_ON_DEVICE_MS = 2_500;

/** How far back a time checkpoint looks again, ms. */
export const RECHECK_MS = 5 * 60_000;

/**
 * ADR-0175: the most new lines one run sends (the newest). In the developer's practice test a failed run's lines were
 * sent again with the next run's, so runs grew from 1 to 29 lines and every one of them timed out.
 */
export const LIVE_SEND_LINES = 8;

/** ADR-0175: after a slow or failed run, the next run sends at most this many new lines. */
export const SMALL_SEND_LINES = 4;

/** ADR-0175: the most lines of the last turns sent again for context. */
export const RECENT_SEND_LINES = 4;

/** ADR-0175: the most lines a time checkpoint sends again. */
export const RECHECK_SEND_LINES = 16;

/**
 * ADR-0175: the most characters of one line in a run. The assistant's answers (practice) can be 2,000 characters;
 * a quote is checked against the text that was sent, so a cut line is still checked honestly.
 */
export const LIVE_LINE_CHARS = 600;

/** ADR-0175: the most characters of the note that stands for lines folded into the summary. */
export const FOLD_CHARS = 500;

/** ADR-0175: the words of one folded line kept in the note. */
const FOLD_WORDS = 12;

/** ADR-0175: the label of the folded lines in the summary sent with a run. */
export const FOLD_LABEL = 'Not read line by line (fold into the summary):';

/** ADR-0175: the label of the assistant's answers in practice: they are the other side. */
export const PRACTICE_THEM_LABEL = 'Them (assistant)';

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
      // ADR-0175: the other side, for every check ("by: them" goals tick from these lines).
      speaker: 'them',
      who: PRACTICE_THEM_LABEL,
      text: answerLine(answer.text),
      at: at(answer.at),
      tStart: answer.at,
      tEnd: answer.at,
    }));
  return [...spoken, ...answers].sort((a, b) => a.tStart - b.tStart);
}

/** What is new since the last run. */
export interface NewLines {
  /** Lines not sent yet, or sent with fewer words (the newest `cap`). */
  lines: SettledLine[];
  /** ADR-0175: the new lines before those, oldest first: folded into the summary note, never sent whole. */
  older: SettledLine[];
  /** How many words in all of them were not sent before. */
  words: number;
}

/**
 * The lines that are new, or grew, since they were last sent.
 *
 * @param settled The settled lines.
 * @param sent    What was sent (or folded), by line id.
 * @param cap     ADR-0175: the most lines to send (the newest); the rest are `older`.
 * @returns See NewLines.
 * Called from: core/compass/loop.ts; tests
 */
export function newLines(
  settled: readonly SettledLine[],
  sent: ReadonlyMap<string, string>,
  cap: number = LIVE_SEND_LINES,
): NewLines {
  const fresh = settled.filter((line) => sent.get(line.id) !== line.text);
  const words = fresh.reduce(
    (total, line) => total + Math.max(0, wordCount(line.text) - wordCount(sent.get(line.id) ?? '')),
    0,
  );
  const keep = Math.max(1, cap);
  return { lines: fresh.slice(-keep), older: fresh.slice(0, -keep), words };
}

/**
 * ADR-0175: adds lines to the note that stands for lines not sent one by one (older new lines, a failed run's lines):
 * each as its speaker and its first words, the newest kept when the note is full.
 *
 * @param note  The note so far ('' for none).
 * @param lines The lines to fold in, oldest first.
 * @returns The note, at most FOLD_CHARS characters.
 * Called from: core/compass/loop.ts; tests
 */
export function foldLines(note: string, lines: readonly SettledLine[]): string {
  if (lines.length === 0) return note;
  const parts = lines.map((line) => {
    const words = line.text.split(/\s+/).filter(Boolean);
    const gist = words.slice(0, FOLD_WORDS).join(' ') + (words.length > FOLD_WORDS ? '…' : '');
    const who = line.speaker === 'you' ? 'You' : (line.who ?? 'Them');
    return `${who}: ${gist}`;
  });
  let text = [note, ...parts].filter(Boolean).join(' | ');
  // Full: the oldest parts go first, whole.
  while (text.length > FOLD_CHARS && text.includes(' | ')) {
    text = text.slice(text.indexOf(' | ') + 3);
  }
  return text.slice(-FOLD_CHARS);
}

/**
 * ADR-0175: the running summary a run sends: the model's summary, then the folded note, together within the summary's
 * limit (the summary is cut first, from its start, as the note is newer).
 *
 * @param summary The model's running summary.
 * @param note    The folded note ('' for none).
 * @returns The text for the state's summary.
 * Called from: core/compass/loop.ts; tests
 */
export function summaryWithFold(summary: string, note: string): string {
  if (note === '') return summary;
  const tail = `${FOLD_LABEL} ${note}`;
  const room = COMPASS_LIMITS.summary - tail.length - 1;
  const head = summary.length > room ? summary.slice(summary.length - Math.max(0, room)) : summary;
  return (head.trim() === '' ? tail : `${head.trim()}\n${tail}`).slice(0, COMPASS_LIMITS.summary);
}

/**
 * The last two turns before the new lines (one speaker's consecutive lines are a turn).
 *
 * @param settled The settled lines.
 * @param fresh   The new lines.
 * @param most    ADR-0175: the most lines (the newest); RECENT_SEND_LINES by default.
 * @returns At most `most` lines, oldest first.
 * Called from: core/compass/loop.ts; tests
 */
export function lastTurns(
  settled: readonly SettledLine[],
  fresh: readonly SettledLine[],
  most: number = RECENT_SEND_LINES,
): SettledLine[] {
  const newIds = new Set(fresh.map((line) => line.id));
  const before = settled.filter((line) => !newIds.has(line.id));
  const turns: SettledLine[] = [];
  let changes = 0;
  for (let i = before.length - 1; i >= 0 && turns.length < most; i -= 1) {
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
 * @returns At most RECHECK_SEND_LINES lines (ADR-0175; the newest).
 * Called from: core/compass/loop.ts; tests
 */
export function recheckWindow(settled: readonly SettledLine[], now: number): SettledLine[] {
  return settled.filter((line) => line.tEnd >= now - RECHECK_MS).slice(-RECHECK_SEND_LINES);
}

/**
 * A line as a request carries it.
 *
 * @param line A settled line.
 * @returns Its wire fields, its words cut to LIVE_LINE_CHARS (ADR-0175: the newest words of a long line are kept, as
 *          its end is what the next question builds on).
 * Called from: core/compass/loop.ts; tests
 */
export function wireLine(line: SettledLine): CompassLine {
  const text =
    line.text.length > LIVE_LINE_CHARS
      ? `…${line.text.slice(line.text.length - LIVE_LINE_CHARS + 1).trimStart()}`
      : line.text;
  return {
    id: line.id,
    speaker: line.speaker,
    ...(line.who ? { who: line.who } : {}),
    text,
    at: line.at,
  };
}

/**
 * Whether nobody but the user has been heard: a conversation with the assistant on one's own.
 *
 * @param lines The transcript's lines.
 * @returns True while the other side's finished lines hold only a few stray words (ADR-0175: before, one finished
 *          line of theirs, even a single invented word, ended practice for the rest of the call).
 * Called from: core/compass/loop.ts; tests
 */
export function isPractice(
  lines: readonly Pick<Utterance, 'speaker' | 'final' | 'text'>[],
): boolean {
  return heardOnlyUser(lines);
}
