/**
 * Tests apps/web/src/core/compass/chatRequest.ts (ADR-0180 fixes, 8 Dec 2026): the history keeps the newest
 * non-empty messages, starts with a question and drops device-only marks; lines keep their newest words, the newest
 * lines, and stay under the byte budget; the meeting type is normalised. ADR-0182: the CV is clipped to its start
 * and sent only when there is one; practice keeps only answers said on the call, labelled "Them (assistant)" while
 * nobody else is heard. ADR-0196: the chosen model is sent only when there is one. ADR-0199: the goals saved in the
 * session's plan reach the request, within the route's limits; a playbook's untouched default is not sent as one.
 * Invented content only.
 */
import { describe, expect, it } from 'vitest';
import {
  builtInTemplate,
  COMPASS_LIMITS,
  type CompassChatMessage,
  type CompassGoal,
  type CompassSetup,
} from '@kite/shared';
import {
  buildChatRequest,
  chatHistory,
  chatLines,
  chatMeetingType,
  chatPlan,
  chatResume,
  practiceAnswers,
} from '@/core/compass/chatRequest';
import type { Session } from '@/core/storage/types';

describe('chatHistory', () => {
  it('keeps the newest non-empty messages, starting with a question, without marks', () => {
    const messages: CompassChatMessage[] = [
      { role: 'assistant', text: 'Orphan reply' },
      { role: 'user', text: 'Q1' },
      { role: 'assistant', text: '' },
      { role: 'user', text: 'Q2' },
      { role: 'assistant', text: 'A2', cut: true },
    ];
    expect(chatHistory(messages)).toEqual([
      { role: 'user', text: 'Q1' },
      { role: 'user', text: 'Q2' },
      { role: 'assistant', text: 'A2' },
    ]);
  });

  it('never sends more than chatHistory messages', () => {
    const many: CompassChatMessage[] = Array.from({ length: 101 }, (_, index) => ({
      role: index % 2 ? 'assistant' : 'user',
      text: `m${index}`,
    }));
    const kept = chatHistory(many);
    expect(kept.length).toBeLessThanOrEqual(COMPASS_LIMITS.chatHistory);
    expect(kept[0]!.role).toBe('user');
    expect(kept.at(-1)!.text).toBe('m100');
  });
});

describe('chatLines', () => {
  it('keeps the newest lines within the byte budget, oldest first, times from Connect', () => {
    const long = 'é'.repeat(COMPASS_LIMITS.chatLineChars);
    const lines = Array.from({ length: 1_500 }, (_, index) => ({
      id: `u${index}`,
      speaker: 'them' as const,
      text: long,
      tStart: 5_000 + index * 1_000,
    }));
    const picked = chatLines(lines, 5_000);
    const bytes = picked.reduce((sum, line) => sum + new TextEncoder().encode(line.text).length, 0);
    expect(bytes).toBeLessThanOrEqual(COMPASS_LIMITS.chatLinesBytes);
    expect(picked.at(-1)!.id).toBe('u1499');
    expect(picked.at(-1)!.at).toBe(1_499);
    expect(picked.length).toBeLessThan(1_500);
  });

  it('counts a line from before Connect as second 0', () => {
    expect(chatLines([{ id: 'u1', speaker: 'you', text: ' hi ', tStart: 1 }], 5_000)).toEqual([
      { id: 'u1', speaker: 'you', text: 'hi', at: 0 },
    ]);
  });
});

describe('chatResume (ADR-0182, C-14)', () => {
  it('keeps the CV’s first chatResume characters, and nothing for a blank or missing CV', () => {
    const cv = `Roles first. ${'x'.repeat(9_000)}`;
    expect(chatResume(cv)).toHaveLength(COMPASS_LIMITS.chatResume);
    expect(chatResume(cv)!.startsWith('Roles first.')).toBe(true);
    expect(chatResume('   ')).toBeUndefined();
    expect(chatResume(undefined)).toBeUndefined();
  });

  it('goes into the brief only when there is one', () => {
    const base = {
      callId: 'c1',
      session: { type: 'interview' } as unknown as Session,
      lines: [],
      callStartedAt: 0,
      history: [],
      question: 'Q?',
    };
    expect(buildChatRequest({ ...base, resume: 'My CV' }).brief.resume).toBe('My CV');
    expect(buildChatRequest(base).brief).not.toHaveProperty('resume');
  });

  it('ADR-0196: sends the chosen model only when there is one', () => {
    const base = {
      callId: 'c1',
      session: { type: 'interview' } as unknown as Session,
      lines: [],
      callStartedAt: 0,
      history: [],
      question: 'Q?',
    };
    expect(buildChatRequest({ ...base, model: 'haiku' }).model).toBe('haiku');
    expect(buildChatRequest(base)).not.toHaveProperty('model');
  });
});

