/**
 * Tests the "Still missing" line (ADR-0176): stillMissingOf() in src/core/compass/panel.ts (the open must-haves in the
 * plan's order, closing goals first when the meeting is closing or short of time, what is still unclear for a goal only
 * partly answered, the "Nice to have" ones counted) and progressStrip() in src/features/compass/CompassCard.tsx (ADR-0177:
 * the count, the top two open must-haves, the minutes left, amber when time is short). Invented content only.
 */
import type { CompassGoalState } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { stillMissingOf } from '@/core/compass/panel';
import { progressStrip } from '@/features/compass/CompassCard';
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
      progressStrip({
        ...fields,
        done: 1,
        total: 4,
        missing: [],
        minutesUsed: 5,
        plannedMinutes: 30,
      }),
    ).toEqual({
      count: '1/4',
      missing: 'Missing: Budget, Who decides',
      time: '25 min left',
      tight: false,
    });
  });

  it('puts the closing goals first when the meeting is closing, or when the open must-haves need more time than is left', () => {
    const closing = stillMissingOf(OPEN, states(), PLAN, { minutesUsed: 10, closing: true });
    expect(closing.stillMissing![0]!.title).toBe('Next step');
    expect(closing.tight).toBe(false);
    const tight = stillMissingOf(OPEN, states(), PLAN, { minutesUsed: 25, closing: false });
    expect(tight).toMatchObject({ tight: true });
    expect(tight.stillMissing![0]!.title).toBe('Next step');
    expect(
      progressStrip({
        ...tight,
        done: 0,
        total: 4,
        missing: [],
        minutesUsed: 25,
        plannedMinutes: 30,
      }),
    ).toEqual({
      count: '0/4',
      missing: 'Missing: Next step, Need and pain',
      time: '5 min left',
      tight: true,
    });
  });

  it('says when every must-have is covered, and works for a window of an older version', () => {
    const done = stillMissingOf([], states(), PLAN, { minutesUsed: 12, closing: false });
    const strip = { done: 4, total: 4, minutesUsed: 12 };
    expect(progressStrip({ ...done, ...strip, missing: [], plannedMinutes: 30 }).missing).toBe(
      'All must-haves covered',
    );
    // A window of an older version: the plan's order, and minutes used without a planned length.
    expect(
      progressStrip({ ...strip, done: 2, missing: ['Budget', 'Who decides', 'Next step'] }),
    ).toEqual({
      count: '2/4',
      missing: 'Missing: Budget, Who decides',
      time: '12 min',
      tight: false,
    });
  });
});
