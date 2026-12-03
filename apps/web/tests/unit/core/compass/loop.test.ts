/**
 * Tests src/core/compass/loop.ts (ADR-0165, ADR-0171) with a fake stream: streamed parts are applied as they arrive,
 * nothing runs while an answer waits, a next question is always there, asked questions and a changed topic are noticed,
 * the card stays still while the user speaks, discoveries, talking points, people, a changed plan, the assistant's
 * answers in practice, user actions, failures, saving, the digest and brief, and that off means off.
 * ADR-0175: a run sends at most the newest lines, folds older ones into the summary's note, is given up after 8 s, and a
 * failed run never makes the next request bigger; the next run after a slow one is smaller.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassGoal, CompassLiveRequest, CompassSetup } from '@kite/shared';
import type { CompassRunEnd } from '@/core/compass/client';
import { ensureCompassDigest } from '@/core/compass/digest';
import { createCompassLoop, TICK_MS, type CompassLoopDeps } from '@/core/compass/loop';
import type { Session } from '@/core/storage/types';
import type { Utterance } from '@/core/transcript/transcript';
import { brief, goal, setup } from './helpers';

const GOALS: CompassGoal[] = [
  goal('budget', 'Budget', {
    priority: 0,
    questions: ['What range have you set aside for this?'],
  }),
  goal('timeline', 'Timeline', {
    priority: 1,
    questions: ['When would you like this to be running?'],
  }),
  goal('support', 'Support hours', { kind: 'say', priority: 2 }),
];

const SETUP: CompassSetup = setup(GOALS);

/** One streamed run the test controls. */
interface Run {
  /** The request. */
  body: CompassLiveRequest;
  /** Sends the text so far. */
  text: (text: string) => void;
  /** Ends the run. */
  end: (end: CompassRunEnd) => void;
  /** Its abort signal. */
  signal: AbortSignal;
}

const DONE: CompassRunEnd = {
  ok: true,
  usage: {
    input_tokens: 10,
    output_tokens: 5,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 3,
  },
  ms: 1,
};

/**
 * A whole reply.
 *
 * @param over Fields to change.
 * @returns Its JSON text.
 */
const reply = (over: object = {}) =>
  JSON.stringify({
    goals: [
      {
        id: 'budget',
        status: 'achieved',
        correction: false,
        evidence: [{ lineId: 'u1', quote: 'about forty thousand' }],
        note: '',
        answer: '~40k',
      },
    ],
    facts: [
      {
        key: 'Budget',
        value: '40 thousand',
        evidence: { lineId: 'u1', quote: 'about forty thousand' },
      },
    ],
    discovered: [],
    askUsed: null,
    pointsNotMade: ['support'],
    askNext: {
      text: 'Who signs it off?',
      goalId: 'timeline',
      why: 'next',
      confidence: 0.9,
      alternatives: [],
    },
    say: null,
    people: [],
    warning: null,
    summary: 'They have forty thousand.',
    silent: false,
    ...over,
  });

/** What a test needs. */
interface Rig {
  /** The loop's dependencies. */
  deps: CompassLoopDeps;
  /** The transcript's lines (change them, then call changed()). */
  lines: Utterance[];
  /** Tells the loop the transcript changed. */
  changed: () => void;
  /** The runs so far. */
  runs: Run[];
  /** Whether an answer waits. */
  waiting: Record<'value', boolean>;
  /** The saved states. */
  saved: ReturnType<typeof vi.fn>;
  /** The call log. */
  notes: Record<string, unknown>[];
}

/**
 * Makes a rig.
 *
 * @returns The rig.
 */
