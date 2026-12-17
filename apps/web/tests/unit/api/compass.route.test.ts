/**
 * Tests app/api/compass/{live,draft,digest,results,access}/route.ts and src/server/compass/http.ts (ADR-0164): sign-in,
 * the kill switch, the key, body checks, the daily cap, the streamed reply, what failures become, and that no text is
 * logged. OpenAI is a fake fetch; the database is not used. The manual chat (ADR-0180 fixes, 8 Dec 2026): a refused
 * request is logged with its route, code, field paths and sizes but no text; a reply cut at its limit is marked; a
 * reply with no words is a retryable failure. ADR-0182: the happy path (delta then done, usage recorded) sends the
 * coach's own instruction and the CV; a provider error is an SSE error event; an account not allowed gets 403 before
 * any model call. ADR-0187: the reply's status line is removed from the streamed text and sent as a 'status' event
 * before 'done' (none for a malformed line), a status-only reply is not an empty failure, and only the level is logged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The signed-in account. */
const account = vi.hoisted(() => ({
  user: null as null | Record<string, unknown>,
}));
/** The daily counter's answer. */
const counter = vi.hoisted(() => ({ allowed: true }));

vi.mock('@/server/auth', () => ({
  getCachedSession: async () => ({
    session: account.user ? { user: account.user } : null,
    setCookies: ['s=1'],
  }),
}));
vi.mock('@/server/compass/usage', () => ({
  countCompassRun: vi.fn(async () => ({ allowed: counter.allowed })),
  recordCompassUsage: vi.fn(async () => undefined),
}));
vi.mock('@/server/compass/signals', () => ({ recordSignals: vi.fn(async () => true) }));
vi.mock('@/server/compass/company', () => ({
  getCompanyInstructions: async () => 'Company rule',
  companyTemplate: async () => null,
  listCompanyTemplates: async () => [],
}));
// ADR-0182: the chat reads the coach's own instruction, never the company's.
vi.mock('@/server/compass/coach', () => ({ getCoachInstruction: async () => 'Coach rule' }));

import { GET as access } from '../../../app/api/compass/access/route';
import { POST as live } from '../../../app/api/compass/live/route';
import { POST as chat } from '../../../app/api/compass/chat/route';
import { POST as plan } from '../../../app/api/compass/plan/route';
import { POST as results } from '../../../app/api/compass/results/route';
import { POST as signals } from '../../../app/api/compass/signals/route';
import { recordSignals } from '@/server/compass/signals';
import { countCompassRun, recordCompassUsage } from '@/server/compass/usage';

const ADMIN = { id: 'a1', email: 'a@x.test', role: 'admin', mustChangePassword: false };

const BRIEF = {
  meetingType: 'sales',
  mode: 'lead',
  goal: 'Agree on a pilot',
  ask: '',
  goals: [
    {
      id: 'budget',
      title: 'Budget',
      kind: 'learn',
      doneWhen: 'They give an amount or a range.',
      completedBy: 'them',
      source: { kind: 'playbook' },
      priority: 0,
    },
  ],
  talkingPoints: [],
  instructions: '',
  company: '',
  role: '',
  description: '',
  themName: '',
  digest: '',
  sessionSummary: '',
};

const LIVE = {
  callId: 'call-1',
  run: 1,
  trigger: 'turn-end',
  brief: BRIEF,
  state: {
    goals: [],
    added: [],
    demoted: [],
    facts: [],
    askNext: '',
    shown: [],
    asked: [],
    skipped: [],
    people: [],
    summary: '',
  },
  recent: [],
  lines: [{ id: 'u1', speaker: 'them', text: 'PRIVATE WORDS', at: 1 }],
  minutesUsed: 1,
  hold: false,
  closing: false,
  stage: 'discovery',
  onDevice: false,
  practice: false,
};

/**
 * A POST request.
 *
 * @param body The body.
 * @returns The request.
 */
const post = (body: unknown) =>
  new Request('https://kite.test/api/compass/x', { method: 'POST', body: JSON.stringify(body) });

/** Everything written to the console. */
let logged: string[];

beforeEach(() => {
  account.user = ADMIN;
  counter.allowed = true;
  logged = [];
  vi.stubEnv('KITE_COMPASS_ENABLED', 'true');
  vi.stubEnv('KITE_COMPASS_USERS', '');
  vi.stubEnv('OPENAI_API_KEY', 'test-key');
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => {
      logged.push(JSON.stringify(parts));
    });
  }
  vi.mocked(countCompassRun).mockClear();
  vi.mocked(recordCompassUsage).mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Makes OpenAI answer.
 *
 * @param response The response.
 * @returns The fake fetch.
 */
