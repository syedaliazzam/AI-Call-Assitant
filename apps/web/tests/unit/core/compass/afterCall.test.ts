/**
 * Tests for apps/web/src/core/compass/afterCall.ts (ADR-0168): the request a finished call's Compass results are
 * written from (line ids, seconds, speaker names; in practice the assistant's answers too), quotes that are not
 * in the named line are dropped, quotes are not kept when the transcript is not, a failure or a late reply is an
 * outcome and never an error, and nothing is asked when there is nothing to write from. All content is invented;
 * nothing reaches a server.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassResultsRequest, CompassResultsResponse, CompassState } from '@kite/shared';
import {
  compassResultLines,
  templateOffer,
  withoutQuotes,
  writeCompassResults,
  type CompassResultsDeps,
} from '@/core/compass/afterCall';
import type { NotesLine } from '@/core/notes/generate';
import { goal } from './helpers';
import type { Session, StoredAnswer, StoredCall, StoredCompassResults } from '@/core/storage/types';

/** When the call connected. */
const START = 1_000_000;

/** The invented call. */
const CALL = {
  id: 'c1',
  sessionId: 's1',
  startedAt: START,
  durationMs: 31 * 60_000,
  saveTranscript: true,
} as StoredCall;

/** The invented session. */
const SESSION = {
  id: 's1',
  type: 'regular',
  saveTranscript: true,
  compass: {
    enabled: true,
    meetingType: 'sales',
    goal: 'Agree a pilot',
    goals: [goal('budget', 'Budget')],
    docIds: [],
    plannedMinutes: 30,
  },
} as unknown as Session;

/** Two invented lines. */
const LINES: NotesLine[] = [
  { id: 'l1', speaker: 'you', text: 'What is the budget?', tStart: START + 1_500 },
  { id: 'l2', speaker: 'them', text: 'About forty thousand.', tStart: START + 5_000 },
];

/** An invented final state. */
const STATE = {
  callId: 'c1',
  run: 2,
  lastLineId: 'u2',
  minutesUsed: 31,
  goals: [{ id: 'budget', status: 'partial', evidence: [], note: 'Roughly' }],
  facts: [],
  pointsNotMade: [],
  askNext: null,
  warning: null,
  summary: 'Talked about money.',
  log: [{ text: 'What is the budget?', goalId: 'budget', status: 'used', at: 3 }],
  added: [],
  demoted: [],
  say: null,
  people: [],
} as CompassState;

/** The invented reply: one good quote and one that is not in its line. */
const REPLY: CompassResultsResponse = {
  results: {
    scorecard: [
      {
        goalId: 'budget',
        status: 'achieved',
        evidence: [
          { lineId: 'l2', quote: 'forty thousand' },
          { lineId: 'l1', quote: 'forty thousand' },
        ],
        note: 'Given',
      },
    ],
    facts: [{ key: 'Budget', value: '40k', evidence: { lineId: 'l2', quote: 'forty thousand' } }],
    missing: ['Decision date'],
    followUps: ['Ask for the date'],
    nextSteps: ['Send a proposal'],
    actions: [
      {
        text: 'Send a proposal',
        owner: 'You',
        due: '',
        evidence: { lineId: 'l2', quote: 'forty thousand' },
      },
    ],
    followUp: { kind: 'email', subject: 'Our call', body: 'Thank you.' },
    summary: 'They have a budget.',
    practice: false,
  },
  usage: {
    input_tokens: 1,
    output_tokens: 1,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
  ms: 5,
};

/**
 * The outside world.
 *
 * @param extra What differs.
 * @returns The deps, what was asked and what was saved.
 */
function world(extra: Partial<CompassResultsDeps> = {}) {
  const asked: CompassResultsRequest[] = [];
  const saved: StoredCompassResults[] = [];
  const deps: Partial<CompassResultsDeps> = {
    request: async (body) => {
      asked.push(body);
      return { ok: true, data: structuredClone(REPLY) };
    },
    brief: async () => ({ meetingType: 'sales' }) as never,
    state: async () => ({
      callId: 'c1',
      sessionId: 's1',
      state: STATE,
      practice: false,
      updatedAt: 1,
    }),
    save: async (row) => {
      saved.push(row);
    },
    now: () => 99,
    ...extra,
  };
  return { deps, asked, saved };
}

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  });
});