function rig(): Rig {
  const lines: Utterance[] = [];
  const listeners = new Set<() => void>();
  const runs: Run[] = [];
  const waiting = { value: false };
  const saved = vi.fn(() => Promise.resolve());
  const notes: Record<string, unknown>[] = [];
  const deps: CompassLoopDeps = {
    callId: 'call',
    sessionId: 'session',
    setup: SETUP,
    startedAt: Date.now(),
    transcript: {
      lines: () => lines,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    onDevice: () => false,
    voiceNames: () => ({}),
    answers: () => [],
    answerWaiting: () => waiting.value,
    brief: (plan) => Promise.resolve(brief(plan.goals)),
    saveTranscript: true,
    stream: (body, onText, signal) =>
      new Promise((resolve) => {
        runs.push({ body, text: onText, end: resolve, signal });
        signal.addEventListener('abort', () => resolve({ ok: false, code: 'retry_later' }));
      }),
    save: saved,
    note: (fields) => notes.push(fields),
    onChange: () => undefined,
  };
  return {
    deps,
    lines,
    changed: () => listeners.forEach((listener) => listener()),
    runs,
    waiting,
    saved,
    notes,
  };
}

/**
 * A long enough finished line.
 *
 * @param id   Its id.
 * @param text The words.
 * @returns The line.
 */
const line = (
  id = 'u1',
  text = 'Well we have set aside about forty thousand for this project in the new year',
): Utterance => ({
  id,
  speaker: 'them',
  text,
  tStart: Date.now() - 3_000,
  tEnd: Date.now() - 1_000,
  final: true,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/**
 * Starts a loop with one ended turn and waits for its first run.
 *
 * @param test The rig.
 * @returns The loop.
 */
async function startedLoop(test: Rig) {
  const loop = createCompassLoop(test.deps);
  test.lines.push(line());
  loop.start();
  await vi.advanceTimersByTimeAsync(TICK_MS * 2);
  return loop;
}

describe('a run', () => {
  it('sends the new lines and applies each part as it arrives', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    expect(test.runs).toHaveLength(1);
    expect(test.runs[0]!.body).toMatchObject({ trigger: 'turn-end', run: 1, hold: false });
    expect(test.runs[0]!.body.lines.map((one) => one.id)).toEqual(['u1']);
    const text = reply();
    test.runs[0]!.text(text.slice(0, text.indexOf('"facts"')));
    expect(loop.panel()).toMatchObject({ done: 1, status: 'thinking' });
    expect(loop.panel().facts).toEqual([]);
    // A question is on screen from the first second; the model's own comes once that one could be read.
    expect(loop.panel().askNext?.text).toBe('What range have you set aside for this?');
    test.runs[0]!.text(text);
    // ADR-0175: within the run's 8 s.
    await vi.advanceTimersByTimeAsync(6_000);
    expect(loop.panel().goals[0]).toMatchObject({ status: 'achieved', answer: '~40k' });
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(loop.panel().askNext).toMatchObject({ text: 'Who signs it off?', why: 'next' });
    expect(loop.panel().status).toBe('listening');
    expect(loop.state()).toMatchObject({ run: 1, summary: 'They have forty thousand.' });
    expect(test.saved).toHaveBeenCalled();
    expect(test.notes.at(-1)).toMatchObject({
      trigger: 'turn-end',
      outcome: 'applied',
      input: 10,
      them: 1,
      assistant: 0,
    });
    expect(JSON.stringify(test.notes)).not.toContain('forty');
    loop.stop();
  });

  it('does not send the same lines twice', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    test.runs[0]!.text(reply());
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(test.runs).toHaveLength(1);
    loop.stop();
  });

  it('waits while an answer waits for its first word', async () => {
    const test = rig();
    test.waiting.value = true;
    const loop = await startedLoop(test);
    expect(test.runs).toHaveLength(0);
    test.waiting.value = false;
    await vi.advanceTimersByTimeAsync(TICK_MS * 2);
    expect(test.runs).toHaveLength(1);
    loop.stop();
  });

  it('is given up after 8 s; its lines are folded into the summary, not sent again, and the next run is smaller', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(test.runs[0]!.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(test.runs[0]!.signal.aborted).toBe(true);
    expect(test.notes.at(-1)).toMatchObject({ outcome: 'failed', code: 'too_slow', small: false });
    test.lines.push(line('u2', 'and we would also like to see a small pilot first before we sign'));
    test.changed();
    await vi.advanceTimersByTimeAsync(TICK_MS * 4);
    // ADR-0175: a failure never makes the next request bigger: only the new line goes, the failed one as a note.
    expect(test.runs[1]!.body.lines.map((one) => one.id)).toEqual(['u2']);
    expect(test.runs[1]!.body.state.summary).toContain('Not read line by line');
    expect(test.runs[1]!.body.state.summary).toContain('about forty thousand');
    test.runs[1]!.text(reply());
    test.runs[1]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(test.notes.at(-1)).toMatchObject({ small: true, outcome: 'applied' });
    loop.stop();
  });

  it('sends at most the newest 8 new lines and folds the older ones into the summary', async () => {
    const test = rig();
    const loop = createCompassLoop(test.deps);
    for (let index = 1; index <= 20; index += 1) {
      test.lines.push(
        line(`u${index}`, `line number ${index} says a few words about the project plan`),
      );
    }
    loop.start();
    await vi.advanceTimersByTimeAsync(TICK_MS * 2);
    const body = test.runs[0]!.body;
    expect(body.lines.map((one) => one.id)).toEqual([
      'u13',
      'u14',
      'u15',
      'u16',
      'u17',
      'u18',
      'u19',
      'u20',
    ]);
    // The last turn before them goes whole (at most 4 lines); the older lines are only a note in the summary.
    expect(body.recent.map((one) => one.id)).toEqual(['u9', 'u10', 'u11', 'u12']);
    expect(body.state.summary).toContain('line number 1 says');
    expect(body.state.summary).toContain('line number 8 says');
    expect(body.state.summary).not.toContain('line number 9 says');
    expect(test.notes.at(-1)).toBeUndefined();
    test.runs[0]!.text(reply({ goals: [], facts: [], summary: 'A project plan was discussed.' }));
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(test.notes.at(-1)).toMatchObject({ lines: 8, recent: 4, folded: 8 });
    // The summary took the note in: the next run sends no note.
    test.lines.push(line('u21', 'and one more line that brings enough new words for another run'));
    test.changed();
    await vi.advanceTimersByTimeAsync(10_000);
    const next = test.runs[1]!.body;
    expect(next.lines.map((one) => one.id)).toEqual(['u21']);
    expect(next.recent.length).toBeLessThanOrEqual(4);
    expect(next.state.summary).toBe('A project plan was discussed.');
    loop.stop();
  });

  it('logs the output tokens per second of a run', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    test.runs[0]!.text(reply().slice(0, 20));
    await vi.advanceTimersByTimeAsync(2_000);
    test.runs[0]!.text(reply());
    test.runs[0]!.end({ ...DONE, usage: { ...DONE.usage, output_tokens: 200 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(test.notes.at(-1)).toMatchObject({ output: 200, tps: 100 });
    loop.stop();
  });

  it('keeps the parts that passed when the JSON breaks off', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    const text = reply();
    test.runs[0]!.text(text.slice(0, text.indexOf('"pointsNotMade"')));
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel()).toMatchObject({ done: 1 });
    expect(test.notes.at(-1)).toMatchObject({ outcome: 'bad-json' });
    loop.stop();
  });

  it('never applies a part with a made-up quote', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    test.runs[0]!.text(reply().replaceAll('about forty thousand', 'about sixty thousand'));
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel()).toMatchObject({ done: 0, facts: [] });
    expect(test.notes.at(-1)!.drops).toContain('quote:');
    loop.stop();
  });

  it('says it is off for the call when it is unavailable, and asks no more', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    test.runs[0]!.end({ ok: false, code: 'disabled' });
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel().status).toBe('disabled');
    test.lines.push(line('u2', 'a lot more words from them that would normally start another run'));
    test.changed();
    loop.tick('budget');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(test.runs).toHaveLength(1);
    loop.stop();
  });

  it('pauses after two failures in a row', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    test.runs[0]!.end({ ok: false, code: 'retry_later' });
    await vi.advanceTimersByTimeAsync(9_000);
    test.lines.push(line('u2', 'a lot more words from them that would normally start another run'));
    test.changed();
    await vi.advanceTimersByTimeAsync(2_000);
    test.runs[1]!.end({ ok: false, code: 'retry_later' });
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel().status).toBe('paused');
    loop.stop();
  });
});