function openai(response: () => Response) {
  const fake = vi.fn(async () => response());
  vi.stubGlobal('fetch', fake);
  return fake;
}

describe('who may ask', () => {
  it('signed in, allowed, with the switch on and a key', async () => {
    const fake = openai(() => new Response('{}'));
    account.user = null;
    expect((await live(post(LIVE))).status).toBe(401);
    account.user = { ...ADMIN, mustChangePassword: true };
    expect((await live(post(LIVE))).status).toBe(401);
    account.user = { ...ADMIN, role: 'user' };
    const refused = await live(post(LIVE));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'disabled' });
    account.user = ADMIN;
    vi.stubEnv('OPENAI_API_KEY', '');
    expect(await (await live(post(LIVE))).json()).toMatchObject({ code: 'disabled' });
    vi.stubEnv('KITE_COMPASS_ENABLED', 'false');
    expect((await results(post({}))).status).toBe(403);
    expect(fake).not.toHaveBeenCalled();
    expect(countCompassRun).not.toHaveBeenCalled();
  });

  it('rejects manual chat before any model call when Compass is disabled', async () => {
    const fake = openai(() => new Response('{}'));
    vi.stubEnv('KITE_COMPASS_ENABLED', 'false');
    const response = await chat(
      post({
        callId: 'call-1',
        brief: {
          meetingType: 'general',
          company: '',
          role: '',
          description: '',
          instructions: '',
        },
        lines: [],
        messages: [],
        question: 'What remains?',
      }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'disabled' });
    expect(fake).not.toHaveBeenCalled();
  });

  it('GET access says allowed and ready, nothing else', async () => {
    const body = (await (await access(new Request('https://kite.test/x'))).json()) as object;
    expect(body).toEqual({ allowed: true, ready: true });
    account.user = null;
    expect((await access(new Request('https://kite.test/x'))).status).toBe(401);
  });
});