describe('writeCompassResults', () => {
  it('sends the conversation with ids and saves the checked results', async () => {
    const { deps, asked, saved } = world();
    const outcome = await writeCompassResults(CALL, SESSION, { lines: LINES, answers: [] }, deps);
    expect(outcome).toEqual({ status: 'saved' });
    expect(asked[0]?.lines).toEqual([
      { id: 'l1', speaker: 'you', text: 'What is the budget?', at: 1 },
      { id: 'l2', speaker: 'them', text: 'About forty thousand.', at: 5 },
    ]);
    expect(asked[0]).toMatchObject({ callId: 'c1', minutesUsed: 31, practice: false });
    expect(asked[0]?.log).toEqual([
      { text: 'What is the budget?', goalId: 'budget', status: 'used' },
    ]);
    const row = saved[0]!;
    expect(row).toMatchObject({
      callId: 'c1',
      sessionId: 's1',
      minutesUsed: 31,
      plannedMinutes: 30,
      createdAt: 99,
      log: STATE.log,
    });
    expect(row.goals.map((goal) => goal.id)).toEqual(['budget']);
    // The quote that is not in the line it names is gone; the right one stays.
    expect(row.results.scorecard[0]?.evidence).toEqual([{ lineId: 'l2', quote: 'forty thousand' }]);
  });

  it('keeps no quotes when the transcript is not saved', async () => {
    for (const [call, session] of [
      [{ ...CALL, saveTranscript: false }, SESSION],
      [CALL, { ...SESSION, saveTranscript: false }],
    ] as const) {
      const { deps, saved } = world();
      await writeCompassResults(call, session, { lines: LINES, answers: [] }, deps);
      expect(JSON.stringify(saved[0]?.results)).not.toContain('forty thousand');
      expect(saved[0]?.results.facts[0]?.value).toBe('40k');
    }
  });

  it('works without a final state (the live loop never ran)', async () => {
    const { deps, asked, saved } = world({ state: async () => null });
    await writeCompassResults(CALL, SESSION, { lines: LINES, answers: [] }, deps);
    expect(asked[0]).toMatchObject({ state: null, log: [], practice: false });
    expect(saved[0]?.log).toEqual([]);
  });

  it('marks practice and reads the assistant as the other side', async () => {
    const { deps, asked, saved } = world({
      state: async () => ({
        callId: 'c1',
        sessionId: 's1',
        state: STATE,
        practice: true,
        updatedAt: 1,
      }),
    });
    const answer = { id: 'x', text: 'I can offer forty.', createdAt: START + 3_000 };
    await writeCompassResults(
      CALL,
      SESSION,
      { lines: [LINES[0]!], answers: [answer as StoredAnswer] },
      deps,
    );
    expect(asked[0]?.lines.map((line) => [line.id, line.who])).toEqual([
      ['l1', undefined],
      ['a:x', 'Assistant'],
    ]);
    expect(saved[0]?.results.practice).toBe(true);
  });

  it('says failed, with why, when the server refuses or is late, and saves nothing', async () => {
    const refused = world({ request: async () => ({ ok: false, code: 'disabled' }) });
    expect(
      await writeCompassResults(CALL, SESSION, { lines: LINES, answers: [] }, refused.deps),
    ).toEqual({ status: 'failed', code: 'disabled' });
    const late = world({ request: () => new Promise(() => undefined), timeoutMs: 5 });
    expect(
      await writeCompassResults(CALL, SESSION, { lines: LINES, answers: [] }, late.deps),
    ).toEqual({ status: 'failed', code: 'retry_later' });
    const broken = world({
      request: async () => {
        throw new Error('invented');
      },
    });
    expect(
      await writeCompassResults(CALL, SESSION, { lines: LINES, answers: [] }, broken.deps),
    ).toEqual({ status: 'failed', code: 'internal' });
    expect([...refused.saved, ...late.saved, ...broken.saved]).toEqual([]);
  });

  it('asks nothing without lines or without a setup', async () => {
    const { deps, asked } = world();
    expect(await writeCompassResults(CALL, SESSION, { lines: [], answers: [] }, deps)).toEqual({
      status: 'skipped',
    });
    const { compass: _none, ...plain } = SESSION;
    expect(
      await writeCompassResults(CALL, plain as Session, { lines: LINES, answers: [] }, deps),
    ).toEqual({ status: 'skipped' });
    expect(asked).toEqual([]);
  });
});

