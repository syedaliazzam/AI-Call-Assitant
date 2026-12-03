/**
 * Tests src/core/compass/{calm,lines,snapshot,panel}.ts (ADR-0165, ADR-0166, ADR-0171): calm mode, which lines are
 * settled and new, practice, the panel and the assistant's snapshot.
 */
import { describe, expect, it } from 'vitest';
import { asksForQuestions, asksSomething, calmState, isRealLine } from '@/core/compass/calm';
import {
  isPractice,
  lastTurns,
  newLines,
  recheckWindow,
  settledLines,
  SETTLE_ON_DEVICE_MS,
} from '@/core/compass/lines';
import { compassPanel, isCompassCommand, isCompassPanel } from '@/core/compass/panel';
import { compassSnapshot } from '@/core/compass/snapshot';
import { emptyCompassState } from '@/core/compass/state';
import type { Utterance } from '@/core/transcript/transcript';
import { goal, setup as makeSetup } from './helpers';

const START = 1_000_000;

/**
 * A transcript line.
 *
 * @param id      Its id.
 * @param speaker Who spoke.
 * @param text    The words.
 * @param tEnd    When it ended, ms after the start.
 * @param over    Other fields.
 * @returns The line.
 */
const line = (
  id: string,
  speaker: 'you' | 'them',
  text: string,
  tEnd: number,
  over: Partial<Utterance> = {},
): Utterance => ({
  id,
  speaker,
  text,
  tStart: START + tEnd - 1_000,
  tEnd: START + tEnd,
  final: true,
  ...over,
});

/**
 * Calm mode for an interview.
 *
 * @param lines   The lines.
 * @param now     Ms after the start.
 * @param planned Planned minutes.
 * @returns The state.
 */
const calm = (lines: Utterance[], now: number, planned?: number) =>
  calmState({
    mode: 'calm',
    lines,
    now: START + now,
    startedAt: START,
    plannedMinutes: planned,
  });

describe('calm mode', () => {
  it('is only for the candidate', () => {
    expect(
      calmState({
        mode: 'lead',
        lines: [line('u1', 'them', 'What do you do?', 1_000)],
        now: START + 1_500,
        startedAt: START,
      }),
    ).toEqual({ calm: false, answering: false, hold: false, closing: false });
  });

  it('holds as soon as the other side asked something', () => {
    const state = calm([line('u1', 'them', 'How did you scale the service?', 5_000)], 6_000);
    expect(state).toMatchObject({ calm: true, answering: true, hold: true });
  });

  it('counts the user as answering for 2.5 s after their last real words, grey ones too', () => {
    const lines = [
      line('u1', 'them', 'How did you scale it?', 5_000),
      line('u2', 'you', 'We split the writes', 9_000, { final: false }),
    ];
    expect(calm(lines, 11_400).answering).toBe(true);
    expect(calm(lines, 11_600).answering).toBe(false);
    // Still held: the other side has not spoken since.
    expect(calm(lines, 11_600).hold).toBe(true);
  });

  it('does not take "okay" or "yeah" for an answer', () => {
    const lines = [
      line('u1', 'you', 'We moved to Postgres.', 3_000),
      line('u2', 'them', 'That makes sense for us as well.', 8_000),
      line('u3', 'you', 'Yeah, okay.', 9_000),
    ];
    expect(calm(lines, 9_500)).toMatchObject({ answering: false, hold: false });
  });

  it('lets go once the other side finished a turn that asks nothing', () => {
    const lines = [
      line('u1', 'you', 'We moved to Postgres.', 3_000),
      line('u2', 'them', 'We are a team of eight people.', 8_000),
    ];
    expect(calm(lines, 9_000)).toMatchObject({ answering: false, hold: false });
    // Not while they are still speaking.
    const grey = [lines[0]!, { ...lines[1]!, final: false }];
    expect(calm(grey, 9_000).hold).toBe(true);
  });

  it('opens "questions to ask them" in the last 15 % or when they offer', () => {
    const lines = [line('u1', 'them', 'We are a team of eight people.', 8_000)];
    expect(calm(lines, 50 * 60_000, 60).closing).toBe(false);
    expect(calm(lines, 51 * 60_000, 60).closing).toBe(true);
    const offer = [line('u1', 'them', 'So, do you have any questions for us?', 8_000)];
    expect(calm(offer, 9_000, 60)).toMatchObject({ closing: true, hold: false, answering: false });
  });

  it('knows questions, offers and backchannels', () => {
    expect(asksSomething('Tell me about a hard bug')).toBe(true);
    expect(asksSomething('Great, thanks. What would you change?')).toBe(true);
    expect(asksSomething('We have eight people.')).toBe(false);
    expect(asksForQuestions('Any questions for us?')).toBe(true);
    expect(asksForQuestions('Is there anything you would like to ask?')).toBe(true);
    expect(asksForQuestions('What questions did the client ask?')).toBe(false);
    expect(isRealLine('Mm-hm, right.')).toBe(false);
    expect(isRealLine('Right, the API was slow')).toBe(true);
  });
});

