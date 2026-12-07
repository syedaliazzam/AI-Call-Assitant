/**
 * Tests apps/web/src/features/live/useCompassChat.ts and the body it builds (src/core/compass/chatRequest.ts),
 * ADR-0180 fixes of 8 Dec 2026: every body passes the route's own check (parseCompassChat) with a 20,000-character
 * summary, 5,000-character instructions, a 3,000-character line, 2,500 lines, an old 'technical' meeting type and
 * 25 exchanges; Retry always sends a new request, even when the command arrives through a copy of the controls
 * from before the failure, and leaves exactly one copy of the question; an empty or failed reply is never sent
 * back to the model; "no transcript yet" follows the live line count. Rendered in happy-dom with a fake stream.
 * Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassChatRequest } from '@kite/shared';
import type { CompassChatEnd } from '@/core/compass/client';
import type { Session } from '@/core/storage/types';
import type { Transcript, Utterance } from '@/core/transcript/transcript';
import { parseCompassChat } from '@/server/compass/validate';
import { useCompassChat, type CompassChatControls } from '@/features/live/useCompassChat';

vi.mock('@/platform', () => ({ getPlatform: () => ({ setCompassHotkey: () => undefined }) }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** When the call connected. */
const START = 1_000_000;

/**
 * A transcript with the given lines that can grow.
 *
 * @param count How many lines to start with.
 * @returns The transcript and a function that adds a line.
 */
function fakeTranscript(count: number) {
  let lines: Utterance[] = Array.from({ length: count }, (_, index) => ({
    id: `u${index + 1}`,
    speaker: index % 2 ? 'you' : 'them',
    text: `line ${index + 1}`,
    tStart: START + index * 1_000,
  })) as Utterance[];
  const listeners = new Set<() => void>();
  const transcript = {
    lines: () => lines,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as Transcript;
  const add = (text: string) => {
    lines = [
      ...lines,
      { id: `u${lines.length + 1}`, speaker: 'them', text, tStart: START } as Utterance,
    ];
    for (const listener of listeners) listener();
  };
  const replace = (next: Utterance[]) => {
    lines = next;
  };
  return { transcript, add, replace };
}

/** A session with Compass on. */
const SESSION = {
  id: 's1',
  type: 'general',
  company: 'Acme',
  role: 'Buyer',
  description: 'A first call.',
  instructions: 'Be brief.',
  compass: { enabled: true },
} as unknown as Session;

/** The stream's results, in order; then the requests it was given. */
let results: CompassChatEnd[];
let bodies: CompassChatRequest[];

const stream = vi.fn(
  async (body: CompassChatRequest, onText: (text: string) => void): Promise<CompassChatEnd> => {
    bodies.push(body);
    const result = results.shift() ?? { ok: true, text: 'An answer.', cut: false, ms: 5 };
    if (result.ok) onText(result.text);
    return result;
  },
);
const access = async () => ({ allowed: true, ready: true });

/** The controls after each render. */
let controls: CompassChatControls;

/**
 * Renders the hook.
 *
 * @param props.session    The session.
 * @param props.transcript The transcript.
 * @returns Nothing (the controls are in `controls`).
 */
function Harness({ session, transcript }: { session: Session; transcript: Transcript }) {
  const chat = useCompassChat({
    session,
    transcript,
    callStartedAt: START,
    callId: 'call-1',
    stream,
    access,
  });
  useEffect(() => {
    controls = chat;
  });
  return null;
}

/**
 * Renders the hook and waits for the access check.
 *
 * @param session    The session.
 * @param transcript The transcript.
 */
async function mount(session: Session, transcript: Transcript) {
  await act(async () => root.render(<Harness session={session} transcript={transcript} />));
  await act(async () => undefined);
  expect(controls.state.enabled).toBe(true);
}

/**
 * Sends a question and waits for its reply.
 *
 * @param question The question.
 */
async function ask(question: string) {
  await act(async () => controls.send(question));
}

beforeEach(() => {
  results = [];
  bodies = [];
  stream.mockClear();
});

describe('the request body', () => {
  it('always passes the route’s check, whatever the session holds', async () => {
    const { transcript, replace } = fakeTranscript(2_500);
    const lines = transcript.lines().slice() as Utterance[];
    lines[lines.length - 1] = { ...lines[lines.length - 1]!, text: `${'a'.repeat(2_999)}Z` };
    replace(lines);
    const session = {
      ...SESSION,
      instructions: 'i'.repeat(5_000),
      description: 'd'.repeat(5_000),
      documentsSummary: { text: 's'.repeat(20_000) },
      compass: { enabled: true, meetingType: 'technical' },
    } as unknown as Session;
    await mount(session, transcript);
    await ask('What should I ask next?');
    const body = bodies[0]!;
    expect(parseCompassChat(JSON.parse(JSON.stringify(body)))).toMatchObject({ ok: true });
    expect(body.brief.meetingType).toBe('project');
    expect(body.brief.instructions).toHaveLength(5_000);
    expect(body.brief.documentsSummary).toHaveLength(1_500);
    expect(body.lines).toHaveLength(2_000);
    // The newest lines, the long one cut to its newest words.
    expect(body.lines.at(-1)!.id).toBe('u2500');
    expect(body.lines.at(-1)!.text).toHaveLength(2_000);
    expect(body.lines.at(-1)!.text.endsWith('Z')).toBe(true);
  });

  it('stays valid after 25 exchanges: the newest messages, starting with a question', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    for (let turn = 1; turn <= 25; turn += 1) await ask(`Question ${turn}`);
    await ask('Question 26');
    const body = bodies.at(-1)!;
    expect(parseCompassChat(JSON.parse(JSON.stringify(body)))).toMatchObject({ ok: true });
    expect(body.messages.length).toBeLessThanOrEqual(38);
    expect(body.messages[0]!.role).toBe('user');
    expect(body.messages.at(-1)).toEqual({ role: 'assistant', text: 'An answer.' });
    expect(controls.state.messages).toHaveLength(52);
  });
});

