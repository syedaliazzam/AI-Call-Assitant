/**
 * Tests the "Still missing" line (ADR-0176): stillMissingOf() in src/core/compass/panel.ts (the open must-haves in the
 * plan's order, closing goals first when the meeting is closing or short of time, what is still unclear for a goal only
 * partly answered, the "Nice to have" ones counted) and stillMissingText() in src/features/compass/CompassCard.tsx (the
 * words, at most three names, the minutes left in amber when time is short). Invented content only.
 */
import type { CompassGoalState } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { stillMissingOf } from '@/core/compass/panel';
import { stillMissingText } from '@/features/compass/CompassCard';
import { goal, setup } from './helpers';

const GOALS = [
  goal('need', 'Need and pain', { priority: 0 }),
  goal('budget', 'Budget', { priority: 1 }),
  goal('decision', 'Who decides', { priority: 2 }),
  goal('next-step', 'Next step', { priority: 3, kind: 'agree' }),
  goal('tools', 'Current tools', { priority: 4, nice: true }),
];

/**
 * Where the goals stand.
 *
 * @param over Each goal's status and note.
 * @returns The states by id.
 */
const states = (over: Record<string, Partial<CompassGoalState>> = {}) =>
  new Map(
    GOALS.map((one) => [
      one.id,
      { id: one.id, status: 'missing', evidence: [], ...over[one.id] } as CompassGoalState,
    ]),
  );

const PLAN = setup(GOALS, {
  plannedMinutes: 30,
  playbook: { ...setup(GOALS).playbook!, closingGoalIds: ['next-step'] },
});
const OPEN = GOALS.filter((one) => !one.nice);

describe('Still missing (ADR-0176)', () => {
  it('names the open must-haves in the plan’s order, with what is unclear, and counts the nice-to-haves', () => {
    const fields = stillMissingOf(
      OPEN.slice(1),
      states({ budget: { status: 'partial', note: 'only Q1' } }),
      PLAN,
      {
        minutesUsed: 5,
        closing: false,
      },
    );
    expect(fields).toEqual({
      stillMissing: [
        { title: 'Budget', note: 'only Q1' },
        { title: 'Who decides', note: '' },
        { title: 'Next step', note: '' },
      ],
      niceOpen: 1,
      tight: false,
    });
    expect(
      stillMissingText({ ...fields, total: 4, minutesUsed: 5, plannedMinutes: 30 })!.text,
    ).toBe('Still missing: Budget (only Q1) · Who decides · Next step (+1 nice to have)');
  });

  it('puts the closing goals first when the meeting is closing, or when the open must-haves need more time than is left', () => {
    const closing = stillMissingOf(OPEN, states(), PLAN, { minutesUsed: 10, closing: true });
    expect(closing.stillMissing![0]!.title).toBe('Next step');
    expect(closing.tight).toBe(false);
    const tight = stillMissingOf(OPEN, states(), PLAN, { minutesUsed: 25, closing: false });
    expect(tight).toMatchObject({ tight: true });
    expect(tight.stillMissing![0]!.title).toBe('Next step');
    expect(stillMissingText({ ...tight, total: 4, minutesUsed: 25, plannedMinutes: 30 })).toEqual({
      text: '5 min left · 4 must-haves open: Next step, Need and pain, Budget +1',
      tight: true,
    });
  });

  it('says when every must-have is covered, and is absent for a window of an older version', () => {
    const done = stillMissingOf([], states(), PLAN, { minutesUsed: 12, closing: false });
    expect(stillMissingText({ ...done, total: 4, minutesUsed: 12, plannedMinutes: 30 })!.text).toBe(
      'Every must-have is covered (+1 nice to have)',
    );
    expect(stillMissingText({ total: 4, minutesUsed: 12, plannedMinutes: 30 })).toBeNull();
  });
});