describe('settled lines', () => {
  const options = { now: START + 10_000, startedAt: START, onDevice: false };

  it('are final, not being rewritten, and a moment old', () => {
    const lines = [
      line('u1', 'them', 'Hello there', 5_000),
      line('u2', 'them', 'Still grey', 9_000, { final: false }),
      line('u3', 'you', 'Being rewritten', 8_000, { refining: true }),
      line('u4', 'them', '[audio gap]', 8_500, { gap: true }),
      line('u5', 'them', 'Just now', 9_900),
    ];
    expect(settledLines(lines, options).map((one) => one.id)).toEqual(['u1']);
  });

  it('settle later with the on-device engine', () => {
    const lines = [line('u1', 'them', 'Hello there', 10_000 - SETTLE_ON_DEVICE_MS + 1)];
    expect(settledLines(lines, options)).toHaveLength(1);
    expect(settledLines(lines, { ...options, onDevice: true })).toHaveLength(0);
  });

  it('count new words once, and only the added ones of a line that grew', () => {
    const settled = settledLines(
      [line('u1', 'them', 'one two three', 5_000), line('u2', 'you', 'four five', 6_000)],
      options,
    );
    expect(newLines(settled, new Map()).words).toBe(5);
    const sent = new Map([
      ['u1', 'one two'],
      ['u2', 'four five'],
    ]);
    const fresh = newLines(settled, sent);
    expect(fresh.lines.map((one) => one.id)).toEqual(['u1']);
    expect(fresh.words).toBe(1);
  });

  it('give the last two turns again, and the last five minutes at a checkpoint', () => {
    const settled = settledLines(
      [
        line('u1', 'you', 'old', 1_000),
        line('u2', 'them', 'a', 2_000),
        line('u3', 'them', 'b', 3_000),
        line('u4', 'you', 'c', 4_000),
        line('u5', 'them', 'new', 5_000),
      ],
      options,
    );
    expect(lastTurns(settled, [settled[4]!]).map((one) => one.id)).toEqual(['u2', 'u3', 'u4']);
    expect(recheckWindow(settled, START + 302_500).map((one) => one.id)).toEqual([
      'u3',
      'u4',
      'u5',
    ]);
  });

  it('in practice the assistant’s answers stand in for the other side', () => {
    const you = [line('u1', 'you', 'Act as the client', 2_000)];
    expect(isPractice(you)).toBe(true);
    // ADR-0175: a few stray words on their channel do not end practice; a real other side does.
    expect(isPractice([...you, line('u2', 'them', 'Hi', 3_000)])).toBe(true);
    expect(
      isPractice([...you, line('u2', 'them', 'you', 3_000), line('u3', 'them', 'the', 3_500)]),
    ).toBe(true);
    expect(isPractice([...you, line('u2', 'them', 'Hi, how are you', 3_000)])).toBe(false);
    const settled = settledLines(you, {
      ...options,
      answers: [{ id: 'x', text: 'We have\n40 thousand.', at: START + 4_000 }],
    });
    expect(settled.at(-1)).toMatchObject({
      id: 'a:x',
      speaker: 'them',
      who: 'Them (assistant)',
      text: 'We have 40 thousand.',
    });
  });
});

