/**
 * File: apps/web/tests/eval/groups/pressContext.ts
 * Purpose: Builds a key press's window for the evaluations the way the page builds it (15 Dec 2026, phase 0 of
 *          docs/investigations/2026-12-15-live-answer-quality.md): the scenario's lines become transcript lines on
 *          the capture clock, core/answer/newestQuestion.ts pressWindow() picks what was said since the last
 *          answer, and core/answer/context.ts toPressContext() turns it into the request's press context with the
 *          call's start (so press.recent is sent, as production sends it since ADR-0157).
 * Used by: tests/eval/groups/press.ts, tests/eval/groups/no-context.ts, scripts/eval-no-context.ts
 * Depends on: src/core/answer/newestQuestion.ts, src/core/answer/context.ts, src/core/transcript/transcript.ts
 * Architecture: docs/testing/answer-eval.md ("Key-press group", "No-context group"); ADR-0133, ADR-0157
 *
 * Every scenario line is invented. Nothing here sends a request or logs text.
 */
import type { CallLine, PressContext } from '@kite/shared';
import { toPressContext } from '@/core/answer/context';
import { pressWindow, type PressWindow } from '@/core/answer/newestQuestion';
import type { Utterance } from '@/core/transcript/transcript';

/** When an evaluation's call starts (Unix ms); scenario times are seconds after it. */
export const EVAL_CALL_START = 1_800_000_000_000;

/** Seconds of speech per word, for a line that gives no end (about 150 words a minute). */
const SECONDS_PER_WORD = 0.4;

/** One line of a scenario, on the call's clock. */
export interface TimedLine extends CallLine {
  /** When the line ended, seconds after the call started (default: from its word count). */
  end?: number;
  /**
   * ADR-0138: which of the other side's voices said it (1, 2, 3… as speaker labels number them), when the
   * scenario has several people on the other side.
   */
  voice?: number;
  /** True for words still being spoken (grey) at the press. */
  grey?: boolean;
}

/**
 * When a line ends, seconds after the call started.
 *
 * @param line The line.
 * @returns Its end (at least one second after its start).
 * Called from: asUtterances(), pressAt()
 */
export function lineEnd(line: TimedLine): number {
  if (line.end !== undefined) return line.end;
  const words = line.text.split(/\s+/).filter(Boolean).length;
  return line.at + Math.max(1, Math.round(words * SECONDS_PER_WORD));
}

/**
 * The scenario's lines as transcript lines (ids l0, l1, … in order).
 *
 * @param lines The scenario's lines, oldest first.
 * @returns The transcript lines, on the capture clock.
 * Called from: pressContextFor(); scripts/eval-no-context.ts
 */
export function asUtterances(lines: readonly TimedLine[]): Utterance[] {
  return lines.map((line, index) => ({
    id: `l${index}`,
    speaker: line.speaker,
    text: line.text,
    tStart: EVAL_CALL_START + Math.round(line.at * 1_000),
    tEnd: EVAL_CALL_START + Math.round(lineEnd(line) * 1_000),
    final: line.grey !== true,
    ...(line.voice !== undefined ? { voice: line.voice } : {}),
  }));
}

/**
 * When the user presses the key: half a second after the last line ends (seconds after the call started).
 *
 * @param lines The scenario's lines, oldest first.
 * @returns The press time.
 * Called from: pressContextFor(); scripts/eval-no-context.ts
 */
export function pressAt(lines: readonly TimedLine[]): number {
  return Math.max(0, ...lines.map(lineEnd)) + 0.5;
}

/**
 * The press window and the press context a key press sends for these lines, with no answer before it.
 *
 * @param lines The scenario's lines, oldest first.
 * @returns The window (for the card's question) and the request's press context.
 * Called from: tests/eval/groups/press.ts
 */
export function pressContextFor(lines: readonly TimedLine[]): {
  window: PressWindow;
  press: PressContext;
} {
  const window = pressWindow(
    asUtterances(lines),
    null,
    EVAL_CALL_START + Math.round(pressAt(lines) * 1_000),
  );
  return { window, press: toPressContext(window, undefined, EVAL_CALL_START) };
}
