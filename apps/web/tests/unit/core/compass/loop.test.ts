/**
 * Tests src/core/compass/loop.ts (ADR-0165) with a fake stream: streamed parts are applied as they arrive, nothing runs
 * while an answer waits, user actions, failures, saving, the digest and brief, and that off means off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassLiveRequest, CompassSetup } from '@kite/shared';
import type { CompassRunEnd } from '@/core/compass/client';
import { ensureCompassDigest } from '@/core/compass/digest';
import { createCompassLoop, TICK_MS, type CompassLoopDeps } from '@/core/compass/loop';
import type { Session } from '@/core/storage/types';
import type { Utterance } from '@/core/transcript/transcript';

const SETUP: CompassSetup = {
  enabled: true,
  meetingType: 'sales',
  goal: 'Agree on a pilot',
  goals: [
    { id: 'budget', label: 'Budget', kind: 'learn', priority: 0 },
    { id: 'support', label: 'Support hours', kind: 'say', priority: 0 },
  ],
  docIds: [],
};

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
      },
    ],
    facts: [
      {
        key: 'Budget',
        value: '40 thousand',
        evidence: { lineId: 'u1', quote: 'about forty thousand' },
      },
    ],
    pointsNotMade: ['support'],
    askNext: {
      text: 'Who signs it off?',
      goalId: 'support',
      why: 'next',
      confidence: 0.9,
      alternatives: [],
    },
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
    brief: () =>
      Promise.resolve({
        meetingType: 'sales' as const,
        goal: SETUP.goal,
        goals: SETUP.goals,
        instructions: '',
        company: '',
        role: '',
        description: '',
        themName: '',
        digest: '',
        sessionSummary: '',
      }),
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
    test.runs[0]!.text(text);
    expect(loop.panel().askNext?.text).toBe('Who signs it off?');
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel().status).toBe('listening');
    expect(loop.state()).toMatchObject({ run: 1, summary: 'They have forty thousand.' });
    expect(test.saved).toHaveBeenCalled();
    expect(test.notes.at(-1)).toMatchObject({ trigger: 'turn-end', outcome: 'applied', input: 10 });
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

  it('is given up after 12 s and the lines are sent again', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(test.runs[0]!.signal.aborted).toBe(true);
    test.lines.push(line('u2', 'and we would also like to see a small pilot first before we sign'));
    test.changed();
    await vi.advanceTimersByTimeAsync(TICK_MS * 4);
    expect(test.runs[1]!.body.lines.map((one) => one.id)).toEqual(['u1', 'u2']);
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
    loop.refresh();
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
  it('Used, Skip and Undo change the state, save it and start a run', async () => {
    const test = rig();
    const loop = await startedLoop(test);
    test.runs[0]!.text(reply());
    test.runs[0]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    loop.skip();
    expect(loop.panel().askNext).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(test.runs[1]!.body).toMatchObject({ trigger: 'user-action' });
    expect(test.runs[1]!.body.state.skipped).toEqual(['Who signs it off?']);
    // The same question, again: it stays away.
    test.runs[1]!.text(reply({ goals: [], facts: [] }));
    test.runs[1]!.end(DONE);
    await vi.advanceTimersByTimeAsync(0);
    expect(loop.panel().askNext).toBeNull();
    loop.undo('budget');
    expect(loop.panel().done).toBe(0);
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
    expect(loop.state().goals.map((goal) => goal.status)).toEqual(['achieved', 'achieved']);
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