describe('POST /api/compass/live', () => {
  it('streams the pieces, then the usage, and records it', async () => {
    const fake = openai(
      () =>
        new Response(
          [
            { choices: [{ delta: { content: '{"goals":[' } }] },
            { choices: [{ delta: { content: ']}' } }] },
            { choices: [], usage: { prompt_tokens: 9, completion_tokens: 2 } },
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(''),
        ),
    );
    const response = await live(post(LIVE));
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const text = await response.text();
    expect(text).toContain('event: delta\ndata: {"text":"{\\"goals\\":["}');
    expect(text).toContain('event: done');
    expect(recordCompassUsage).toHaveBeenCalledTimes(1);
    const calls = fake.mock.calls as unknown as [string, { body: string }][];
    expect(calls[0]![1].body).toContain('Company rule');
    expect(logged.join()).not.toContain('PRIVATE');
    expect(logged.join()).not.toContain('test-key');
  });

  it('refuses a bad body, the daily cap and a call over its runs, before asking OpenAI', async () => {
    const fake = openai(() => new Response('{}'));
    expect((await live(post({ ...LIVE, brief: null }))).status).toBe(400);
    expect((await live(post({ ...LIVE, run: 251 }))).status).toBe(429);
    counter.allowed = false;
    const capped = await live(post(LIVE));
    expect(await capped.json()).toMatchObject({ code: 'limit' });
    expect(fake).not.toHaveBeenCalled();
  });

  it('turns failures into codes and never shows OpenAI’s words', async () => {
    openai(() => new Response(JSON.stringify({ error: { message: 'LEAK' } }), { status: 401 }));
    const refused = await (await live(post(LIVE))).text();
    expect(refused).toContain('"code":"disabled"');
    openai(() => new Response(JSON.stringify({ error: { message: 'LEAK' } }), { status: 500 }));
    const later = await (await live(post(LIVE))).text();
    expect(later).toContain('"code":"retry_later"');
    expect(refused + later + logged.join()).not.toContain('LEAK');
  });
});

describe('POST /api/compass/chat', () => {
  /** A valid chat request carrying private words. */
  const CHAT = {
    callId: 'call-1',
    brief: {
      meetingType: 'general',
      company: 'PRIVATE CO',
      role: '',
      description: '',
      instructions: '',
    },
    lines: [{ id: 'u1', speaker: 'them', text: 'PRIVATE WORDS', at: 1 }],
    messages: [{ role: 'user', text: 'PRIVATE EARLIER' }],
    question: 'PRIVATE QUESTION',
  };

  /**
   * OpenAI streaming the given chunks.
   *
   * @param chunks The streamed chunks.
   * @returns A fake response maker.
   */
  const streamed = (chunks: unknown[]) => () =>
    new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join(''));

  it('logs a refused body with its route, code, field paths and sizes, never its text', async () => {
    const fake = openai(() => new Response('{}'));
    const body = {
      ...CHAT,
      brief: { ...CHAT.brief, documentsSummary: `PRIVATE ${'s'.repeat(20_000)}` },
    };
    const response = await chat(
      new Request('https://kite.test/api/compass/chat', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    );
    expect(response.status).toBe(400);
    expect(fake).not.toHaveBeenCalled();
    const line = logged.find((one) => one.includes('compass: request refused'))!;
    expect(line).toContain('"route":"/api/compass/chat"');
    expect(line).toContain('"code":"bad_request"');
    expect(line).toContain('"paths":["brief.documentsSummary"]');
    expect(line).toContain('"lines":1');
    expect(line).toContain('"messages":1');
    expect(line).toContain(`"bytes":${JSON.stringify(body).length}`);
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('logs refusals before the body too (sign-in, access), with no text', async () => {
    openai(() => new Response('{}'));
    account.user = null;
    expect((await chat(post(CHAT))).status).toBe(401);
    account.user = { ...ADMIN, role: 'user' };
    expect((await chat(post(CHAT))).status).toBe(403);
    const lines = logged.filter((one) => one.includes('compass: request refused'));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('"code":"unauthorized"');
    expect(lines[1]).toContain('"code":"disabled"');
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('streams a reply with the 300-token limit and marks one that stopped there as cut', async () => {
    const fake = openai(
      streamed([
        { choices: [{ delta: { content: 'Ask about ' } }] },
        { choices: [{ delta: { content: 'the budget.' }, finish_reason: 'length' }] },
        { choices: [], usage: { prompt_tokens: 9, completion_tokens: 300 } },
      ]),
    );
    const text = await (await chat(post(CHAT))).text();
    expect(text).toContain('event: delta');
    expect(text).toContain('"cut":true');
    expect(recordCompassUsage).toHaveBeenCalledTimes(1);
    const calls = fake.mock.calls as unknown as [string, { body: string }][];
    expect(JSON.parse(calls[0]![1].body)).toMatchObject({ max_completion_tokens: 300 });
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('happy path: streams delta then done, records the usage, and sends the coach instruction and the CV', async () => {
    const fake = openai(
      streamed([
        { choices: [{ delta: { content: 'Ask about the budget.' }, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } },
      ]),
    );
    const body = { ...CHAT, brief: { ...CHAT.brief, resume: 'PRIVATE CV: ten years in harbours' } };
    const response = await chat(post(body));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const text = await response.text();
    expect(text.indexOf('event: delta')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('event: done')).toBeGreaterThan(text.indexOf('event: delta'));
    expect(text).toContain('"cut":false');
    expect(recordCompassUsage).toHaveBeenCalledTimes(1);
    expect(countCompassRun).toHaveBeenCalledWith('a1', 'live');
    const sent = (fake.mock.calls as unknown as [string, { body: string }][])[0]![1].body;
    // ADR-0182: the coach's own instruction, not the old company instructions; the CV goes to the model.
    expect(sent).toContain('Coach rule');
    expect(sent).not.toContain('Company rule');
    expect(sent).toContain('ten years in harbours');
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('turns a provider error into an SSE error event, with no provider words', async () => {
    openai(() => new Response(JSON.stringify({ error: { message: 'LEAK' } }), { status: 500 }));
    const response = await chat(post(CHAT));
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('event: error');
    expect(text).toContain('"code":"retry_later"');
    expect(text).not.toContain('event: done');
    expect(recordCompassUsage).not.toHaveBeenCalled();
    expect(text + logged.join()).not.toContain('LEAK');
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('refuses an account that is not allowed with 403 before any model call or count', async () => {
    const fake = openai(() => new Response('{}'));
    account.user = { ...ADMIN, role: 'user' };
    const response = await chat(post(CHAT));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'disabled' });
    expect(fake).not.toHaveBeenCalled();
    expect(countCompassRun).not.toHaveBeenCalled();
  });

  it("sends the saved plan's goals to the model and never logs them (ADR-0199)", async () => {
    const fake = openai(
      streamed([{ choices: [{ delta: { content: 'Covered.' }, finish_reason: 'stop' }] }]),
    );
    const plan = {
      goal: 'PRIVATE OBJECTIVE',
      ask: 'PRIVATE ASK',
      goals: [{ title: 'PRIVATE GOAL', doneWhen: 'PRIVATE PROOF is heard.' }],
    };
    const response = await chat(post({ ...CHAT, brief: { ...CHAT.brief, plan } }));
    expect(response.status).toBe(200);
    await response.text();
    const sent = (fake.mock.calls as unknown as [string, { body: string }][])[0]![1].body;
    for (const text of ['PRIVATE OBJECTIVE', 'PRIVATE ASK', 'PRIVATE GOAL', 'PRIVATE PROOF']) {
      expect(sent).toContain(text);
    }
    expect(logged.join()).not.toContain('PRIVATE');

    // A refused one names the field only.
    const long = { ...plan, goals: [{ title: `PRIVATE ${'t'.repeat(60)}` }] };
    expect((await chat(post({ ...CHAT, brief: { ...CHAT.brief, plan: long } }))).status).toBe(400);
    expect(logged.join()).toContain('brief.plan.goals');
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('refuses a CV over its limit (400) with the field path and no text', async () => {
    const fake = openai(() => new Response('{}'));
    const body = { ...CHAT, brief: { ...CHAT.brief, resume: `PRIVATE ${'c'.repeat(4_000)}` } };
    expect((await chat(post(body))).status).toBe(400);
    expect(fake).not.toHaveBeenCalled();
    expect(logged.find((one) => one.includes('compass: request refused'))).toContain(
      '"paths":["brief.resume"]',
    );
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('turns a reply with no words into a retryable failure, never an empty answer', async () => {
    openai(streamed([{ choices: [], usage: { prompt_tokens: 9, completion_tokens: 0 } }]));
    const text = await (await chat(post(CHAT))).text();
    expect(text).toContain('event: error');
    expect(text).toContain('"code":"retry_later"');
    expect(text).not.toContain('event: done');
    expect(recordCompassUsage).not.toHaveBeenCalled();
    expect(logged.join()).toContain('"reason":"EmptyReply"');
    expect(logged.join()).not.toContain('PRIVATE');
  });
});

describe('POST /api/compass/chat: call status (ADR-0187)', () => {
  /** A valid chat request carrying private words. */
  const CHAT = {
    callId: 'call-1',
    brief: { meetingType: 'general', company: '', role: '', description: '', instructions: '' },
    lines: [{ id: 'u1', speaker: 'them', text: 'PRIVATE WORDS', at: 1 }],
    messages: [],
    question: 'How is it going?',
  };

  /**
   * OpenAI streaming the given text pieces.
   *
   * @param texts The pieces.
   * @returns A fake response maker.
   */
  const pieces =
    (...texts: string[]) =>
    () =>
      new Response(
        [
          ...texts.map((content) => ({ choices: [{ delta: { content } }] })),
          { choices: [], usage: { prompt_tokens: 9, completion_tokens: 20 } },
        ]
          .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
          .join(''),
      );

  /**
   * The SSE events of a response, in order.
   *
   * @param text The response text.
   * @returns Each event's name and data.
   */
  const events = (text: string) =>
    text
      .split('\n\n')
      .filter(Boolean)
      .map((block) => ({
        name: /^event: (.*)$/m.exec(block)?.[1],
        data: JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null') as Record<string, unknown>,
      }));

  it('strips the status line (split across pieces) and sends it as a status event before done', async () => {
    const fake = openai(
      pieces(
        'Budget is still open.\n[',
        '[stat',
        'us: attention; confidence: high; ',
        'reason: PRIVATE budget gap]]',
      ),
    );
    const list = events(await (await chat(post(CHAT))).text());
    const text = list
      .filter((event) => event.name === 'delta')
      .map((event) => event.data.text)
      .join('');
    expect(text).toBe('Budget is still open.');
    expect(list.map((event) => event.name).slice(-2)).toEqual(['status', 'done']);
    expect(list.at(-2)!.data).toEqual({
      level: 'attention',
      confidence: 'high',
      reason: 'PRIVATE budget gap',
    });
    // The fixed suffix is in the prompt, after the coach instruction.
    const sent = (fake.mock.calls as unknown as [string, { body: string }][])[0]![1].body;
    expect(sent.indexOf('[[status: LEVEL')).toBeGreaterThan(sent.indexOf('Coach rule'));
    // Only the level is logged, never the reason.
    expect(logged.join()).toContain('"level":"attention"');
    expect(logged.join()).not.toContain('PRIVATE');
  });

  it('sends no status for a malformed or missing line, and never shows the machine line', async () => {
    openai(pieces('Fine so far.\n[[status: great; confidence: high; reason: x]]'));
    const bad = await (await chat(post(CHAT))).text();
    expect(bad).not.toContain('event: status');
    expect(bad).not.toContain('[[status');
    expect(bad).toContain('event: done');
    openai(pieces('No line at all.'));
    const none = await (await chat(post(CHAT))).text();
    expect(none).not.toContain('event: status');
    expect(none).toContain('No line at all.');
    expect(logged.join()).toContain('"level":"none"');
  });

  it('answers a status-only reply with a status and no words, not an empty failure', async () => {
    openai(pieces('[[status: on-track; confidence: low; reason: Pilot scope agreed]]'));
    const list = events(await (await chat(post({ ...CHAT, question: 'status only' }))).text());
    expect(list.map((event) => event.name)).toEqual(['status', 'done']);
    expect(recordCompassUsage).toHaveBeenCalledTimes(1);
  });
});

describe('plan, signals and results', () => {
  const whole = (value: unknown) => () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(value) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 5, completion_tokens: 5 },
      }),
    );

  it('plans: the reply goes to the device as written, and is never logged', async () => {
    const written = { goal: 'Find the budget', goals: [], talkingPoints: [], keyTerms: [] };
    const fake = openai(whole(written));
    const response = await plan(
      post({
        meetingType: 'sales',
        goals: [],
        ask: 'PRIVATE WISH',
        company: '',
        role: '',
        about: '',
        documents: [{ name: 'offer.txt', text: 'PRIVATE OFFER' }],
        memory: { open: [], facts: [] },
        habits: '',
      }),
    );
    expect(await response.json()).toMatchObject({ plan: written });
    expect(countCompassRun).toHaveBeenCalledWith('a1', 'other');
    const calls = fake.mock.calls as unknown as [string, { body: string }][];
    expect(calls[0]![1].body).toContain('PRIVATE OFFER');
    expect(logged.join()).not.toContain('PRIVATE');
    expect((await plan(post({ meetingType: 'sales' }))).status).toBe(400);
  });

  it('takes a call’s learning signals without asking OpenAI or counting a run', async () => {
    const fake = openai(() => new Response('{}'));
    const body = {
      playbook: 'built-in:sales',
      meetingType: 'sales',
      signals: [{ goal: 'budget', kind: 'skip', count: 2 }],
    };
    expect(await (await signals(post(body))).json()).toEqual({ kept: true });
    expect(recordSignals).toHaveBeenCalledWith(body);
    expect(fake).not.toHaveBeenCalled();
    expect(countCompassRun).not.toHaveBeenCalled();
    const words = { ...body, signals: [{ goal: 'a goal in words', kind: 'skip', count: 1 }] };
    expect((await signals(post(words))).status).toBe(400);
  });

  it('writes results, marked as practice, and says retry for an unreadable reply', async () => {
    const body = {
      callId: 'call-1',
      brief: BRIEF,
      state: null,
      log: [],
      lines: LIVE.lines,
      minutesUsed: 5,
      practice: true,
    };
    openai(
      whole({
        scorecard: [],
        facts: [],
        missing: ['Budget'],
        followUps: [],
        nextSteps: [],
        actions: [],
        followUp: { subject: 'Our call', body: 'Thank you.' },
        summary: 's',
      }),
    );
    expect(await (await results(post(body))).json()).toMatchObject({
      results: {
        missing: ['Budget'],
        practice: true,
        followUp: { kind: 'email', subject: 'Our call' },
      },
    });
    openai(whole({ wrong: true }));
    expect(await (await results(post(body))).json()).toMatchObject({ code: 'retry_later' });
    expect(logged.join()).not.toContain('PRIVATE');
  });
});