describe('user actions', () => {
  it('Skip, tick and untick change the state, save it and start a run; the card is never empty', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    await vi.advanceTimersByTimeAsync(10_000);
    test.runs[0]!.text(reply());
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel().askNext?.text).toBe('Who signs it off?');
    loop.skip();
    // The next best is there at once: another goal.
    expect(loop.panel().askNext?.text).toBe('Bring up: Support hours');
    await vi.advanceTimersByTimeAsync(0);
    expect(test.runs[1]!.body).toMatchObject({ trigger: 'user-action' });
    expect(test.runs[1]!.body.state.skipped).toEqual([
      { text: 'Who signs it off?', goalId: 'timeline' },
    ]);
    // The same question, again: it stays away, and what is on screen stays.
    await vi.advanceTimersByTimeAsync(7_000);
    test.runs[1]!.text(reply({ goals: [], facts: [] }));
    test.runs[1]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(test.notes.at(-1)!.drops).toContain('ask-skipped');
    expect(loop.panel().askNext?.text).toBe('Bring up: Support hours');
    loop.untick('budget');
    expect(loop.panel().done).toBe(0);
    loop.tick('budget');
    expect(loop.panel().done).toBe(1);
    expect(loop.signals()).toEqual(
      expect.arrayContaining([
        { goal: 'timeline', kind: 'skip', count: 1 },
        { goal: 'budget', kind: 'untick', count: 1 },
        { goal: 'budget', kind: 'tick', count: 1 },
      ]),
    );
    loop.stop();
  });

  it('an untick is not undone by the next run for two minutes', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    test.runs[0]!.text(reply());
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    loop.untick('budget');
    await vi.advanceTimersByTimeAsync(0);
    test.runs[1]!.text(reply());
    test.runs[1]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel().goals[0]!.status).toBe('missing');
    loop.stop();
  });

  it('Other shows another of its questions, and keeps the first one among them', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    await vi.advanceTimersByTimeAsync(10_000);
    test.runs[0]!.text(
      reply({
        goals: [],
        askNext: {
          text: 'Who signs it off?',
          goalId: 'budget',
          why: 'x',
          confidence: 0.9,
          alternatives: [{ text: 'When do you need it?', goalId: 'timeline', why: 'y' }],
        },
      }),
    );
    loop.choose('When do you need it?');
    expect(loop.panel().askNext).toMatchObject({
      text: 'When do you need it?',
      alternatives: [{ text: 'Who signs it off?' }],
    });
    loop.stop();
  });

  it('off stops everything, and the snapshot is empty', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    expect(loop.snapshot()).toContain('Budget');
    loop.setOn(false);
    expect(test.runs[0]!.signal.aborted).toBe(true);
    expect(loop.snapshot()).toBe('');
    test.lines.push(line('u2', 'a lot more words from them that would normally start another run'));
    test.changed();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(test.runs).toHaveLength(1);
    loop.setOn(true);
    await vi.advanceTimersByTimeAsync(TICK_MS * 2);
    expect(test.runs).toHaveLength(2);
    loop.stop();
  });

  it('continues from an earlier call, keeping what this call has shown', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    const previous = {
      ...loop.state(),
      callId: 'before',
      run: 4,
      goals: [
        { id: 'budget', status: 'partial' as const, evidence: [{ lineId: 'u9', quote: 'some' }] },
        { id: 'timeline', status: 'missing' as const, evidence: [] },
        { id: 'support', status: 'achieved' as const, evidence: [{ lineId: 'u8', quote: 'nine' }] },
      ],
      summary: 'Earlier.',
    };
    test.runs[0]!.text(reply());
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    loop.offer(previous);
    expect(loop.panel().canContinue).toBe(true);
    loop.answerOffer(true);
    expect(loop.state().goals.map((one) => one.status)).toEqual([
      'achieved',
      'missing',
      'achieved',
    ]);
    expect(loop.panel().canContinue).toBe(false);
    loop.stop();
  });

  it('saves no quotes when the transcript is not saved', async () => {
    const test = rig();
    test.deps.saveTranscript = false;
    const loop = await startedLoop(test);
    test.runs[0]!.text(reply());
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.stringify(test.saved.mock.calls)).not.toContain('about forty thousand');
    loop.stop();
  });
});

