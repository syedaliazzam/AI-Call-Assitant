/**
 * Tests src/core/compass/{partial,validate}.ts (ADR-0165, ADR-0171, ADR-0172): the parts of a streamed reply that are
 * complete, and the checks on quotes, who said them, examples that do not count, answers, facts, questions and their
 * alternatives, discoveries, talking points, people, and results with actions and a follow-up.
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
  checkAnswer,
  checkAskUsed,
  checkDiscovery,
  checkPeople,
  checkSay,
  readLiveReply,
  sentLines,
  type DropCounts,
} from '@/core/compass/validate';
import { similarQuestions } from '@/core/compass/similar';
import { emptyCompassState } from '@/core/compass/state';
import { goal } from './helpers';

const GOALS: CompassGoal[] = [
  goal('budget', 'Budget', { priority: 0, notCount: ['it depends'] }),
  goal('decision', 'Who decides', { priority: 1 }),
  goal('support', 'Our support hours', { kind: 'say', priority: 2 }),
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

  it('ADR-0176: reads goal ids written with brackets or quotes', () => {
    const changes = checkGoalChanges(
      [{ id: '[budget]', status: 'achieved', correction: false, evidence: [real], note: '' }],
      GOALS,
      LINES,
    );
    expect(changes.map((change) => change.id)).toEqual(['budget']);
    expect(checkPoints(['"support"'], GOALS, state())).toEqual(['support']);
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

  it('takes the drift from the model; time and wrapping up are judged in code', () => {
    expect(checkWarning({ kind: 'off-track', text: ' Off the goals ' })).toEqual({
      kind: 'off-track',
      text: 'Off the goals',
    });
    expect(checkWarning({ kind: 'time', text: '5 minutes left' })).toBeNull();
    expect(checkWarning({ kind: 'other', text: 'x' })).toBeNull();
    expect(checkWarning(null)).toBeNull();
  });
});

describe('who said it, and what does not count', () => {
  const lines = sentLines([
    { id: 't1', speaker: 'them', text: 'Well, it depends.', at: 1 },
    { id: 't2', speaker: 'them', text: 'It depends on the quarter, but about 20 thousand.', at: 2 },
    { id: 'y1', speaker: 'you', text: 'So your budget is about 20 thousand?', at: 3 },
    { id: 'y2', speaker: 'you', text: 'We answer support calls from eight to six.', at: 4 },
    { id: 't3', speaker: 'them', text: 'You answer support calls from eight to six.', at: 5 },
  ]);
  const changeOf = (id: string, lineId: string, quote: string, status = 'achieved') => ({
    id,
    status,
    correction: false,
    evidence: [{ lineId, quote }],
    note: '',
    answer: '',
  });
  const passes = (change: object, drops: DropCounts = {}) =>
    checkGoalChanges([change], GOALS, lines, drops).length === 1;

  it('takes a goal only from the side its completedBy allows', () => {
    const drops: DropCounts = {};
    expect(passes(changeOf('budget', 't2', 'about 20 thousand'))).toBe(true);
    expect(passes(changeOf('budget', 'y1', 'about 20 thousand'), drops)).toBe(false);
    expect(passes(changeOf('support', 'y2', 'eight to six'))).toBe(true);
    expect(passes(changeOf('support', 't3', 'eight to six'), drops)).toBe(false);
    expect(drops).toEqual({ side: 2 });
    const either = [goal('budget', 'Budget', { completedBy: 'either' })];
    expect(
      checkGoalChanges([changeOf('budget', 'y1', 'about 20 thousand')], either, lines),
    ).toHaveLength(1);
  });

  it('never ticks a goal by one of its examples, and still by a real answer that holds it', () => {
    const drops: DropCounts = {};
    expect(passes(changeOf('budget', 't1', 'it depends'), drops)).toBe(false);
    expect(drops).toEqual({ 'not-count': 1 });
    // It may still show that the goal is only partly clear.
    expect(passes(changeOf('budget', 't1', 'it depends', 'partial'))).toBe(true);
    expect(
      passes(changeOf('budget', 't2', 'It depends on the quarter, but about 20 thousand')),
    ).toBe(true);
  });

  it('keeps a captured answer only when its numbers are in the quote', () => {
    const quote = [{ lineId: 't2', quote: 'about 20 thousand' }];
    expect(checkAnswer('~$20k max', quote)).toBe('~$20k max');
    expect(checkAnswer('~$25k max', quote)).toBe('');
    expect(checkAnswer('x'.repeat(80), quote)).toHaveLength(60);
  });
});

describe('discoveries, talking points, asked questions and people', () => {
  const lines = sentLines([
    { id: 't1', speaker: 'them', text: 'Our security team has to review it first.', at: 1 },
    { id: 'y1', speaker: 'you', text: 'Who signs it off on your side?', at: 2 },
  ]);
  const found = {
    title: 'Security review',
    doneWhen: 'They say what the review needs and how long it takes.',
    question: 'What does the review look like?',
    evidence: { lineId: 't1', quote: 'security team has to review' },
  };

  it('adds a discovery only with the other side’s own words, and never one like a known goal', () => {
    expect(checkDiscovery([found], GOALS, lines)).toMatchObject({ title: 'Security review' });
    expect(
      checkDiscovery(
        [{ ...found, evidence: { lineId: 'y1', quote: 'signs it off' } }],
        GOALS,
        lines,
      ),
    ).toBeNull();
    expect(
      checkDiscovery(
        [{ ...found, evidence: { lineId: 't1', quote: 'a legal check' } }],
        GOALS,
        lines,
      ),
    ).toBeNull();
    expect(checkDiscovery([found], [...GOALS, goal('sec', 'Security review')], lines)).toBeNull();
    expect(checkDiscovery([], GOALS, lines)).toBeNull();
  });

  it('shows a talking point of the plan only for what they said', () => {
    const points = [
      { id: 'p1', kind: 'point' as const, text: 'x', when: 'y', file: 'f', quote: 'q' },
    ];
    const say = { pointId: 'p1', evidence: { lineId: 't1', quote: 'security team' } };
    expect(checkSay(say, points, lines)).toEqual(say);
    expect(checkSay({ ...say, pointId: 'p2' }, points, lines)).toBeNull();
    expect(
      checkSay({ ...say, evidence: { lineId: 'y1', quote: 'signs it off' } }, points, lines),
    ).toBeNull();
    expect(checkSay(null, points, lines)).toBeNull();
  });

  it('takes "asked" only from the user’s own line', () => {
    expect(checkAskUsed({ lineId: 'y1', quote: 'Who signs it off' }, lines)).not.toBeNull();
    expect(checkAskUsed({ lineId: 't1', quote: 'security team' }, lines)).toBeNull();
    expect(checkAskUsed(null, lines)).toBeNull();
  });

  it('takes a person’s news and their actions only with real quotes', () => {
    const evidence = { lineId: 't1', quote: 'review it first' };
    const people = checkPeople(
      [
        {
          name: 'Dana',
          update: true,
          blocker: '',
          evidence,
          actions: [
            { text: 'Start the review', owner: '', due: '', evidence },
            { text: 'Made up', owner: '', due: '', evidence: { lineId: 't1', quote: 'nope' } },
          ],
        },
        { name: 'Ghost', update: true, blocker: '', evidence: { lineId: 't9', quote: 'x' } },
      ],
      lines,
    );
    expect(people).toHaveLength(1);
    expect(people[0]!.actions.map((action) => [action.text, action.owner, action.due])).toEqual([
      ['Start the review', '', ''],
    ]);
  });
});

describe('checkAskNext', () => {
  const ask = {
    text: 'What budget have you set aside for this?',
    goalId: 'budget',
    why: 'not known yet',
    confidence: 0.8,
    alternatives: [
      { text: 'Who signs it off?', goalId: 'decision', why: 'not known' },
      { text: 'How does a decision get made?', goalId: 'decision', why: '' },
      { text: 'Who else is involved?', goalId: 'decision', why: '' },
      { text: 'One too many, for whom?', goalId: 'decision', why: '' },
    ],
  };
  const context = (over: object = {}) => ({
    goals: GOALS,
    state: state(),
    hold: false,
    onDevice: false,
    now: NOW,
    ...over,
  });

  it('keeps a good question with at most two others (ADR-0175)', () => {
    expect(checkAskNext(ask, context())?.alternatives.map((one) => one.text)).toEqual([
      'Who signs it off?',
      'How does a decision get made?',
    ]);
  });

  it('puts the first alternative that passes in place of a main question that does not', () => {
    const drops: DropCounts = {};
    const skipped = state({
      log: [
        { text: ask.text, goalId: 'budget', status: 'skipped', at: NOW },
        { text: 'Who signs it off?', goalId: 'decision', status: 'used', at: NOW },
      ],
    });
    const promoted = checkAskNext(ask, context({ state: skipped }), drops);
    expect(promoted).toMatchObject({
      text: 'How does a decision get made?',
      goalId: 'decision',
      alternatives: [{ text: 'Who else is involved?' }, { text: 'One too many, for whom?' }],
    });
    expect(drops).toEqual({ 'ask-skipped': 1, 'ask-repeat': 1 });
  });

  it('drops an unsure one, more strictly on the on-device engine', () => {
    const alone = { ...ask, alternatives: [] };
    expect(checkAskNext({ ...alone, confidence: 0.59 }, context())).toBeNull();
    expect(checkAskNext({ ...alone, confidence: 0.6 }, context())).not.toBeNull();
    expect(checkAskNext({ ...alone, confidence: 0.65 }, context({ onDevice: true }))).toBeNull();
  });

  it('drops one whose goal is unknown or achieved', () => {
    const alone = { ...ask, alternatives: [] };
    expect(checkAskNext({ ...alone, goalId: 'x' }, context())).toBeNull();
    const achieved = state({ goals: [{ id: 'budget', status: 'achieved', evidence: [] }] });
    expect(checkAskNext(alone, context({ state: achieved }))).toBeNull();
  });

  it('ADR-0176: drops one like a question of the same goal shown in the last 3 minutes; never the goal on screen', () => {
    const drops: DropCounts = {};
    const shown = (at: number, goalId = 'budget', onScreen = false) =>
      context({
        state: state({
          log: [{ text: 'What budget did you set aside?', goalId, status: 'shown', at }],
          ...(onScreen
            ? {
                askNext: {
                  text: 'What budget did you set aside?',
                  goalId: 'budget',
                  why: '',
                  alternatives: [],
                  shownAt: at,
                },
              }
            : {}),
        }),
      });
    const alone = { ...ask, alternatives: [] };
    expect(checkAskNext(alone, shown(NOW - 2 * 60_000), drops)).toBeNull();
    expect(drops).toEqual({ 'ask-repeat': 1 });
    expect(checkAskNext(alone, shown(NOW - 4 * 60_000))).not.toBeNull();
    // Like a question of another goal: not a repeat.
    expect(checkAskNext(alone, shown(NOW - 60_000, 'decision'))).not.toBeNull();
    // The goal on screen in other words: reworded in place, never dropped.
    expect(checkAskNext(alone, shown(NOW - 60_000, 'budget', true))).not.toBeNull();
  });

  it('never brings back a skipped one', () => {
    const skipped = state({
      log: [{ text: ask.text, goalId: 'budget', status: 'skipped', at: NOW - 60 * 60_000 }],
    });
    expect(checkAskNext({ ...ask, alternatives: [] }, context({ state: skipped }))).toBeNull();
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
    actions: [
      { text: 'Decide', owner: 'CFO', due: 'March', evidence: { lineId: 'L1', quote: 'in March' } },
      { text: 'Invented', owner: '', due: '', evidence: { lineId: 'L1', quote: 'by Friday' } },
    ],
    followUp: {
      kind: 'email',
      subject: 'Our call',
      body: 'Thank you for the call.\nYour CFO decides in March.\nThe price is 9,000 dollars.',
    },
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

  it('keeps actions with a real quote, and leaves a follow-up line with an unsaid number out', () => {
    const checked = checkResults(results, GOALS, lines);
    expect(checked.actions?.map((action) => action.text)).toEqual(['Decide']);
    expect(checked.followUp).toEqual({
      kind: 'email',
      subject: 'Our call',
      body: 'Thank you for the call.\nYour CFO decides in March.',
    });
  });

  it('judges a goal again only by the side it allows', () => {
    const own = checkResults(results, GOALS, [{ ...lines[0]!, speaker: 'you' }]);
    expect(own.scorecard.every((row) => row.status === 'missing')).toBe(true);
  });
});