describe('panel and snapshot', () => {
  const setup = makeSetup(
    [
      goal('budget', 'Budget', { priority: 0 }),
      goal('say', 'Support hours', { kind: 'say', priority: 1 }),
      goal('extra', 'Extra', { priority: 2, nice: true }),
    ],
    { plannedMinutes: 30 },
  );
  const state = emptyCompassState('c', setup.goals);

  it('lists the active goals, with the progress, what is missing, the stage and the points', () => {
    const panel = compassPanel(setup, state, {
      status: 'listening',
      minutesUsed: 3,
      calm: { calm: false, answering: false, hold: false, closing: false },
      stage: setup.playbook!.stages[1],
      wrappingUp: false,
      plan: 'ready',
      canContinue: false,
      practice: false,
      switchCount: 0,
    });
    expect(panel.goals.map((one) => one.id)).toEqual(['budget', 'say']);
    expect(panel.nice.map((one) => one.id)).toEqual(['extra']);
    expect(panel).toMatchObject({
      done: 0,
      total: 2,
      missing: ['Budget', 'Support hours'],
      stage: 'Discovery',
      plan: 'ready',
      points: ['Support hours'],
      warning: null,
    });
    expect(isCompassPanel(panel)).toBe(true);
    expect(isCompassPanel(null)).toBe(true);
    expect(isCompassPanel({ status: 'x' })).toBe(false);
  });

  it('tells the assistant the stage, the goals with what counts as done, answers, the question and the time', () => {
    const text = compassSnapshot(
      setup,
      {
        ...state,
        goals: state.goals.map((one) =>
          one.id === 'say' ? { ...one, status: 'achieved', answer: 'eight to six' } : one,
        ),
        askNext: {
          text: 'What range have you set aside?',
          goalId: 'budget',
          why: '',
          alternatives: [],
          shownAt: 1,
        },
        facts: [
          {
            key: 'Budget',
            value: '40 thousand',
            evidence: { lineId: 'u1', quote: '' },
            updatedAt: 1,
          },
        ],
      },
      12,
      'Discovery',
    );
    expect(text).toContain('- Budget: open [done when: Somebody clearly says this: Budget.]');
    expect(text).toContain('- Support hours: done: eight to six');
    expect(text).toContain('12 of 30 minutes used, 18 left. Stage: Discovery.');
    expect(text).toContain('Suggested next question: What range have you set aside?');
    expect(text).not.toContain('Extra');
    expect(text).toContain('Budget: 40 thousand');
    const many = {
      ...state,
      facts: Array.from({ length: 40 }, (_, i) => ({
        key: `Fact ${i}`,
        value: 'v'.repeat(200),
        evidence: { lineId: 'u1', quote: '' },
        updatedAt: i,
      })),
    };
    const long = compassSnapshot(setup, many, 12);
    expect(long.length).toBeLessThanOrEqual(2_400);
    expect(long).toContain('Fact 39');
  });

  it('accepts only well-formed commands', () => {
    expect(isCompassCommand({ type: 'compass', action: 'skip' })).toBe(true);
    expect(isCompassCommand({ type: 'compass', action: 'untick', id: 'budget' })).toBe(true);
    expect(isCompassCommand({ type: 'compass', action: 'tick' })).toBe(false);
    expect(isCompassCommand({ type: 'compass', action: 'choose', text: 'Who decides?' })).toBe(
      true,
    );
    expect(isCompassCommand({ type: 'compass', action: 'choose' })).toBe(false);
    expect(isCompassCommand({ type: 'compass', action: 'refresh' })).toBe(false);
    expect(isCompassCommand({ type: 'compass', action: 'delete-everything' })).toBe(false);
  });
});
