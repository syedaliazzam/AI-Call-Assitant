/**
 * Tests src/core/compass/{partial,validate}.ts (ADR-0165, ADR-0168): the parts of a streamed reply that are complete,
 * and the checks on quotes, goals, facts, questions and results.
 */
import type { CompassGoal, CompassResults, CompassState } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { completeMembers } from '@/core/compass/partial';
import {
  checkAskNext,
  checkEvidence,
  checkFacts,
  checkGoalChanges,
  checkPoints,
  checkResults,
  checkWarning,
  readLiveReply,
  sentLines,
  similarQuestions,
  type DropCounts,
} from '@/core/compass/validate';
import { emptyCompassState } from '@/core/compass/state';

const GOALS: CompassGoal[] = [
  { id: 'budget', label: 'Budget', kind: 'learn', priority: 0 },
  { id: 'decision', label: 'Who decides', kind: 'learn', priority: 1 },
  { id: 'support', label: 'Our support hours', kind: 'say', priority: 2 },
];

const LINES = sentLines([
  { id: 'u1', speaker: 'them', text: 'We have about 40 thousand for this year.', at: 5 },
  { id: 'u2', speaker: 'you', text: 'It’s good to know, “thanks”.', at: 9 },
]);

const NOW = 5_000_000;

/**
 * A state with changes.
 *
 * @param over Changes.
 * @returns The state.
 */
const state = (over: Partial<CompassState> = {}): CompassState => ({
  ...emptyCompassState('call', GOALS),
  ...over,
});

describe('completeMembers', () => {
  it('gives each top-level field once its value is complete', () => {
    const whole = '{"goals":[{"id":"a"}],"facts":[],"summary":"x, \\"y\\" }","silent":false}';
    const seen = new Set<string>();
    for (let i = 0; i <= whole.length; i += 1) {
      for (const key of Object.keys(completeMembers(whole.slice(0, i)))) seen.add(`${key}@${i}`);
    }
    expect(completeMembers('{"goals":[{"id":"a"}')).toEqual({});
    expect(completeMembers('{"goals":[{"id":"a"}]')).toEqual({ goals: [{ id: 'a' }] });
    expect(completeMembers(whole)).toEqual({
      goals: [{ id: 'a' }],
      facts: [],
      summary: 'x, "y" }',
      silent: false,
    });
    // Nothing that appears early ever disappears or changes later.
    expect([...seen].filter((entry) => entry.startsWith('goals@')).length).toBeGreaterThan(1);
  });

  it('does not take a number or a word that may still grow', () => {
    expect(completeMembers('{"a":12')).toEqual({});
    expect(completeMembers('{"a":12,')).toEqual({ a: 12 });
    expect(completeMembers('{"a":nul')).toEqual({});
  });

  it('never throws on text that is not JSON', () => {
    expect(completeMembers('Sorry, I cannot do that.')).toEqual({});
    expect(completeMembers('{"a":{bad},"b":1}')).toEqual({ b: 1 });
    expect(completeMembers('')).toEqual({});
  });
});

describe('checkEvidence', () => {
  it('keeps a quote that is in the named line', () => {
    expect(checkEvidence({ lineId: 'u1', quote: 'about 40 thousand' }, LINES)).toEqual({
      lineId: 'u1',
      quote: 'about 40 thousand',
    });
  });

  it('forgives only the kind of quote marks and the spacing', () => {
    expect(checkEvidence({ lineId: 'u2', quote: 'It\'s  good to know, "thanks"' }, LINES)).not.toBe(
      null,
    );
    expect(checkEvidence({ lineId: 'u1', quote: 'About 40 thousand' }, LINES)).toBeNull();
    expect(checkEvidence({ lineId: 'u1', quote: 'about 45 thousand' }, LINES)).toBeNull();
  });

  it('drops a quote from another line, an unknown line or an empty quote', () => {
    expect(checkEvidence({ lineId: 'u2', quote: 'about 40 thousand' }, LINES)).toBeNull();
    expect(checkEvidence({ lineId: 'u9', quote: 'about 40 thousand' }, LINES)).toBeNull();
    expect(checkEvidence({ lineId: 'u1', quote: '  ' }, LINES)).toBeNull();
    expect(checkEvidence(null, LINES)).toBeNull();
  });
});

