/**
 * Tests for apps/web/src/features/live/useLiveAnswers.ts (ADR-0154): only an answer that was really shown marks the
 * other person's question as answered. A press after an answer that failed (an error), came back with no answer
 * text (after its silent retry), or was labelled "nothing to answer" asks the same question again; a press after a
 * real answer re-shows that card (ADR-0147, no double answers: unchanged). ADR-0173: on one's own with the assistant,
 * the second try of a question that came back empty says a reply is waited for, and a second "none" hides no text.
 * ADR-0175: the first try says it too, and a few stray words on the other side's channel do not end "on one's own". The hook runs for real in happy-dom with a
 * real transcript; the answer requests go to a fake runner the test answers by hand. All content is invented.
 *
 * @vitest-environment happy-dom
 */
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnswerMeta, AnswerRequest } from '@kite/shared';
import type { RunHandlers } from '@/core/answer/answerClient';
import type { Session } from '@/core/storage/types';
import { createTranscript, type Transcript } from '@/core/transcript/transcript';

/** The fake runner's requests, in order: their handlers, for the test to answer. */
const runs = vi.hoisted(() => [] as RunHandlers[]);
/** The requests themselves, in the same order. */
const requests = vi.hoisted(() => [] as AnswerRequest[]);

vi.mock('@/core/answer/answerClient', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createAnswerRunner: () => ({
    run: (request: AnswerRequest, _pressedAt: number, handlers: RunHandlers) => {
      requests.push(request);
      runs.push(handlers);
    },
    cancel: () => undefined,
    busy: () => false,
  }),
}));
vi.mock('@/core/answer/warm', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  warmSession: async () => undefined,
}));
vi.mock('@/core/answer/keepWarm', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startKeepWarm: () => ({ stop: () => undefined, noteActivity: () => undefined }),
}));
vi.mock('@/core/answer/keepAlive', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startKeepAlive: () => () => undefined,
}));
vi.mock('@/core/answer/callMemory', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requestCallMemory: async () => null,
}));
vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPlatform: () => ({ kind: 'browser', hotkeyModifier: () => 'Ctrl' }),
  isMacComputer: () => false,
}));

const { useLiveAnswers } = await import('@/features/live/useLiveAnswers');

/** The hook's result, as the test drives it. */
type Answers = ReturnType<typeof useLiveAnswers>;

/** An invented interview session. */
const SESSION = {
  id: 'session-1',
  type: 'interview',
  company: 'Pinecrest',
  role: 'Platform engineer',
  description: 'An invented interview.',
  instructions: '',
  preferences: {
    language: 'en',
    model: 'fast',
    style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
    keyTerms: '',
  },
  saveTranscript: false,
  autoAnswer: false,
  createdAt: 1,
  status: 'live',
  lastActiveAt: null,
} as unknown as Session;

/** Saves nothing (the answers' own storage is not under test). */
const STORE = {
  save: async () => undefined,
  rate: async () => undefined,
  report: async () => undefined,
  note: async () => undefined,
};

/** A finished reply's details, with nothing remarkable in them. */
const DONE = {
  usage: {
    input_tokens: 100,
    output_tokens: 20,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  },
};

let container: HTMLDivElement;
let root: Root;
let transcript: Transcript;
let api: Answers;
const START = Date.now() - 60_000;

/**
 * Runs the hook (the props never change).
 *
 * @returns Nothing.
 */
function Probe() {
  const answers = useLiveAnswers({
    session: SESSION,
    documents: [],
    transcript,
    callStartedAt: START,
    callId: 'call-1',
    store: STORE,
    rules: 'newest',
    themConnected: true,
  });
  // Handed to the test after each render (never during it).
  useEffect(() => {
    api = answers;
  });
  return null;
}

/**
 * Lets promises and React settle.
 */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

/**
 * Presses Answer and lets the press finish.
 */
async function press(): Promise<void> {
  await act(async () => api.answer('hotkey'));
  await settle();
}

/**
 * Answers one request (its handlers are called as a real reply would call them).
 *
 * @param run   The request.
 * @param reply What the reply does.
 */
async function reply(run: RunHandlers, reply: (handlers: RunHandlers) => void): Promise<void> {
  await act(async () => reply(run));
  await settle();
}

/**
 * Adds a final line of the other person's.
 *
 * @param text    Its words (invented).
 * @param seconds When it ended, s after the call started.
 */