describe('chatPlan (ADR-0199)', () => {
  /**
   * A saved goal.
   *
   * @param id      Its id.
   * @param changes What differs.
   * @returns The goal.
   */
  const goal = (id: string, changes: Partial<CompassGoal> = {}): CompassGoal => ({
    id,
    title: `Goal ${id}`,
    kind: 'learn',
    doneWhen: `They say clearly what ${id} is.`,
    completedBy: 'them',
    source: { kind: 'user' },
    priority: 0,
    ...changes,
  });

  /** A saved setup with a plan. */
  const SETUP: CompassSetup = {
    enabled: true,
    meetingType: 'sales',
    goal: 'Agree a paid pilot.',
    ask: 'A start date',
    goals: [
      goal('extra', { priority: 2, nice: true }),
      goal('budget', { priority: 0 }),
      goal('signer', { priority: 1 }),
    ],
    plan: {
      talkingPoints: [],
      keyTerms: [],
      confirmed: true,
      state: 'locked',
      edits: { added: 0, removed: [], changed: [] },
    },
    docIds: [],
  };

  it('sends the plan saved on the session, most important goal first, with nothing else of it', () => {
    const request = buildChatRequest({
      callId: 'c1',
      session: { type: 'business', compass: SETUP } as unknown as Session,
      lines: [],
      callStartedAt: 0,
      history: [],
      question: 'Q?',
    });
    expect(request.brief.plan).toEqual({
      goal: 'Agree a paid pilot.',
      ask: 'A start date',
      goals: [
        { title: 'Goal budget', doneWhen: 'They say clearly what budget is.' },
        { title: 'Goal signer', doneWhen: 'They say clearly what signer is.' },
        { title: 'Goal extra', doneWhen: 'They say clearly what extra is.', nice: true },
      ],
    });
  });

  it('is left out when the session has no setup, or one with nothing saved in it', () => {
    expect(chatPlan({})).toBeUndefined();
    // What the session wizard's switch saves.
    expect(
      chatPlan({
        compass: { enabled: true, meetingType: 'general', goal: '', goals: [], docIds: [] },
      }),
    ).toBeUndefined();
  });

  it("never sends a playbook's own sentence as the user's goal, but does send the user's", () => {
    const { plan: _plan, ask: _ask, ...noPlan } = SETUP;
    const standard = builtInTemplate('sales').goal;
    expect(chatPlan({ compass: { ...noPlan, goal: standard, goals: [] } })).toBeUndefined();
    expect(chatPlan({ compass: { ...noPlan, goals: [] } })).toEqual({
      goal: 'Agree a paid pilot.',
      goals: [],
    });
  });

  it('stays within the limits the route checks', () => {
    const plan = chatPlan({
      compass: {
        ...SETUP,
        goal: 'g'.repeat(2_000),
        ask: 'a'.repeat(2_000),
        goals: Array.from({ length: 30 }, (_, index) =>
          goal(`n${index}`, {
            priority: index,
            title: 't'.repeat(300),
            doneWhen: 'd'.repeat(900),
          }),
        ),
      },
    })!;
    expect(plan.goal).toHaveLength(COMPASS_LIMITS.goal);
    expect(plan.ask).toHaveLength(COMPASS_LIMITS.ask);
    expect(plan.goals).toHaveLength(COMPASS_LIMITS.goals);
    for (const one of plan.goals) {
      expect(one.title.length).toBeLessThanOrEqual(COMPASS_LIMITS.title);
      expect(one.doneWhen!.length).toBeLessThanOrEqual(COMPASS_LIMITS.doneWhen);
    }
  });
});

describe('practiceAnswers (ADR-0182, C-18)', () => {
  it('keeps finished answers said on the call; never private, screenshot or unfinished ones', () => {
    const kept = practiceAnswers([
      { id: '1', mode: 'answer', status: 'done', text: 'Said', askedAt: 10 },
      {
        id: '2',
        mode: 'chat',
        status: 'done',
        text: 'Said too',
        askedAt: 20,
        meta: { target: 'call' },
      },
      {
        id: '3',
        mode: 'chat',
        status: 'done',
        text: 'Private',
        askedAt: 30,
        meta: { target: 'kite' },
      },
      { id: '4', mode: 'screenshot', status: 'done', text: 'Screen', askedAt: 40 },
      { id: '5', mode: 'answer', status: 'streaming', text: 'Half', askedAt: 50 },
    ]);
    expect(kept).toEqual([
      { id: '1', text: 'Said', at: 10 },
      { id: '2', text: 'Said too', at: 20 },
    ]);
  });

  it('labels them "Them (assistant)" only while nobody else is heard', () => {
    const answers = [{ id: '1', text: 'Hello from the other side.', at: 6_000 }];
    const you = [{ id: 'y1', speaker: 'you' as const, text: 'Hi', tStart: 5_000 }];
    expect(chatLines(you, 5_000, { answers }).map((line) => line.who ?? line.speaker)).toEqual([
      'you',
      'Them (assistant)',
    ]);
    const them = [
      ...you,
      { id: 't1', speaker: 'them' as const, text: 'A real person said this', tStart: 5_500 },
    ];
    expect(chatLines(them, 5_000, { answers }).map((line) => line.id)).toEqual(['y1', 't1']);
  });
});

describe('chatMeetingType', () => {
  it('turns an old technical setting into project, and falls back on the session type', () => {
    const of = (value: unknown) => chatMeetingType(value as Session);
    expect(of({ type: 'general', compass: { meetingType: 'technical' } })).toBe('project');
    expect(of({ type: 'general', compass: { meetingType: 'unknown' } })).toBe('general');
    expect(of({ type: 'interview' })).toBe('interview-candidate');
  });
});
