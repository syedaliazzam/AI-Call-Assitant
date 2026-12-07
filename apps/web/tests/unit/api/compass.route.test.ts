/**
 * Tests app/api/compass/{live,draft,digest,results,access}/route.ts and src/server/compass/http.ts (ADR-0164): sign-in,
 * the kill switch, the key, body checks, the daily cap, the streamed reply, what failures become, and that no text is
 * logged. OpenAI is a fake fetch; the database is not used.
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