function them(text: string, seconds: number): void {
  transcript.addFinal({
    speaker: 'them',
    text,
    tStart: START + (seconds - 3) * 1_000,
    tEnd: START + seconds * 1_000,
    endOfTurn: true,
  });
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  runs.length = 0;
  requests.length = 0;
  transcript = createTranscript();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Probe />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('useLiveAnswers: only a shown answer marks the question answered (ADR-0154)', () => {
  it('after an error, and after "nothing to answer", a press asks the same question again', async () => {
    them('What is your notice period at Quillstone?', 10);
    await press();
    expect(runs).toHaveLength(1);

    // The request fails: the card shows the error, not an answer.
    await reply(runs[0]!, (handlers) => handlers.onError({ code: 'internal', message: 'offline' }));
    await press();
    expect(runs).toHaveLength(2);

    // This time the model says there is nothing to answer.
    await reply(runs[1]!, (handlers) => {
      handlers.onMeta?.({ type: 'none' } as unknown as AnswerMeta);
      handlers.onDone('', DONE as never, {} as never);
    });
    await press();
    expect(runs).toHaveLength(3);

    // A real answer: from now on a press shows it again instead of asking (ADR-0147: no double answers).
    await reply(runs[2]!, (handlers) => {
      handlers.onMeta?.({ type: 'technical' } as unknown as AnswerMeta);
      handlers.onText('Four weeks, and I can start earlier.\n- An invented answer.');
      handlers.onDone(
        'Four weeks, and I can start earlier.\n- An invented answer.',
        DONE as never,
        {} as never,
      );
    });
    await press();
    expect(runs).toHaveLength(3);
    expect(api.entries.filter((entry) => entry.status === 'done')).toHaveLength(1);
  });

  it('after a reply with no answer text (and its silent retry), a press asks again', async () => {
    them('How would you migrate the Tidepool service?', 10);
    await press();
    expect(runs).toHaveLength(1);
    // No answer text: asked again once, silently, on the same card (ADR-0107/0112).
    await reply(runs[0]!, (handlers) => handlers.onDone('', DONE as never, {} as never));
    expect(runs).toHaveLength(2);
    // Empty again: the card goes, with its notice.
    await reply(runs[1]!, (handlers) => handlers.onDone('', DONE as never, {} as never));
    expect(api.entries).toHaveLength(0);
    // Before ADR-0154 this press said "Nothing new to answer".
    await press();
    expect(runs).toHaveLength(3);
  });

  it('on one’s own, the first try already says a reply is waited for; an empty one is asked again the same way, and its text is shown whatever its label', async () => {
    await act(async () => api.chat('Our platform cuts the reporting time by half.'));
    await settle();
    expect(requests).toHaveLength(1);
    // ADR-0175: on the first try too.
    expect(requests[0]).toMatchObject({ mode: 'chat', mustReply: true });
    // A role-play: the user's line asks nothing, so the model writes its two hidden lines alone.
    const none = (handlers: RunHandlers) => {
      handlers.onMeta?.({ type: 'none' } as unknown as AnswerMeta);
      handlers.onDone('', DONE as never, {} as never);
    };
    await reply(runs[0]!, none);
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({ mode: 'chat', mustReply: true });
    await reply(runs[1]!, (handlers) => {
      handlers.onMeta?.({ type: 'none' } as unknown as AnswerMeta);
      handlers.onText('That sounds good. What does it cost?');
      handlers.onDone('That sounds good. What does it cost?', DONE as never, {} as never);
    });
    expect(api.entries.map((entry) => [entry.text, entry.status])).toEqual([
      ['That sounds good. What does it cost?', 'done'],
    ]);
  });

  it('a stray word on the other side’s channel does not end "on one’s own" (ADR-0175)', async () => {
    them('you', 5);
    await act(async () => api.chat('Hello, I am calling about the analyst role.'));
    await settle();
    expect(requests[0]).toMatchObject({ mode: 'chat', mustReply: true });
  });

  it('in a call with another person the first and second tries are as they were', async () => {
    them('We are ready when you are.', 5);
    await act(async () => api.chat('Let me pull up my notes.'));
    await settle();
    expect(requests[0]).not.toHaveProperty('mustReply');
    await reply(runs[0]!, (handlers) => {
      handlers.onMeta?.({ type: 'none' } as unknown as AnswerMeta);
      handlers.onDone('', DONE as never, {} as never);
    });
    expect(requests).toHaveLength(2);
    expect(requests[1]).not.toHaveProperty('mustReply');
    await reply(runs[1]!, (handlers) => {
      handlers.onMeta?.({ type: 'none' } as unknown as AnswerMeta);
      handlers.onDone('', DONE as never, {} as never);
    });
    expect(api.entries).toEqual([]);
  });

  it('a real answer stays answered, and a new question after it still gets its own answer', async () => {
    them('Why do you want to join Pinecrest?', 10);
    await press();
    await reply(runs[0]!, (handlers) => {
      handlers.onText('Because of the team.\n- An invented answer.');
      handlers.onDone('Because of the team.\n- An invented answer.', DONE as never, {} as never);
    });
    await press();
    expect(runs).toHaveLength(1);
    them('And what about on-call work?', 30);
    await press();
    expect(runs).toHaveLength(2);
  });
});
