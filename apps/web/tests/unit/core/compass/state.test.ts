/**
 * Tests src/core/compass/state.ts (ADR-0165, ADR-0171): goals forward and corrections back, the lock after a manual tick
 * or untick, used, skipped and rotated questions, the 10 s a question stays, facts by name with their cap, goals found
 * in the call and the cap of ten, people in tracker mode, a changed plan, saving without quotes, and "Continue".
 */
import {
  activeGoals,
  COMPASS_LIMITS,
  type CompassGoal,
  type CompassGoalChange,
} from '@kite/shared';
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
  addDiscovery,
  applyPeople,
  callGoals,
  rotateAsk,
  tickGoal,
  UNDO_LOCK_MS,
  untickGoal,
  withPlanGoals,
} from '@/core/compass/state';
import { goal } from './helpers';

const GOALS: CompassGoal[] = [
  goal('budget', 'Budget', { priority: 0 }),
  goal('support', 'Support hours', { kind: 'say', priority: 1 }),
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
  answer: '',
});

const ASK = {
  text: 'What is the budget?',
  goalId: 'budget',
  why: '',
  confidence: 0.9,
  alternatives: [{ text: 'How much?', goalId: 'budget', why: '' }],
};

describe('goals', () => {
  it('move forward, and the points not made follow', () => {
    const start = emptyCompassState('c', GOALS);
    const partial = applyGoalChanges(start, [change('partial')], NOW);
    expect(partial.changed).toBe(1);
    const done = applyGoalChanges(partial.state, [change('achieved')], NOW).state;
    expect(goalProgress(done, GOALS)).toEqual({ done: 1, total: 2 });
    const said = applyGoalChanges(done, [{ ...change('achieved'), id: 'support' }], NOW).state;
    expect(said.pointsNotMade).toEqual([]);
  });

  it('go back only on an explicit correction', () => {
    const done = applyGoalChanges(emptyCompassState('c', GOALS), [change('achieved')], NOW).state;
    expect(applyGoalChanges(done, [change('partial')], NOW).state).toBe(done);
    const back = applyGoalChanges(done, [change('missing', true)], NOW).state;
    expect(back.goals[0]!.status).toBe('missing');
  });

  it('keep the captured answer, and a newer one replaces it', () => {
    const start = emptyCompassState('c', GOALS);
    const one = applyGoalChanges(start, [{ ...change('achieved'), answer: '~$20k' }], NOW).state;
    expect(one.goals[0]!.answer).toBe('~$20k');
    const two = applyGoalChanges(one, [{ ...change('achieved'), answer: '$25k max' }], NOW).state;
    expect(two.goals[0]).toMatchObject({ status: 'achieved', answer: '$25k max' });
  });

  it('a manual tick counts at once, and is not taken back for two minutes', () => {
    const ticked = tickGoal(emptyCompassState('c', GOALS), 'budget', NOW);
    expect(ticked.goals[0]).toMatchObject({ status: 'achieved', manual: true });
    expect(
      applyGoalChanges(ticked, [change('missing', true)], NOW + 1).state.goals[0]!.status,
    ).toBe('achieved');
    expect(tickGoal(ticked, 'ghost', NOW)).toBe(ticked);
  });

  it('do not move for two minutes after a manual untick', () => {
    const done = applyGoalChanges(emptyCompassState('c', GOALS), [change('achieved')], NOW).state;
    const undone = untickGoal(done, 'budget', 'learn', NOW);
    expect(undone.goals[0]).toMatchObject({ status: 'missing', evidence: [] });
    expect(
      applyGoalChanges(undone, [change('achieved')], NOW + UNDO_LOCK_MS - 1).state.goals[0]!.status,
    ).toBe('missing');
    expect(
      applyGoalChanges(undone, [change('achieved')], NOW + UNDO_LOCK_MS).state.goals[0]!.status,
    ).toBe('achieved');
    expect(untickGoal(done, 'ghost', 'learn', NOW)).toBe(done);
  });

  it('a point that is undone is not made again', () => {
    const said = applyGoalChanges(
      emptyCompassState('c', GOALS),
      [{ ...change('achieved'), id: 'support' }],
      NOW,
    ).state;
    expect(untickGoal(said, 'support', 'say', NOW).pointsNotMade).toEqual(['support']);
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
    const other = { ...ASK, text: 'Who decides?', goalId: 'decision' };
    expect(showAsk(first.state, other, NOW + ASK_MIN_SHOWN_MS - 1).outcome).toBe('early');
    expect(showAsk(first.state, ASK, NOW + 1).outcome).toBe('same');
    expect(showAsk(first.state, other, NOW + ASK_MIN_SHOWN_MS).outcome).toBe('shown');
  });

  it('ADR-0176: in other words for the same goal, changes in place without a new line in the log', () => {
    const first = showAsk(emptyCompassState('c', GOALS), ASK, NOW);
    const reworded = { ...ASK, text: 'What range would work for the pilot?' };
    expect(showAsk(first.state, reworded, NOW + 1).outcome).toBe('early');
    const later = showAsk(first.state, reworded, NOW + ASK_MIN_SHOWN_MS);
    expect(later.outcome).toBe('reworded');
    expect(later.state.askNext).toMatchObject({ text: reworded.text, shownAt: NOW });
    expect(later.state.log).toEqual(first.state.log);
  });

  it('leaves once its goal is achieved, not before it could be read', () => {
    const shown = showAsk(emptyCompassState('c', GOALS), ASK, NOW).state;
    const done = applyGoalChanges(shown, [change('achieved')], NOW).state;
    expect(clearAnsweredAsk(done, NOW + 5_000).askNext).not.toBeNull();
    expect(clearAnsweredAsk(done, NOW + ASK_MIN_SHOWN_MS).askNext).toBeNull();
  });

  it('asked, skipped and rotated take it off and say so in the log', () => {
    const shown = showAsk(emptyCompassState('c', GOALS), ASK, NOW).state;
    // Another of its questions was asked: the one on screen stays.
    const other = markAsk(shown, 'used', NOW + 1, 'How much?');
    expect(other.askNext).toMatchObject({ text: ASK.text, alternatives: [] });
    expect(other.log.map((entry) => [entry.text, entry.status])).toEqual([
      [ASK.text, 'shown'],
      ['How much?', 'used'],
    ]);
    const used = markAsk(shown, 'used', NOW + 1);
    expect(used.askNext).toBeNull();
    expect(used.log.map((entry) => entry.status)).toEqual(['used']);
    // The talk moved on: it may come back, so it is only 'shown'.
    const rotated = rotateAsk(shown, NOW + 2);
    expect(rotated.askNext).toBeNull();
    expect(rotated.log).toEqual([
      { text: ASK.text, goalId: 'budget', status: 'shown', at: NOW + 2 },
    ]);
    const skipped = markAsk(shown, 'skipped', NOW + 1);
    expect(skipped.log).toEqual([
      { text: ASK.text, goalId: 'budget', status: 'skipped', at: NOW + 1 },
    ]);
    expect(markAsk(skipped, 'used', NOW)).toBe(skipped);
  });
});

