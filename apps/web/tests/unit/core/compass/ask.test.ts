/**
 * Tests src/core/compass/{ask,similar,stages}.ts (ADR-0171): the next question from the goals' own (what was shown, asked
 * and skipped, the closing goals, actions that lack something), whether a line asks a question, when the talk has left a
 * topic, examples that do not count, numbers and names, the stages, wrap-up cues, and the heads-up line. ADR-0176: the
 * goal code chooses to ask about, time pressure, a question about a goal in any words, currencies and units.
 */
import { builtInTemplate, type CompassLogEntry, type CompassState } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import {
  actionQuestions,
  nextQuestion,
  offTopicTurns,
  pickTargets,
  shortOfTime,
  whyLine,
  type NextQuestionInput,
} from '@/core/compass/ask';
import { isUserSpeaking } from '@/core/compass/calm';
import {
  asksAboutGoal,
  asksSame,
  matchesNotCount,
  namesFrom,
  namesIn,
  numbersFrom,
  numbersIn,
  unitsFrom,
} from '@/core/compass/similar';
import { headsUp, isWrapUp, nearEnd, stageNow } from '@/core/compass/stages';
import { emptyCompassState } from '@/core/compass/state';
import { goal, settled } from './helpers';

const GOALS = [
  goal('budget', 'Budget', { priority: 0, questions: ['What range have you set aside?'] }),
  goal('timeline', 'Timeline', { priority: 1, questions: ['When should it be running?'] }),
  goal('value', 'Value', { kind: 'say', priority: 2 }),
  goal('extra', 'Extra', { priority: 3, nice: true }),
];

/**
 * A line of the suggestion log.
 *
 * @param text   The question.
 * @param goalId Its goal.
 * @param status What happened.
 * @param at     When.
 * @returns The entry.
 */
const entry = (
  text: string,
  goalId: string,
  status: CompassLogEntry['status'],
  at = 1,
): CompassLogEntry => ({ text, goalId, status, at });

/**
 * The next question.
 *
 * @param log  The log.
 * @param over Other inputs.
 * @param done Goals achieved.
 * @returns Its text, or null.
 */
function next(
  log: CompassLogEntry[],
  over: Partial<NextQuestionInput> = {},
  done: string[] = [],
): string | null {
  const state: CompassState = emptyCompassState('c', GOALS);
  return (
    nextQuestion({
      goals: GOALS,
      state: {
        ...state,
        log,
        goals: state.goals.map((one) =>
          done.includes(one.id) ? { ...one, status: 'achieved' } : one,
        ),
      },
      closing: false,
      closingGoalIds: [],
      ...over,
    })?.text ?? null
  );
}

