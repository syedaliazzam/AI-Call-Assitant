/**
 * Tests src/core/compass/state.ts (ADR-0165): goals forward and corrections back, Undo's lock, Used, Skip, the 10 s a
 * question stays, facts by name with their cap, saving without quotes, and "Continue".
 */
import { COMPASS_LIMITS, type CompassGoal, type CompassGoalChange } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import {
  applyFacts,
  applyGoalChanges,
  ASK_MIN_SHOWN_MS,
  clearAnsweredAsk,
  continueCompassState,
  emptyCompassState,
  goalProgress,
  markAsk,
  savableState,
  showAsk,
  UNDO_LOCK_MS,
  undoGoal,
} from '@/core/compass/state';

const GOALS: CompassGoal[] = [
  { id: 'budget', label: 'Budget', kind: 'learn', priority: 0 },
  { id: 'support', label: 'Support hours', kind: 'say', priority: 0 },
];
const NOW = 1_000_000;

/**
 * A goal change.
 *
 * @param status     The new status.
 * @param correction Whether it is a correction.
 * @returns The change.
 */
const change = (status: CompassGoalChange['status'], correction = false): CompassGoalChange => ({
  id: 'budget',
  status,
  correction,
  evidence: [{ lineId: 'u1', quote: 'forty' }],
  note: 'about forty',
});

const ASK = {
  text: 'What is the budget?',
  goalId: 'budget',
  why: '',
  confidence: 0.9,
  alternatives: ['How much?'],
};

describe('goals', () => {
  it('move forward, and the points not made follow', () => {
    const start = emptyCompassState('c', GOALS);
    const partial = applyGoalChanges(start, [change('partial')], NOW);
    expect(partial.changed).toBe(1);
    const done = applyGoalChanges(partial.state, [change('achieved')], NOW).state;
    expect(goalProgress(done)).toEqual({ done: 1, total: 2 });
    const said = applyGoalChanges(done, [{ ...change('achieved'), id: 'support' }], NOW).state;
    expect(said.pointsNotMade).toEqual([]);
  });

  it('go back only on an explicit correction', () => {
    const done = applyGoalChanges(emptyCompassState('c', GOALS), [change('achieved')], NOW).state;
    expect(applyGoalChanges(done, [change('partial')], NOW).state).toBe(done);
    const back = applyGoalChanges(done, [change('missing', true)], NOW).state;
    expect(back.goals[0]!.status).toBe('missing');
  });

  it('do not move for two minutes after Undo', () => {
    const done = applyGoalChanges(emptyCompassState('c', GOALS), [change('achieved')], NOW).state;
    const undone = undoGoal(done, 'budget', 'learn', NOW);
    expect(undone.goals[0]).toMatchObject({ status: 'missing', evidence: [] });
    expect(
      applyGoalChanges(undone, [change('achieved')], NOW + UNDO_LOCK_MS - 1).state.goals[0]!.status,
    ).toBe('missing');
    expect(
      applyGoalChanges(undone, [change('achieved')], NOW + UNDO_LOCK_MS).state.goals[0]!.status,
    ).toBe('achieved');
    expect(undoGoal(done, 'ghost', 'learn', NOW)).toBe(done);
  });

  it('a point that is undone is not made again', () => {
    const said = applyGoalChanges(
      emptyCompassState('c', GOALS),
      [{ ...change('achieved'), id: 'support' }],
      NOW,
    ).state;
    expect(undoGoal(said, 'support', 'say', NOW).pointsNotMade).toEqual(['support']);
  });
});

describe('facts', () => {
  it('a newer one replaces the one of the same name, and the oldest go over the cap', () => {
    const fact = (key: string, value: string) => ({
      key,
      value,
      evidence: { lineId: 'u1', quote: value },
    });
    let state = applyFacts(emptyCompassState('c', GOALS), [fact('Budget', '40')], NOW);
    state = applyFacts(state, [fact('budget', '50')], NOW + 1);
    expect(state.facts.map((one) => one.value)).toEqual(['50']);
    state = applyFacts(
      state,
      Array.from({ length: 45 }, (_, i) => fact(`k${i}`, String(i))),
      NOW + 2,
    );
    expect(state.facts).toHaveLength(COMPASS_LIMITS.facts);
    expect(state.facts.at(-1)!.key).toBe('k44');
  });
});

describe('the question', () => {
  it('stays 10 s before another replaces it', () => {
    const first = showAsk(emptyCompassState('c', GOALS), ASK, NOW);
    expect(first.outcome).toBe('shown');
    const other = { ...ASK, text: 'Who decides?' };
    expect(showAsk(first.state, other, NOW + ASK_MIN_SHOWN_MS - 1).outcome).toBe('early');
    expect(showAsk(first.state, ASK, NOW + 1).outcome).toBe('same');
    expect(showAsk(first.state, other, NOW + ASK_MIN_SHOWN_MS).outcome).toBe('shown');
  });

  it('leaves once its goal is achieved, not before it could be read', () => {
    const shown = showAsk(emptyCompassState('c', GOALS), ASK, NOW).state;
    const done = applyGoalChanges(shown, [change('achieved')], NOW).state;
    expect(clearAnsweredAsk(done, NOW + 5_000).askNext).not.toBeNull();
    expect(clearAnsweredAsk(done, NOW + ASK_MIN_SHOWN_MS).askNext).toBeNull();
  });

  it('Used and Skip take it off and say so in the log', () => {
    const shown = showAsk(emptyCompassState('c', GOALS), ASK, NOW).state;
    const used = markAsk(shown, 'used', NOW + 1, 'How much?');
    expect(used.askNext).toBeNull();
    expect(used.log.map((entry) => [entry.text, entry.status])).toEqual([
      [ASK.text, 'used'],
      ['How much?', 'used'],
    ]);
    const skipped = markAsk(shown, 'skipped', NOW + 1);
    expect(skipped.log).toEqual([
      { text: ASK.text, goalId: 'budget', status: 'skipped', at: NOW + 1 },
    ]);
    expect(markAsk(skipped, 'used', NOW)).toBe(skipped);
  });
});

describe('saving and continuing', () => {
  const full = applyFacts(
    applyGoalChanges(emptyCompassState('c', GOALS), [change('achieved')], NOW).state,
    [{ key: 'Budget', value: '40', evidence: { lineId: 'u1', quote: 'forty' } }],
    NOW,
  );

  it('keeps no spoken words when the transcript is not saved', () => {
    expect(JSON.stringify(savableState(full, false))).not.toContain('"quote":"forty"');
    expect(savableState(full, true)).toBe(full);
  });

  it('carries progress into a new call, without the old line ids', () => {
    const next = continueCompassState(full, 'new', [
      GOALS[0]!,
      { id: 'extra', label: 'Extra', kind: 'learn', priority: 1 },
    ]);
    expect(next.callId).toBe('new');
    expect(next.goals.map((goal) => goal.status)).toEqual(['achieved', 'missing']);
    expect(next.goals[0]!.evidence).toEqual([{ lineId: '', quote: 'forty' }]);
    expect(next.facts).toHaveLength(1);
    expect(next.lastLineId).toBe('');
  });
});