/**
 * A finished line of the user's, said just now.
 *
 * @param id   Its id.
 * @param text The words.
 * @returns The line.
 */
const mine = (id: string, text: string): Utterance => ({
  ...line(id, text),
  speaker: 'you',
  tStart: Date.now(),
  tEnd: Date.now(),
});

describe('without any button', () => {
  it('there is a next question before anything is said, with a why line', async () => {
    const test = rig();
    const loop = createCompassLoop(test.deps);
    loop.start();
    expect(loop.panel().askNext).toMatchObject({
      text: 'What range have you set aside for this?',
      why: 'Opening: budget is still missing',
    });
    expect(loop.panel().missing).toEqual(['Budget', 'Timeline', 'Support hours']);
    loop.stop();
  });

  it('marks the question used when the user asks it in other words, and moves on', async () => {
    const test = rig();
    const loop = createCompassLoop(test.deps);
    loop.start();
    expect(loop.panel().askNext).not.toBeNull();
    test.lines.push(mine('y1', 'So roughly what range did you set aside for the project?'));
    test.changed();
    // Not while they speak: the card stays as it is.
    await vi.advanceTimersByTimeAsync(TICK_MS * 2);
    expect(loop.panel().askNext?.text).toBe('What range have you set aside for this?');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(loop.state().log).toContainEqual(
      expect.objectContaining({ goalId: 'budget', status: 'used' }),
    );
    expect(loop.panel().askNext?.text).toBe('When would you like this to be running?');
    expect(loop.signals()).toContainEqual({ goal: 'budget', kind: 'used', count: 1 });
    loop.stop();
  });

  it('also takes the model’s word for it, when it quotes the user’s own line', async () => {
    const test = rig();
    const loop = createCompassLoop(test.deps);
    loop.start();
    await vi.advanceTimersByTimeAsync(1_000);
    test.lines.push(
      mine('y1', 'And I guess somebody has looked at the money side of all this already then'),
    );
    test.changed();
    await vi.advanceTimersByTimeAsync(4_000);
    const run = test.runs.at(-1)!;
    run.text(
      reply({
        goals: [],
        facts: [],
        askUsed: { lineId: 'y1', quote: 'the money side of all this' },
        askNext: null,
      }),
    );
    run.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.state().log).toContainEqual(
      expect.objectContaining({ goalId: 'budget', status: 'used' }),
    );
    expect(loop.panel().askNext?.text).toBe('When would you like this to be running?');
    loop.stop();
  });

  it('moves on after two turns about something else, and may come back later', async () => {
    const test = rig();
    const loop = createCompassLoop(test.deps);
    loop.start();
    await vi.advanceTimersByTimeAsync(1_000);
    test.lines.push(line('t1', 'Our warehouse in the north has had a lot of trouble lately'));
    test.lines[0]!.tStart = Date.now();
    test.lines[0]!.tEnd = Date.now();
    test.lines.push(mine('y1', 'I see, that sounds hard for everybody there'));
    test.changed();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(loop.panel().askNext?.text).toBe('What range have you set aside for this?');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(loop.panel().askNext?.text).toBe('When would you like this to be running?');
    expect(loop.state().log.find((entry) => entry.goalId === 'budget')!.status).toBe('shown');
    expect(test.notes).toContainEqual({ ask: 'rotated' });
    loop.stop();
  });

  it.each(['sales', 'finance', 'daily-sync', 'interview-candidate'] as const)(
    'keeps the card still while the user speaks (%s)',
    async (meetingType) => {
      const test = rig();
      test.deps.setup = setup(GOALS, { meetingType });
      const loop = await startedLoop(test);
      test.lines.push({
        ...mine('y1', 'Let me tell you a little about how we work with teams'),
        final: false,
      });
      test.changed();
      await vi.advanceTimersByTimeAsync(TICK_MS);
      const before = loop.panel();
      test.runs[0]!.text(reply());
      expect(loop.panel()).toBe(before);
      // The state went on underneath, and shows once they have stopped.
      expect(loop.state().goals[0]!.status).toBe('achieved');
      await vi.advanceTimersByTimeAsync(3_000);
      expect(loop.panel().done).toBe(1);
      loop.stop();
    },
  );

  it('a goal they raise is added as new, and a talking point is shown once for what they said', async () => {
    const test = rig();
    test.deps.setup = setup(GOALS, {
      plan: {
        talkingPoints: [
          {
            id: 'p1',
            kind: 'point',
            text: 'Support is included for six weeks.',
            when: 'they ask about help',
            file: 'offer.txt',
            quote: 'support included',
          },
        ],
        keyTerms: [],
        confirmed: true,
        edits: { added: 0, removed: [], changed: [] },
      },
    });
    const loop = await startedLoop(test);
    test.runs[0]!.text(
      reply({
        discovered: [
          {
            title: 'New year start',
            doneWhen: 'They say what the new year changes for them.',
            question: 'What changes in the new year?',
            evidence: { lineId: 'u1', quote: 'in the new year' },
          },
        ],
        say: { pointId: 'p1', evidence: { lineId: 'u1', quote: 'for this project' } },
      }),
    );
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel().goals.find((one) => one.isNew)?.title).toBe('New year start');
    // ADR-0177: with its id, what calls for it and when it was shown, for the card's moment pop-up.
    expect(loop.panel().say).toMatchObject({
      kind: 'point',
      text: 'Support is included for six weeks.',
      file: 'offer.txt',
      id: 'p1',
      when: 'they ask about help',
    });
    expect(loop.panel().say!.shownAt).toEqual(expect.any(Number));
    // Once the user says it, it goes.
    test.lines.push(mine('y1', 'And support is included for six weeks in that'));
    test.changed();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(loop.panel().say).toBeNull();
    loop.stop();
  });

  it('a wrap-up cue gives the heads-up line and the closing goals first, but not in the first minutes', async () => {
    const test = rig();
    test.deps.setup = setup(GOALS, {
      plannedMinutes: 30,
      playbook: { ...SETUP.playbook!, closingGoalIds: ['timeline'] },
    });
    const loop = createCompassLoop(test.deps);
    loop.start();
    test.lines.push(line('t1', 'Hi there, thanks for your time today'));
    test.changed();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(loop.panel().warning).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    test.lines.push(line('t2', 'Okay, so let’s wrap up, anything else from your side?'));
    test.changed();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(loop.panel().warning).toEqual({
      kind: 'wrap-up',
      text: 'They are wrapping up. Still open: Budget, Timeline and 1 more',
    });
    expect(loop.panel().stage).toBe('Closing');
    loop.skip();
    expect(loop.panel().askNext?.goalId).toBe('timeline');
    loop.stop();
  });

  it('keeps the people of a tracked meeting, and asks for a missing owner', async () => {
    const test = rig();
    test.deps.setup = setup(GOALS, { meetingType: 'daily-sync' });
    const loop = await startedLoop(test);
    const evidence = { lineId: 'u1', quote: 'for this project' };
    test.runs[0]!.text(
      reply({
        goals: [],
        facts: [],
        askNext: null,
        people: [
          {
            name: 'Sam',
            update: true,
            blocker: '',
            evidence,
            actions: [{ text: 'Fix the login test', owner: '', due: '', evidence }],
          },
        ],
      }),
    );
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel().people).toEqual([
      {
        name: 'Sam',
        update: true,
        blocker: '',
        actions: [{ text: 'Fix the login test', owner: '', due: '' }],
      },
    ]);
    loop.skip();
    expect(loop.panel().askNext).toMatchObject({
      text: 'Who takes "Fix the login test"?',
      why: 'This action has no owner',
    });
    loop.stop();
  });
});