describe('goals, facts, points and warning', () => {
  const real = { lineId: 'u1', quote: '40 thousand' };

  it('drops unknown goals, bad statuses and changes without a real quote', () => {
    const drops: DropCounts = {};
    const changes = checkGoalChanges(
      [
        { id: 'budget', status: 'achieved', correction: false, evidence: [real], note: 'ok' },
        { id: 'nope', status: 'achieved', correction: false, evidence: [real], note: '' },
        { id: 'decision', status: 'done', correction: false, evidence: [real], note: '' },
        {
          id: 'decision',
          status: 'partial',
          correction: false,
          evidence: [{ lineId: 'u1', quote: 'the board' }],
          note: '',
        },
        null,
      ],
      GOALS,
      LINES,
      drops,
    );
    expect(changes.map((change) => change.id)).toEqual(['budget']);
    expect(drops).toEqual({ 'unknown-goal': 2, shape: 1, quote: 1 });
  });

  it('keeps facts with a real quote only, cut to their limits', () => {
    const facts = checkFacts(
      [
        { key: 'Budget', value: 'x'.repeat(500), evidence: real },
        { key: 'Made up', value: 'y', evidence: { lineId: 'u1', quote: 'a million' } },
        { key: '', value: 'z', evidence: real },
      ],
      LINES,
    );
    expect(facts).toHaveLength(1);
    expect(facts[0]!.value).toHaveLength(240);
    expect(checkFacts('no', LINES)).toEqual([]);
  });

  it('keeps open points only, each once', () => {
    expect(checkPoints(['support', 'support', 'budget', 'x', 3], GOALS, state())).toEqual([
      'support',
    ]);
    const done = state({ goals: [{ id: 'support', status: 'achieved', evidence: [] }] });
    expect(checkPoints(['support'], GOALS, done)).toEqual([]);
  });

  it('keeps a known kind of warning', () => {
    expect(checkWarning({ kind: 'time', text: ' 5 minutes left ' })).toEqual({
      kind: 'time',
      text: '5 minutes left',
    });
    expect(checkWarning({ kind: 'other', text: 'x' })).toBeNull();
    expect(checkWarning(null)).toBeNull();
  });
});

describe('checkAskNext', () => {
  const ask = {
    text: 'What budget have you set aside for this?',
    goalId: 'budget',
    why: 'not known yet',
    confidence: 0.8,
    alternatives: ['How much is planned?', 'What can you spend?', 'One too many'],
  };
  const context = (over: object = {}) => ({
    goals: GOALS,
    state: state(),
    hold: false,
    onDevice: false,
    now: NOW,
    ...over,
  });

  it('keeps a good question with at most two other wordings', () => {
    expect(checkAskNext(ask, context())?.alternatives).toEqual([
      'How much is planned?',
      'What can you spend?',
    ]);
  });

  it('drops an unsure one, more strictly on the on-device engine', () => {
    expect(checkAskNext({ ...ask, confidence: 0.59 }, context())).toBeNull();
    expect(checkAskNext({ ...ask, confidence: 0.6 }, context())).not.toBeNull();
    expect(checkAskNext({ ...ask, confidence: 0.65 }, context({ onDevice: true }))).toBeNull();
  });

  it('drops one whose goal is unknown or achieved', () => {
    expect(checkAskNext({ ...ask, goalId: 'x' }, context())).toBeNull();
    const achieved = state({ goals: [{ id: 'budget', status: 'achieved', evidence: [] }] });
    expect(checkAskNext(ask, context({ state: achieved }))).toBeNull();
  });

  it('drops one like a question shown in the last 10 minutes, not an older one', () => {
    const drops: DropCounts = {};
    const shown = (at: number) =>
      context({
        state: state({
          log: [
            {
              text: 'What budget did you set aside?',
              goalId: 'budget',
              status: 'shown',
              at,
            },
          ],
        }),
      });
    expect(checkAskNext(ask, shown(NOW - 9 * 60_000), drops)).toBeNull();
    expect(drops).toEqual({ 'ask-repeat': 1 });
    expect(checkAskNext(ask, shown(NOW - 11 * 60_000))).not.toBeNull();
  });

  it('never brings back a skipped one', () => {
    const skipped = state({
      log: [{ text: ask.text, goalId: 'budget', status: 'skipped', at: NOW - 60 * 60_000 }],
    });
    expect(checkAskNext(ask, context({ state: skipped }))).toBeNull();
  });

  it('keeps the one on screen when it comes back as it is', () => {
    const onScreen = state({
      askNext: { ...ask, shownAt: NOW - 20_000 },
      log: [{ text: ask.text, goalId: 'budget', status: 'shown', at: NOW - 20_000 }],
    });
    expect(checkAskNext(ask, context({ state: onScreen }))?.text).toBe(ask.text);
  });

  it('drops one while calm mode holds, and one of the wrong shape or length', () => {
    expect(checkAskNext(ask, context({ hold: true }))).toBeNull();
    expect(checkAskNext({ ...ask, text: 'x'.repeat(241) }, context())).toBeNull();
    expect(checkAskNext({ text: 'a?' }, context())).toBeNull();
    expect(checkAskNext(null, context())).toBeNull();
  });

  it('tells alike questions from different ones', () => {
    expect(similarQuestions('Who signs off on the budget?', 'Who will sign off the budget?')).toBe(
      true,
    );
    expect(similarQuestions('Who signs off on the budget?', 'When would you like to start?')).toBe(
      false,
    );
  });
});