describe('Retry', () => {
  it('sends a new request and leaves one copy of the question', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    results = [{ ok: false, failure: 'retry_later' }];
    // The controls as the overlay's command handler held them before the failure.
    const before = controls;
    await ask('What is left?');
    expect(controls.state.status).toBe('error');
    expect(controls.state.error).toBe('retry_later');
    await act(async () => before.retry());
    expect(stream).toHaveBeenCalledTimes(2);
    expect(controls.state.status).toBe('idle');
    expect(controls.state.messages).toEqual([
      { role: 'user', text: 'What is left?' },
      { role: 'assistant', text: 'An answer.' },
    ]);
    // The retried request carries no trace of the failed attempt.
    expect(bodies[1]!.messages).toEqual([]);
    expect(bodies[1]!.question).toBe('What is left?');
  });

  it('never sends an empty or failed reply back to the model', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    await ask('First?');
    results = [{ ok: false, failure: 'timeout' }];
    await ask('Second?');
    await ask('Third?');
    expect(bodies[2]!.messages).toEqual([
      { role: 'user', text: 'First?' },
      { role: 'assistant', text: 'An answer.' },
      { role: 'user', text: 'Second?' },
    ]);
    expect(parseCompassChat(JSON.parse(JSON.stringify(bodies[2])))).toMatchObject({ ok: true });
  });

  it('marks a reply that stopped at its limit', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    results = [{ ok: true, text: 'Long answer', cut: true, ms: 5 }];
    await ask('More detail');
    expect(controls.state.messages.at(-1)).toEqual({
      role: 'assistant',
      text: 'Long answer',
      cut: true,
    });
  });
});

describe('no transcript yet', () => {
  it('follows the live line count', async () => {
    const { transcript, add } = fakeTranscript(0);
    await mount(SESSION, transcript);
    expect(controls.state.noTranscript).toBe(true);
    await act(async () => add('Hello there'));
    expect(controls.state.noTranscript).toBe(false);
  });
});