describe('ADR-0176: code picks the goal, the model words it', () => {
  it('sends the goal to ask about with its ready question, and the next goals', async () => {
    const test = rig();
    await startedLoop(test);
    expect(test.runs[0]!.body.target).toEqual({
      goalId: 'budget',
      question: 'What range have you set aside for this?',
      others: [
        { goalId: 'timeline', question: 'When would you like this to be running?' },
        { goalId: 'support', question: 'Bring up: Support hours' },
      ],
    });
  });

  it('counts a question about the goal on screen in other words as asked, and the next goal comes', async () => {
    const test = rig();
    const loop = createCompassLoop(test.deps);
    loop.start();
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(loop.panel().askNext?.goalId).toBe('budget');
    await vi.advanceTimersByTimeAsync(11_000);
    test.lines.push(mine('y1', 'So what kind of budget range are we talking about here?'));
    test.changed();
    await vi.advanceTimersByTimeAsync(TICK_MS * 2);
    expect(loop.state().log.find((entry) => entry.goalId === 'budget')!.status).toBe('used');
    // The card itself stays still while the user speaks; underneath, the next goal is up.
    expect(loop.state().askNext?.goalId).toBe('timeline');
    loop.stop();
  });

  it('marks the question asked when they start answering it (its goal becomes partial)', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    expect(loop.panel().askNext?.goalId).toBe('budget');
    await vi.advanceTimersByTimeAsync(11_000);
    test.runs[0]!.text(
      reply({
        goals: [
          {
            id: 'budget',
            status: 'partial',
            correction: false,
            evidence: [{ lineId: 'u1', quote: 'about forty thousand' }],
            note: 'not final',
            answer: '',
          },
        ],
        askNext: null,
      }),
    );
    expect(loop.state().log.find((entry) => entry.goalId === 'budget')!.status).toBe('used');
    expect(loop.panel().askNext?.goalId).toBe('timeline');
    loop.stop();
  });
});