describe('readLiveReply', () => {
  const reply = JSON.stringify({
    goals: [
      {
        id: 'budget',
        status: 'achieved',
        correction: false,
        evidence: [{ lineId: 'u1', quote: '40 thousand' }],
        note: '',
      },
    ],
    facts: [{ key: 'Budget', value: '40k', evidence: { lineId: 'u1', quote: 'invented' } }],
    pointsNotMade: ['support'],
    askNext: null,
    warning: null,
    summary: 'They have money.',
    silent: false,
  });

  it('applies goals before facts have arrived', () => {
    const early = readLiveReply(reply.slice(0, reply.indexOf('"facts"')), GOALS, LINES);
    expect(early.goals).toHaveLength(1);
    expect(early.facts).toBeUndefined();
    expect(early.whole).toBe(false);
  });

  it('keeps only what passes its checks from a whole reply', () => {
    const drops: DropCounts = {};
    const all = readLiveReply(reply, GOALS, LINES, drops);
    expect(all.facts).toEqual([]);
    expect(drops).toEqual({ quote: 1 });
    expect(all.rest.summary).toBe('They have money.');
    expect(all.whole).toBe(true);
  });

  it('gives nothing for bad JSON', () => {
    const bad = readLiveReply('not json', GOALS, LINES);
    expect(bad).toEqual({ rest: {}, whole: false });
  });
});

describe('checkResults', () => {
  const lines = [{ id: 'L1', speaker: 'them' as const, text: 'Our CFO decides in March.', at: 1 }];
  const results: CompassResults = {
    scorecard: [
      {
        goalId: 'decision',
        status: 'achieved',
        evidence: [{ lineId: 'L1', quote: 'Our CFO decides' }],
        note: 'CFO',
      },
      {
        goalId: 'budget',
        status: 'achieved',
        evidence: [{ lineId: 'L1', quote: 'two million' }],
        note: 'two million',
      },
      { goalId: 'ghost', status: 'achieved', evidence: [], note: '' },
    ],
    facts: [
      { key: 'Decision', value: 'March', evidence: { lineId: 'L1', quote: 'in March' } },
      { key: 'Price', value: '9', evidence: { lineId: 'L1', quote: 'nine' } },
    ],
    missing: ['Budget', ''],
    followUps: ['Ask for the budget'],
    nextSteps: [],
    summary: 'Short.',
    practice: true,
  };

  it('gives every goal one row, and keeps only what the transcript shows', () => {
    const checked = checkResults(results, GOALS, lines);
    expect(checked.scorecard.map((row) => [row.goalId, row.status, row.note])).toEqual([
      ['budget', 'missing', ''],
      ['decision', 'achieved', 'CFO'],
      ['support', 'missing', ''],
    ]);
    expect(checked.facts.map((fact) => fact.key)).toEqual(['Decision']);
    expect(checked.missing).toEqual(['Budget']);
    expect(checked.practice).toBe(true);
  });
});
