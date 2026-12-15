/**
 * Tests apps/web/tests/eval/groups/pressContext.ts and its use in tests/eval/groups/press.ts (15 Dec 2026, phase 0
 * of docs/investigations/2026-12-15-live-answer-quality.md): an evaluation's key press sends press.recent built
 * exactly as the page builds it (core/answer/newestQuestion.ts pressWindow(), then core/answer/context.ts
 * toPressContext() with the call's start). No Claude call is made.
 */
import { describe, expect, it } from 'vitest';
import { toPressContext } from '@/core/answer/context';
import { pressWindow } from '@/core/answer/newestQuestion';
import { PRESS_MEMORY_SCENARIOS } from '../../eval/groups/press';
import {
  asUtterances,
  EVAL_CALL_START,
  lineEnd,
  pressAt,
  pressContextFor,
  type TimedLine,
} from '../../eval/groups/pressContext';

/** A short invented call. */
const LINES: TimedLine[] = [
  { speaker: 'them', at: 10, text: 'Thanks for joining.' },
  { speaker: 'you', at: 13, text: 'Happy to be here.' },
  { speaker: 'them', at: 16, end: 20, text: 'What does onboarding look like?' },
];

describe('pressContextFor', () => {
  it('times lines on the call clock and presses half a second after the last one', () => {
    expect(lineEnd(LINES[0]!)).toBe(11);
    expect(pressAt(LINES)).toBe(20.5);
    const utterances = asUtterances(LINES);
    expect(utterances[2]).toMatchObject({
      id: 'l2',
      tStart: EVAL_CALL_START + 16_000,
      tEnd: EVAL_CALL_START + 20_000,
      final: true,
    });
  });

  it('sends what the page sends: toPressContext() of pressWindow(), with press.recent', () => {
    const { window, press } = pressContextFor(LINES);
    const expected = toPressContext(
      pressWindow(asUtterances(LINES), null, EVAL_CALL_START + 20_500),
      undefined,
      EVAL_CALL_START,
    );
    expect(press).toEqual(expected);
    expect(window.stretches.length).toBeGreaterThan(0);
    expect(press.recent?.map((line) => [line.speaker, line.at])).toEqual([
      ['them', 10],
      ['you', 13],
      ['them', 16],
    ]);
  });
});

describe('press group', () => {
  it('sends press.recent on every press scenario, ending with the question', () => {
    expect(PRESS_MEMORY_SCENARIOS.length).toBeGreaterThan(0);
    for (const scenario of PRESS_MEMORY_SCENARIOS) {
      const recent = scenario.press?.recent ?? [];
      expect(recent.length, scenario.id).toBeGreaterThan(0);
      expect(recent.at(-1)?.text, scenario.id).toContain(scenario.question.slice(-20).trim());
    }
  });
});