describe('goals found in the call', () => {
  const found = {
    title: 'Security review',
    doneWhen: 'They say what the security review needs.',
    question: 'What does your security review look like?',
    evidence: { lineId: 'u1', quote: 'a security review' },
  };
  const ten = Array.from({ length: 10 }, (_, index) =>
    goal(`g${index}`, `Goal ${index}`, { priority: index }),
  );

  it('are added as new, with their question, inside the ten: the least important open one moves', () => {
    const state = addDiscovery(emptyCompassState('c', ten), ten, found, NOW);
    const all = callGoals(ten, state);
    const active = activeGoals(all);
    expect(active).toHaveLength(COMPASS_LIMITS.activeGoals);
    expect(active.find((one) => one.isNew)).toMatchObject({
      title: 'Security review',
      kind: 'learn',
      questions: [found.question],
    });
    expect(all.filter((one) => one.nice).map((one) => one.id)).toEqual(['g9']);
  });

  it('never move a goal that is done, and stop at the call’s limit', () => {
    const done = tickGoal(emptyCompassState('c', ten), 'g9', NOW);
    let state = addDiscovery(done, ten, found, NOW);
    expect(state.demoted).toEqual(['g8']);
    for (let i = 0; i < 6; i += 1) {
      state = addDiscovery(state, ten, { ...found, title: `Found ${i}` }, NOW + i);
    }
    expect(state.added).toHaveLength(COMPASS_LIMITS.discovered);
  });
});

describe('people (tracker mode)', () => {
  const evidence = { lineId: 'u1', quote: 'words' };

  it('keep an update given, take a newer blocker, and fill in an action’s owner or date', () => {
    const start = emptyCompassState('c', GOALS);
    const one = applyPeople(start, [
      {
        name: 'Sam',
        update: true,
        blocker: '',
        evidence,
        actions: [{ text: 'Fix the login test', owner: '', due: '', evidence }],
      },
    ]);
    const two = applyPeople(one, [
      {
        name: 'sam',
        update: false,
        blocker: 'Waiting for access',
        evidence,
        actions: [{ text: 'fix the login test', owner: 'Sam', due: 'Friday', evidence }],
      },
    ]);
    expect(two.people).toHaveLength(1);
    expect(two.people[0]).toMatchObject({
      name: 'Sam',
      update: true,
      blocker: 'Waiting for access',
      actions: [{ owner: 'Sam', due: 'Friday' }],
    });
    expect(JSON.stringify(savableState(two, false))).not.toContain('"quote":"words"');
  });
});

describe('a plan changed in the call', () => {
  it('keeps the progress of the goals that stay', () => {
    const done = applyGoalChanges(emptyCompassState('c', GOALS), [change('achieved')], NOW).state;
    const next = withPlanGoals(done, [GOALS[0]!, goal('timeline', 'Timeline', { priority: 1 })]);
    expect(next.goals.map((one) => [one.id, one.status])).toEqual([
      ['budget', 'achieved'],
      ['timeline', 'missing'],
    ]);
    expect(next.pointsNotMade).toEqual([]);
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
      goal('extra', 'Extra', { priority: 1 }),
    ]);
    expect(next.callId).toBe('new');
    expect(next.goals.map((goal) => goal.status)).toEqual(['achieved', 'missing']);
    expect(next.goals[0]!.evidence).toEqual([{ lineId: '', quote: 'forty' }]);
    expect(next.facts).toHaveLength(1);
    expect(next.lastLineId).toBe('');
  });
});
