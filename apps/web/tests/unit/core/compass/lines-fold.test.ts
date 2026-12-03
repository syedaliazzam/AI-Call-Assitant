/**
 * Tests src/core/compass/lines.ts (ADR-0175): a run's lines are capped (the newest new lines, the last turns, the
 * recheck window), a long line is cut to its newest words, older lines fold into a short note that rides with the
 * summary within its limit, and in practice the assistant's answers are the other side ("them") for every check.
 */
import { describe, expect, it } from 'vitest';
import { COMPASS_LIMITS } from '@kite/shared';
import {
  FOLD_CHARS,
  FOLD_LABEL,
  foldLines,
  lastTurns,
  LIVE_LINE_CHARS,
  LIVE_SEND_LINES,
  newLines,
  RECHECK_SEND_LINES,
  recheckWindow,
  settledLines,
  summaryWithFold,
  wireLine,
  type SettledLine,
} from '@/core/compass/lines';
import { checkGoalChanges, sentLines } from '@/core/compass/validate';
import { goal } from './helpers';

const START = 1_000_000;

/**
 * A settled line.
 *
 * @param id      Its id.
 * @param speaker Who spoke.
 * @param text    Its words.
 * @param at      Seconds since the start.
 * @returns The line.
 */
const settled = (id: string, speaker: 'you' | 'them', text: string, at = 0): SettledLine => ({
  id,
  speaker,
  text,
  at,
  tStart: START + at * 1_000,
  tEnd: START + at * 1_000,
});

/** Twenty lines, a second apart. */
const many = Array.from({ length: 20 }, (_, index) =>
  settled(`u${index + 1}`, index % 2 === 0 ? 'them' : 'you', `line ${index + 1} words`, index),
);

describe('the size of a run', () => {
  it('sends the newest lines only; the older new ones are returned to fold', () => {
    const picked = newLines(many, new Map());
    expect(picked.lines.map((one) => one.id)).toEqual(
      many.slice(-LIVE_SEND_LINES).map((one) => one.id),
    );
    expect(picked.older.map((one) => one.id)).toEqual(
      many.slice(0, -LIVE_SEND_LINES).map((one) => one.id),
    );
    expect(picked.words).toBe(60);
    expect(newLines(many, new Map(), 4).lines).toHaveLength(4);
  });

  it('sends a backlog of any size as the same few lines', () => {
    // What a failed run used to leave: everything unsent. The request never grows with it.
    const backlog = Array.from({ length: 200 }, (_, index) =>
      settled(`b${index}`, 'you', 'words here', index),
    );
    expect(newLines(backlog, new Map()).lines).toHaveLength(LIVE_SEND_LINES);
  });

  it('gives at most four lines of the last turns, and a capped recheck window', () => {
    const fresh = many.slice(-2);
    expect(lastTurns(many, fresh)).toHaveLength(2);
    const sameSide = Array.from({ length: 30 }, (_, index) =>
      settled(`s${index}`, 'them', 'x', index),
    );
    expect(lastTurns(sameSide, sameSide.slice(-1))).toHaveLength(4);
    const long = Array.from({ length: 100 }, (_, index) =>
      settled(`r${index}`, 'them', 'x', index),
    );
    expect(recheckWindow(long, START + 100_000)).toHaveLength(RECHECK_SEND_LINES);
  });

  it('cuts a long line to its newest words, so a quote is checked against what was sent', () => {
    const text = `${'early words '.repeat(100)}and the budget is forty thousand`;
    const wire = wireLine(settled('a:1', 'them', text));
    expect(wire.text.length).toBeLessThanOrEqual(LIVE_LINE_CHARS);
    expect(wire.text.startsWith('…')).toBe(true);
    expect(wire.text.endsWith('the budget is forty thousand')).toBe(true);
    expect(wireLine(settled('u1', 'you', 'short')).text).toBe('short');
  });
});

describe('folding lines into the summary', () => {
  it('keeps each line as its speaker and first words', () => {
    const note = foldLines('', [
      settled(
        'u1',
        'them',
        'one two three four five six seven eight nine ten eleven twelve thirteen',
      ),
      settled('u2', 'you', 'Sure.'),
    ]);
    expect(note).toBe(
      'Them: one two three four five six seven eight nine ten eleven twelve… | You: Sure.',
    );
    expect(foldLines(note, [])).toBe(note);
  });

  it('never grows past its limit: the oldest parts go', () => {
    let note = '';
    for (let index = 0; index < 100; index += 1) {
      note = foldLines(note, [
        settled(`u${index}`, 'you', `line ${index} has a handful of words in it`),
      ]);
    }
    expect(note.length).toBeLessThanOrEqual(FOLD_CHARS);
    expect(note).toContain('line 99 has');
    expect(note).not.toContain('line 0 has');
  });

  it('rides with the summary within the summary limit', () => {
    expect(summaryWithFold('So far: pricing.', '')).toBe('So far: pricing.');
    const both = summaryWithFold('So far: pricing.', 'You: hello');
    expect(both).toBe(`So far: pricing.\n${FOLD_LABEL} You: hello`);
    const big = summaryWithFold('s'.repeat(COMPASS_LIMITS.summary), 'x'.repeat(FOLD_CHARS));
    expect(big.length).toBeLessThanOrEqual(COMPASS_LIMITS.summary);
    expect(big.endsWith('x'.repeat(FOLD_CHARS))).toBe(true);
    expect(summaryWithFold('', 'You: hi')).toBe(`${FOLD_LABEL} You: hi`);
  });
});

describe('practice: the assistant is the other side', () => {
  it('labels its answers "them" before any check, so a goal by them ticks from them', () => {
    const lines = settledLines([], {
      now: START + 10_000,
      startedAt: START,
      onDevice: false,
      answers: [{ id: 'x', text: 'Our budget is about forty thousand.', at: START + 2_000 }],
    });
    expect(lines[0]).toMatchObject({ speaker: 'them', who: 'Them (assistant)' });
    const known = sentLines(lines.map(wireLine));
    const budget = goal('budget', 'Budget');
    const drops: Record<string, number> = {};
    const changes = checkGoalChanges(
      [
        {
          id: 'budget',
          status: 'achieved',
          correction: false,
          evidence: [{ lineId: 'a:x', quote: 'about forty thousand' }],
          note: '',
          answer: '',
        },
      ],
      [budget],
      known,
      drops,
    );
    expect(changes).toHaveLength(1);
    expect(drops.side).toBeUndefined();
  });
});