describe('practice (nobody but the user is heard)', () => {
  it('reads the assistant’s answers as the other side, also when nothing new is said, and counts them', async () => {
    const test = rig();
    const answers: { id: string; text: string; at: number }[] = [];
    test.deps.answers = () => answers;
    const loop = createCompassLoop(test.deps);
    test.lines.push(mine('y1', 'Hello, what have you got in mind for this year then?'));
    loop.start();
    await vi.advanceTimersByTimeAsync(4_000);
    const before = test.runs.length;
    answers.push({
      id: 'a1',
      text: '**We have about forty thousand set aside** for this project in the new year, I think.',
      at: Date.now(),
    });
    await vi.advanceTimersByTimeAsync(12_000);
    const run = test.runs.slice(before).find((one) => one.body.lines.some((l) => l.id === 'a:a1'))!;
    expect(run.body.practice).toBe(true);
    expect(run.body.lines.find((one) => one.id === 'a:a1')).toMatchObject({
      speaker: 'them',
      who: 'Them (assistant)',
      text: 'We have about forty thousand set aside for this project in the new year, I think.',
    });
    run.text(
      reply({
        goals: [
          {
            id: 'budget',
            status: 'achieved',
            correction: false,
            evidence: [{ lineId: 'a:a1', quote: 'about forty thousand set aside' }],
            note: '',
            answer: '~40k',
          },
        ],
        facts: [],
      }),
    );
    run.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel()).toMatchObject({ done: 1, practice: true });
    expect(test.notes.at(-1)).toMatchObject({ assistant: 1, them: 0 });
    loop.stop();
  });
});

