/**
 * Tests apps/web/src/features/live/useCompassChat.ts and the body it builds (src/core/compass/chatRequest.ts),
 * ADR-0180 fixes of 8 Dec 2026: every body passes the route's own check (parseCompassChat) with a 20,000-character
 * summary, 5,000-character instructions, a 3,000-character line, 2,500 lines, an old 'technical' meeting type and
 * 25 exchanges; Retry always sends a new request, even when the command arrives through a copy of the controls
 * from before the failure, and leaves exactly one copy of the question; an empty or failed reply is never sent
 * back to the model; "no transcript yet" follows the live line count. ADR-0182: the CV's first 4,000 characters are
 * sent; Clear aborts the reply in progress; in practice the assistant's answers said on the call are "Them
 * (assistant)" lines and its private answers are left out; each voice keeps its name. ADR-0187: a reply's call
 * status is kept with its time (also when the reply had no words); refreshStatus() asks "status only" without
 * touching the chat and a question cancels it; the early and practice flags follow the transcript and the clock.
 * ADR-0196: the chat asks Opus until another model is picked; a pick is remembered and goes with the next question;
 * a reply cut at its limit without a status keeps the previous status.
 * Rendered in happy-dom with a fake stream. Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassChatRequest } from '@kite/shared';
import { practiceAnswers } from '@/core/compass/chatRequest';
import type { CompassChatEnd } from '@/core/compass/client';
import type { AssistantAnswer } from '@/core/compass/lines';
import type { Session } from '@/core/storage/types';
import type { Transcript, Utterance } from '@/core/transcript/transcript';
import { parseCompassChat } from '@/server/compass/validate';
import { useCompassChat, type CompassChatControls } from '@/features/live/useCompassChat';

vi.mock('@/platform', () => ({
  getPlatform: () => ({ setCompassHotkey: () => Promise.resolve(null) }),
}));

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
  async (
    body: CompassChatRequest,
    onText: (text: string) => void,
    // The request's abort signal (the Clear test reads it).
    _signal?: AbortSignal,
  ): Promise<CompassChatEnd> => {
    bodies.push(body);
    const result = results.shift() ?? { ok: true, text: 'An answer.', cut: false, ms: 5 };
    if (result.ok) onText(result.text);
    return result;
  },
);
const access = async () => ({ allowed: true, ready: true });

/** The controls after each render. */
let controls: CompassChatControls;

/** ADR-0182: what LiveAnswers passes besides the session and transcript. */
interface Extra {
  /** The CV's text. */
  resume?: string;
  /** The names given to the other side's voices. */
  voiceNames?: Record<string, string>;
  /** The assistant's answers said on the call. */
  answers?: AssistantAnswer[];
}

/**
 * Renders the hook.
 *
 * @param props.session    The session.
 * @param props.transcript The transcript.
 * @param props.extra      CV, voice names and answers.
 * @returns Nothing (the controls are in `controls`).
 */