describe('the next question', () => {
  it('is the first open goal’s, then another goal’s once that was shown, asked or skipped', () => {
    expect(next([])).toBe('What range have you set aside?');
    for (const status of ['shown', 'used', 'skipped'] as const) {
      expect(next([entry('What range have you set aside?', 'budget', status)])).toBe(
        'When should it be running?',
      );
    }
    expect(next([], {}, ['budget'])).toBe('When should it be running?');
  });

  it('never brings a skipped question back, and never runs dry while goals are open', () => {
    const log: CompassLogEntry[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < 12; i += 1) {
      const text = next(log);
      if (text === null) break;
      expect(seen.has(text)).toBe(false);
      seen.add(text);
      log.push(
        entry(text, GOALS.find((one) => text.includes(one.title))?.id ?? 'budget', 'skipped', i),
      );
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
    // Nice-to-have goals are never asked about.
    expect([...seen].some((text) => text.includes('extra'))).toBe(false);
    expect(next([], {}, ['budget', 'timeline', 'value'])).toBeNull();
  });

  it('brings back what was shown and not asked, the longest ago first, rather than nothing', () => {
    const state = [
      entry('When should it be running?', 'timeline', 'shown', 50),
      entry('What can you tell me about timeline?', 'timeline', 'shown', 60),
    ];
    expect(next(state, {}, ['budget', 'value'])).not.toBeNull();
  });

  it('puts the closing goals first near the end, and points to make last', () => {
    expect(next([], { closing: true, closingGoalIds: ['timeline'] })).toBe(
      'When should it be running?',
    );
    expect(next([], {}, ['budget', 'timeline'])).toBe('Bring up: Value');
    expect(next([], { questionsOnly: true }, ['budget', 'timeline'])).toBeNull();
  });

  it('asks for the owner or the date an action lacks (tracker mode)', () => {
    const evidence = { lineId: '', quote: '' };
    const people = [
      {
        name: 'Sam',
        update: true,
        blocker: '',
        actions: [
          { text: 'Fix the build.', owner: '', due: '', evidence },
          { text: 'Write the note', owner: 'Dana', due: '', evidence },
          { text: 'Done', owner: 'Dana', due: 'Friday', evidence },
        ],
      },
    ];
    expect(actionQuestions(people, GOALS).map((one) => [one.text, one.why])).toEqual([
      ['Who takes "Fix the build"?', 'This action has no owner'],
      ['Dana, by when: "Write the note"?', 'This action has no date'],
    ]);
  });

  it('has a why line with the situation and what is missing', () => {
    const stage = builtInTemplate('sales').stages[1]!;
    expect(whyLine(GOALS[0]!, undefined, stage)).toBe('Discovery: budget is still missing');
    expect(whyLine(GOALS[0]!, { status: 'partial', note: 'no figure yet' })).toBe(
      'budget is only partly clear (no figure yet)',
    );
    expect(whyLine(GOALS[2]!, undefined)).toBe('you have not mentioned value yet');
  });
});

describe('ADR-0176: the goal to ask about, chosen by code', () => {
  const NOW = 10 * 60_000;

  /**
   * The goals pickTargets() puts first.
   *
   * @param over   Other inputs.
   * @param status Each goal's status (missing when not named).
   * @returns The goal ids, best first.
   */
  const order = (
    over: Partial<Parameters<typeof pickTargets>[0]> = {},
    status: Record<string, { status: 'partial' | 'achieved'; note?: string }> = {},
  ) => {
    const state = emptyCompassState('c', GOALS);
    return pickTargets({
      goals: GOALS,
      state: {
        ...state,
        goals: state.goals.map((one) => ({ ...one, ...status[one.id] })),
      },
      closing: false,
      closingGoalIds: [],
      lines: [],
      now: NOW,
      ...over,
    });
  };

  it('asks about the first open must-have, with its ready question; points to make come last', () => {
    expect(order().map((one) => one.goalId)).toEqual(['budget', 'timeline', 'value']);
    expect(order()[0]!.text).toBe('What range have you set aside?');
  });

  it('brings forward the goal the talk is on, and a goal only partly answered asks what is unclear', () => {
    const lines = [
      settled('t1', 'them', 'We need it running before the season, timeline is tight', NOW - 1_000),
    ];
    expect(order({ lines })[0]!.goalId).toBe('timeline');
    const partial = order({}, { budget: { status: 'partial', note: 'only for this year' } });
    expect(partial[0]).toMatchObject({
      goalId: 'budget',
      text: 'Could you say a bit more about budget: only for this year?',
    });
  });

  it('rests a goal just asked, skipped or left behind, and puts closing goals first near the end', () => {
    const asked = { ...emptyCompassState('c', GOALS) };
    const log = [entry('What range have you set aside?', 'budget', 'used', NOW - 60_000)];
    expect(order({ state: { ...asked, log } })[0]!.goalId).toBe('timeline');
    // Long ago: it is the first again.
    const old = [entry('What range have you set aside?', 'budget', 'used', NOW - 9 * 60_000)];
    expect(order({ state: { ...asked, log: old } })[0]!.goalId).toBe('budget');
    expect(order({ rest: 'budget' })[0]!.goalId).toBe('timeline');
    expect(order({ closing: true, closingGoalIds: ['timeline'] })[0]!.goalId).toBe('timeline');
  });

  it('asks about "Nice to have" only when every must-have is covered', () => {
    expect(order().some((one) => one.goalId === 'extra')).toBe(false);
    const done = { status: 'achieved' as const };
    expect(order({}, { budget: done, timeline: done, value: done })[0]!.goalId).toBe('extra');
  });

  it('closes when the open must-haves need more time than is left', () => {
    expect(shortOfTime(3, 25, 30)).toBe(true);
    expect(shortOfTime(2, 25, 30)).toBe(false);
    expect(shortOfTime(3, 25, undefined)).toBe(false);
    expect(shortOfTime(0, 29, 30)).toBe(false);
  });

  it('knows a question about the goal in other words, and never a point to make', () => {
    const budget = GOALS[0]!;
    expect(asksAboutGoal('So what kind of budget range are we talking about?', budget)).toBe(true);
    expect(asksAboutGoal('We set a budget range already.', budget)).toBe(false);
    expect(asksAboutGoal('What is the weather like there?', budget)).toBe(false);
    expect(asksAboutGoal('Can I talk about value?', GOALS[2]!)).toBe(false);
  });
});

describe('a line that asks a question', () => {
  const ASK = 'What budget have you set aside for this?';
  it('is recognised by its meaning, not its exact words', () => {
    expect(asksSame('How much money did you set aside for it?', ASK)).toBe(true);
    expect(asksSame('I wanted to ask what price range you set aside', ASK)).toBe(true);
    expect(asksSame('Who would sign this off?', 'Who decides on this?')).toBe(true);
  });

  it('is not any line that shares words, or a question about something else', () => {
    expect(asksSame('We set aside a budget for this ourselves.', ASK)).toBe(false);
    expect(asksSame('When would you like to start?', ASK)).toBe(false);
    expect(asksSame('Okay?', ASK)).toBe(false);
  });

  it('a point to make only has to be spoken about', () => {
    expect(asksSame('Support is included for six weeks', 'Bring up: Support hours', true)).toBe(
      false,
    );
    expect(asksSame('Let me bring up our support hours', 'Bring up: Support hours', true)).toBe(
      true,
    );
  });
});

describe('a topic the talk has left', () => {
  const ASK = { text: 'What range have you set aside?', title: 'Budget', shownAt: 100 };
  it('counts the newest turns in a row about something else', () => {
    const other = [
      settled('1', 'them', 'The warehouse in the north is very old now', 200),
      settled('2', 'you', 'Right.', 210),
      settled('3', 'them', 'and it floods every second winter', 220),
      settled('4', 'you', 'That sounds like a lot of trouble for the crew', 230),
    ];
    expect(offTopicTurns(other, ASK)).toBe(2);
    expect(
      offTopicTurns([...other, settled('5', 'them', 'It hits our budget too', 240)], ASK),
    ).toBe(0);
    // Turns from before it was shown do not count.
    expect(offTopicTurns(other, { ...ASK, shownAt: 225 })).toBe(1);
  });
});

describe('examples that do not count', () => {
  it('match the same words, not a longer statement that holds them', () => {
    expect(matchesNotCount('it depends', ['it depends'])).toBe(true);
    expect(matchesNotCount('Well, it depends on things', ['it depends'])).toBe(true);
    expect(matchesNotCount('It depends, but about 20 thousand this year', ['it depends'])).toBe(
      false,
    );
    expect(matchesNotCount('forty thousand', ['it depends'])).toBe(false);
  });
});

describe('numbers and names', () => {
  it('reads one number in digits and in words', () => {
    expect([...numbersIn('$20k, 2.5 million and twenty thousand')]).toEqual([20_000, 2_500_000]);
    expect([...numbersIn('forty five people')]).toEqual([45]);
    expect(numbersFrom('~$20k max', 'around twenty thousand dollars')).toBe(true);
    expect(numbersFrom('~$25k max', 'around twenty thousand dollars')).toBe(false);
    // A number written as a word is no figure to check.
    expect(numbersFrom('one of them', 'nothing')).toBe(true);
  });

  it('ADR-0176: never takes a currency or a unit its source does not have', () => {
    const report =
      'Budget: 240,000 planned, forecast 265,000 (overrun 25,000). Pilot: 8 weeks, 6% fewer errors.';
    expect(unitsFrom('Approve the £25,000 overrun', report)).toBe(false);
    expect(unitsFrom('Approve the 25,000 overrun', report)).toBe(true);
    expect(unitsFrom('$30,000 to paid search', 'Q3 marketing spend (USD)')).toBe(true);
    expect(unitsFrom('€30,000 to paid search', 'Q3 marketing spend (USD)')).toBe(false);
    expect(unitsFrom('An 8-week pilot', report)).toBe(true);
    expect(unitsFrom('An 8-month pilot', report)).toBe(false);
    expect(unitsFrom('6 percent fewer errors', report)).toBe(true);
    expect(unitsFrom('7% fewer errors', report)).toBe(false);
  });

  it('finds names in the middle of a sentence, in capitals, and with digits or inner capitals', () => {
    expect([...namesIn('Ask Dana about SAP and PostgreSQL. Then close.')]).toEqual([
      'dana',
      'sap',
      'postgresql',
    ]);
    expect([...namesIn('Decision Maker')]).toEqual([]);
    expect(namesFrom('Tell them about Harbour Lane', 'the Harbour Lane site')).toBe(true);
    expect(namesFrom('Tell them about Globex', 'the Harbour Lane site')).toBe(false);
  });
});

describe('stages and the end', () => {
  const { stages, wrapUpCues } = builtInTemplate('interview-candidate');
  it('follow the planned time, and wrapping up is always the last one', () => {
    expect(stageNow(stages, 2, 45, false)?.id).toBe('opening');
    expect(stageNow(stages, 20, 45, false)?.id).toBe('discovery');
    expect(stageNow(stages, 44, 45, false)?.id).toBe('closing');
    expect(stageNow(stages, 60, 45, false)?.id).toBe('closing');
    expect(stageNow(stages, 5, 45, true)?.id).toBe('closing');
    expect(stageNow(stages, 20, undefined, false)?.id).toBe('discovery');
  });

  it('hear a wrap-up cue in a turn, whatever its marks and case', () => {
    expect(isWrapUp('So, any questions for us?', wrapUpCues)).toBe(true);
    expect(isWrapUp('Okay, LET’S WRAP UP here', wrapUpCues)).toBe(true);
    expect(isWrapUp('We wrapped the parcels', wrapUpCues)).toBe(false);
  });

  it('give one heads-up line only when it is needed', () => {
    const open = [{ title: 'Budget' }, { title: 'Timeline' }, { title: 'Next step' }];
    const base = { drift: null, wrappingUp: false, minutesUsed: 5, plannedMinutes: 30, open };
    expect(headsUp(base)).toBeNull();
    expect(headsUp({ ...base, minutesUsed: 25 })).toEqual({
      kind: 'wrap-up',
      text: '5 min left: time to wrap up. Still open: Budget, Timeline and 1 more',
    });
    expect(headsUp({ ...base, minutesUsed: 24 })).toMatchObject({ kind: 'time' });
    expect(headsUp({ ...base, minutesUsed: 31 })?.text).toContain('planned time is over');
    expect(headsUp({ ...base, wrappingUp: true })?.text).toContain('They are wrapping up');
    const drift = { kind: 'off-track' as const, text: 'Off the goals' };
    expect(headsUp({ ...base, drift })).toBe(drift);
    expect(headsUp({ ...base, open: [], minutesUsed: 29 })?.text).toContain(
      'Every goal is covered',
    );
    expect(nearEnd(9, 12)).toBe(true);
    expect(nearEnd(8, 12)).toBe(false);
  });
});

describe('the user speaking', () => {
  it('is a real line of theirs that changed a moment ago', () => {
    const at = (speaker: 'you' | 'them', text: string, tEnd: number) => ({ speaker, text, tEnd });
    expect(isUserSpeaking([at('you', 'Let me tell you about it', 9_000)], 10_000)).toBe(true);
    expect(isUserSpeaking([at('you', 'Okay', 9_900)], 10_000)).toBe(false);
    expect(isUserSpeaking([at('you', 'Let me tell you about it', 5_000)], 10_000)).toBe(false);
    expect(isUserSpeaking([at('them', 'Let me tell you about it', 9_900)], 10_000)).toBe(false);
  });
});