describe('the plan', () => {
  it('is replaced while the call runs, keeping what was learned, with a new brief', async () => {
    const test = rig();
    const briefs: CompassSetup[] = [];
    test.deps.brief = (plan) => {
      briefs.push(plan);
      return Promise.resolve(brief(plan.goals));
    };
    const loop = await startedLoop(test);
    test.runs[0]!.text(reply());
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    loop.planNotice('drafting');
    expect(loop.panel().plan).toBe('drafting');
    const next = setup([GOALS[0]!, goal('decision', 'Decision maker', { priority: 1 })]);
    loop.setPlan(next, 'ready');
    expect(loop.panel()).toMatchObject({ plan: 'ready', done: 1, total: 2 });
    expect(briefs.at(-1)).toBe(next);
    // "Plan ready" goes by itself.
    await vi.advanceTimersByTimeAsync(2 * 60_000 + 1_000);
    expect(loop.panel().plan).toBeNull();
    loop.stop();
  });
});

describe('ensureCompassDigest', () => {
  const session = {
    id: 's',
    compass: { ...SETUP, meetingType: 'interview-candidate' },
  } as unknown as Session;

  it('asks once for a set of documents, with the CV in an interview, and keeps the digest', async () => {
    vi.useRealTimers();
    const request = vi.fn(() =>
      Promise.resolve({
        ok: true as const,
        data: { digest: 'Notes', usage: DONE.ok ? DONE.usage : ({} as never), ms: 1 },
      }),
    );
    let stored: { fingerprint: string; text: string; createdAt: number } | undefined;
    const deps = {
      request,
      compassDocuments: () =>
        Promise.resolve([
          { id: 'd', sessionId: 's', name: 'Brief', text: 'Own', chars: 3, addedAt: 1 },
        ]),
      documents: () =>
        Promise.resolve([
          { id: 'r', sessionId: 's', name: 'CV', text: 'Cv', chars: 2, addedAt: 1, kind: 'resume' },
          { id: 'o', sessionId: 's', name: 'Other', text: 'No', chars: 2, addedAt: 2 },
        ] as never),
      session: () => Promise.resolve({ ...session, compassDigest: stored } as Session),
      update: ((_id: string, changes: { compassDigest: typeof stored }) => {
        stored = changes.compassDigest;
        return Promise.resolve(session);
      }) as never,
      now: () => 7,
    };
    expect(await ensureCompassDigest(session, deps)).toBe('Notes');
    expect(await ensureCompassDigest(session, deps)).toBe('Notes');
    expect(request).toHaveBeenCalledTimes(1);
    const calls = request.mock.calls as unknown as [{ documents: { name: string }[] }][];
    expect(calls[0]![0].documents.map((document) => document.name)).toEqual(['CV', 'Brief']);
  });

  it('gives an empty digest when it cannot be written, and never rejects', async () => {
    vi.useRealTimers();
    const digest = await ensureCompassDigest(session, {
      compassDocuments: () => Promise.reject(new Error('no storage')),
    });
    expect(digest).toBe('');
  });
});