function Harness({
  session,
  transcript,
  extra,
}: {
  session: Session;
  transcript: Transcript;
  extra: Extra;
}) {
  const chat = useCompassChat({
    session,
    transcript,
    callStartedAt: START,
    callId: 'call-1',
    stream,
    access,
    ...extra,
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
 * @param extra      CV, voice names and answers.
 */
async function mount(session: Session, transcript: Transcript, extra: Extra = {}) {
  await act(async () =>
    root.render(<Harness session={session} transcript={transcript} extra={extra} />),
  );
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

  it('sends the CV’s first 4,000 characters (ADR-0182, C-14), and none when there is no CV', async () => {
    const { transcript } = fakeTranscript(3);
    await mount(SESSION, transcript, { resume: `Ten years in harbours. ${'r'.repeat(10_000)}` });
    await ask('How do I pitch my experience?');
    const body = bodies[0]!;
    expect(body.brief.resume).toHaveLength(4_000);
    expect(body.brief.resume!.startsWith('Ten years in harbours.')).toBe(true);
    expect(parseCompassChat(JSON.parse(JSON.stringify(body)))).toMatchObject({ ok: true });
    act(() => root.unmount());
    root = createRoot(host);
    await mount(SESSION, transcript);
    await ask('And now?');
    expect(bodies[1]!.brief).not.toHaveProperty('resume');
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

describe('Clear', () => {
  it('aborts the reply in progress, empties the chat, and a late reply changes nothing', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    let signal: AbortSignal | undefined;
    let finish: (end: CompassChatEnd) => void = () => undefined;
    stream.mockImplementationOnce(async (body, _onText, given) => {
      bodies.push(body);
      signal = given;
      return new Promise<CompassChatEnd>((resolve) => {
        finish = resolve;
      });
    });
    await act(async () => controls.send('Still thinking?'));
    expect(controls.state.status).toBe('streaming');
    await act(async () => controls.clear());
    expect(signal!.aborted).toBe(true);
    expect(controls.state).toMatchObject({ status: 'idle', messages: [], draft: '' });
    await act(async () => finish({ ok: true, text: 'Too late.', cut: false, ms: 1 }));
    expect(controls.state.messages).toEqual([]);
  });
});

describe('practice and speakers (ADR-0182, C-18)', () => {
  it('in practice, the assistant’s answers said on the call are "Them (assistant)", in time order', async () => {
    const { transcript, replace } = fakeTranscript(0);
    replace([
      { id: 'y1', speaker: 'you', text: 'Tell me about yourself.', tStart: START + 1_000 },
      { id: 'y2', speaker: 'you', text: 'Why this role?', tStart: START + 9_000 },
    ] as Utterance[]);
    const answers = practiceAnswers([
      // Said on the call (the role-play's other side).
      {
        id: 'a1',
        mode: 'answer',
        status: 'done',
        text: '**I build** harbours.',
        askedAt: START + 5_000,
      },
      // Private, for the user only: a "what's left?" typed in the main box.
      {
        id: 'a2',
        mode: 'chat',
        status: 'done',
        text: 'PRIVATE: budget is still open.',
        askedAt: START + 6_000,
        meta: { target: 'kite' },
      },
      { id: 'a3', mode: 'screenshot', status: 'done', text: 'Screen text', askedAt: START + 7_000 },
    ]);
    await mount(SESSION, transcript, { answers });
    await ask('How am I doing?');
    const lines = bodies[0]!.lines;
    expect(lines.map((line) => [line.id, line.speaker, line.who ?? null])).toEqual([
      ['y1', 'you', null],
      ['a:a1', 'them', 'Them (assistant)'],
      ['y2', 'you', null],
    ]);
    expect(lines[1]!.text).toBe('I build harbours.');
    expect(JSON.stringify(bodies[0])).not.toContain('PRIVATE');
    expect(parseCompassChat(JSON.parse(JSON.stringify(bodies[0])))).toMatchObject({ ok: true });
  });

  it('outside practice, answers are not sent and each voice keeps its name', async () => {
    const { transcript, replace } = fakeTranscript(0);
    const said = 'one two three four five six seven eight nine ten eleven twelve';
    replace([
      { id: 't1', speaker: 'them', text: said, tStart: START, voice: 0, final: true },
      { id: 't2', speaker: 'them', text: said, tStart: START + 1_000, voice: 1, final: true },
    ] as Utterance[]);
    await mount(SESSION, transcript, {
      voiceNames: { '0': 'Dana', '1': 'Lee' },
      answers: [{ id: 'a1', text: 'An answer.', at: START + 500 }],
    });
    await ask('Who said what?');
    expect(bodies[0]!.lines.map((line) => [line.id, line.who])).toEqual([
      ['t1', 'Dana'],
      ['t2', 'Lee'],
    ]);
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

describe('call status (ADR-0187)', () => {
  /** A status the fake stream returns. */
  const STATUS = { level: 'attention', confidence: 'high', reason: 'Budget open' } as const;

  it('keeps a reply’s status with when it arrived, and a status with no words is still kept', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    results = [{ ok: true, text: 'Ask about budget.', cut: false, ms: 5, status: STATUS }];
    const before = Date.now();
    await ask('How is it going?');
    expect(controls.state.callStatus).toMatchObject(STATUS);
    expect(controls.state.callStatus!.updatedAt).toBeGreaterThanOrEqual(before);
    expect(controls.state.messages.at(-1)!.text).toBe('Ask about budget.');
    results = [{ ok: true, text: '', cut: false, ms: 5, status: { ...STATUS, level: 'on-track' } }];
    await ask('And now?');
    expect(controls.state).toMatchObject({ status: 'error', error: 'empty' });
    expect(controls.state.callStatus!.level).toBe('on-track');
  });

  it('ADR-0196: a reply cut at its limit without a status keeps the previous status', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    results = [{ ok: true, text: 'Ask about budget.', cut: false, ms: 5, status: STATUS }];
    await ask('How is it going?');
    const kept = controls.state.callStatus;
    results = [{ ok: true, text: 'A long reply that stopped', cut: true, ms: 5 }];
    await ask('And now?');
    expect(controls.state.callStatus).toEqual(kept);
    expect(controls.state.messages.at(-1)).toMatchObject({ cut: true });
  });

  it('refreshStatus asks "status only" with the chat so far, and never changes the chat', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    await ask('First?');
    const messages = controls.state.messages;
    let finish: (end: CompassChatEnd) => void = () => undefined;
    stream.mockImplementationOnce(async (body) => {
      bodies.push(body);
      return new Promise<CompassChatEnd>((resolve) => {
        finish = resolve;
      });
    });
    await act(async () => controls.refreshStatus());
    expect(controls.state.statusPending).toBe(true);
    // A second click while it runs sends nothing more.
    await act(async () => controls.refreshStatus());
    expect(stream).toHaveBeenCalledTimes(2);
    expect(bodies[1]!.question).toBe('status only');
    expect(bodies[1]!.messages).toEqual(messages);
    expect(parseCompassChat(JSON.parse(JSON.stringify(bodies[1])))).toMatchObject({ ok: true });
    await act(async () =>
      finish({ ok: true, text: 'HIDDEN TEXT', cut: false, ms: 1, status: STATUS }),
    );
    expect(controls.state.statusPending).toBe(false);
    expect(controls.state.callStatus).toMatchObject(STATUS);
    expect(controls.state.messages).toEqual(messages);
    expect(JSON.stringify(controls.state)).not.toContain('HIDDEN TEXT');
  });

  it('a question cancels a status refresh, whose late reply changes nothing', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    let signal: AbortSignal | undefined;
    let finish: (end: CompassChatEnd) => void = () => undefined;
    stream.mockImplementationOnce(async (body, _onText, given) => {
      bodies.push(body);
      signal = given;
      return new Promise<CompassChatEnd>((resolve) => {
        finish = resolve;
      });
    });
    await act(async () => controls.refreshStatus());
    await ask('What next?');
    expect(signal!.aborted).toBe(true);
    expect(controls.state.statusPending).toBe(false);
    await act(async () => finish({ ok: true, text: '', cut: false, ms: 1, status: STATUS }));
    expect(controls.state.callStatus).toBeUndefined();
  });

  it('is early until the other side said 60 words (the call here is long past 2 minutes)', async () => {
    const { transcript, add } = fakeTranscript(0);
    await mount(SESSION, transcript);
    // The two-minute timer fires at once for a call that connected long ago.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(controls.state.early).toBe(true);
    await act(async () => add(Array.from({ length: 60 }, (_, at) => `w${at}`).join(' ')));
    expect(controls.state.early).toBe(false);
    expect(controls.state.practice).toBe(false);
  });

  it('is practice when only the user was heard and the assistant’s answers play the other side', async () => {
    const { transcript, replace } = fakeTranscript(0);
    replace([
      { id: 'y1', speaker: 'you', text: 'Tell me about yourself.', tStart: START },
    ] as Utterance[]);
    await mount(SESSION, transcript, { answers: [{ id: 'a1', text: 'I build.', at: START + 1 }] });
    expect(controls.state.practice).toBe(true);
    act(() => root.unmount());
    root = createRoot(host);
    await mount(SESSION, transcript);
    expect(controls.state.practice).toBe(false);
  });
});

describe('the model (ADR-0196)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('asks Opus 5.6 until another is picked; a pick goes with the next question and is remembered', async () => {
    await mount(SESSION, fakeTranscript(3).transcript);
    expect(controls.state.model).toBe('opus-5-6');
    await ask('What next?');
    expect(bodies[0]!.model).toBe('opus-5-6');
    act(() => controls.setModel('haiku'));
    expect(controls.state.model).toBe('haiku');
    expect(localStorage.getItem('kite.compassModel')).toBe('haiku');
    await ask('And now?');
    expect(bodies[1]!.model).toBe('haiku');
    expect(parseCompassChat(JSON.parse(JSON.stringify(bodies[1])))).toMatchObject({ ok: true });
  });

  it('starts on the remembered model', async () => {
    localStorage.setItem('kite.compassModel', 'sonnet');
    await mount(SESSION, fakeTranscript(3).transcript);
    expect(controls.state.model).toBe('sonnet');
    await ask('What next?');
    expect(bodies[0]!.model).toBe('sonnet');
  });
});