describe('the plan of the call', () => {
  const plan = {
    talkingPoints: [],
    keyTerms: [],
    confirmed: true,
    edits: { added: 0, removed: [], changed: [] },
  };

  it('is the one it ran with, with the goals found in it, and is offered as a template when it was hardly edited', async () => {
    const found = goal('new-1', 'Security review', { isNew: true, priority: 0.5 });
    const ran = {
      ...SESSION.compass!,
      goals: [goal('budget', 'Budget'), goal('when', 'Start date', { priority: 1 })],
      plan,
    };
    const { deps, asked, saved } = world({
      state: async () => ({
        callId: 'c1',
        sessionId: 's1',
        state: {
          ...STATE,
          added: [found],
          goals: [...STATE.goals, { id: 'new-1', status: 'missing', evidence: [] }],
        },
        setup: ran,
        practice: false,
        updatedAt: 1,
      }),
    });
    await writeCompassResults(CALL, SESSION, { lines: LINES, answers: [] }, deps);
    expect(asked[0]!.brief.goals.map((one) => one.id)).toEqual(['budget', 'new-1', 'when']);
    expect(saved[0]!.results.scorecard.map((row) => row.goalId)).toEqual([
      'budget',
      'new-1',
      'when',
    ]);
    expect(saved[0]!.results.actions?.map((action) => action.text)).toEqual(['Send a proposal']);
    expect(saved[0]).toMatchObject({ offer: 'few-edits', setup: { meetingType: 'sales' } });
  });

  it('is not offered after many edits, or without "Looks good", but when the same edit was made before', () => {
    const edits = { added: 2, removed: ['a', 'b'], changed: [] };
    const setup = { ...SESSION.compass!, plan: { ...plan, edits } };
    expect(templateOffer(setup, [], 's1')).toBeUndefined();
    // The same plan again is not the same edit made again; another session's is.
    expect(templateOffer(setup, [], 's1')).toBeUndefined();
    expect(templateOffer(setup, [], 's2')).toBe('same-edit');
    const open = { ...plan, confirmed: false };
    expect(templateOffer({ ...setup, plan: open }, [], 's3')).toBeUndefined();
  });
});

describe('compassResultLines', () => {
  it('names the voices when there are several, and leaves empty lines out', () => {
    const lines = compassResultLines(
      { startedAt: START, voiceNames: { '2': 'Simon' } },
      {
        lines: [
          { id: 'a', speaker: 'them', text: 'One', tStart: START, voice: 1 },
          { id: 'b', speaker: 'them', text: 'Two', tStart: START + 1_000, voice: 2 },
          { id: 'c', speaker: 'you', text: '  ', tStart: START + 2_000 },
        ],
        answers: [],
      },
      false,
    );
    expect(lines.map((line) => [line.id, line.who])).toEqual([
      ['a', 'Speaker 1'],
      ['b', 'Simon'],
    ]);
  });
});

describe('withoutQuotes', () => {
  it('empties every quote and keeps the rest', () => {
    const bare = withoutQuotes(REPLY.results);
    expect(bare.facts[0]).toEqual({
      key: 'Budget',
      value: '40k',
      evidence: { lineId: 'l2', quote: '' },
    });
    expect(bare.scorecard[0]?.evidence.every((one) => one.quote === '')).toBe(true);
    expect(bare.actions?.[0]).toMatchObject({ text: 'Send a proposal', evidence: { quote: '' } });
  });
});
