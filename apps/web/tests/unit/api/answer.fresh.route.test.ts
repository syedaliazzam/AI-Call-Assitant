/**
 * Tests ADR-0188's web search step in apps/web/app/api/answer/route.ts, with sign-in, the Anthropic SDK, the
 * switch and the counts mocked (no real request, no database):
 * - a question about the latest things, with the switch on and under the cap, gets the 'status' event first (before
 *   'meta'), one lookup with the question alone (ADR-0190: two search requests at once, trusted and open, counted
 *   once), and an answer whose prompt tail holds <web_results>;
 * - the answer still comes, without results, when the search fails or passes the deadline;
 * - with the switch off, at the cap, or for a question that is not about the latest things, there is no status and
 *   no search, and the prompt is the one without results;
 * - the 'answer: done' log line carries `fresh` (flags, counts and timings) and never the question, query, digest
 *   or sites; the daily answer count is called once, as before;
 * - the same line flags a reply with no answer text (emptyAnswer), and only such a reply;
 * - ADR-0189: a searched reply with no text is asked again once (no second search, one meta event), and the log
 *   says so (fresh.emptyRetry).
 * All session, call and web text is invented.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeMessageStream } from '../../helpers/fakeClaude';

/** Spy standing in for countRequest(): allows every request. */
const countRequestMock = vi.hoisted(() =>
  vi.fn(async () => ({ allowed: true, count: 1, limit: 300, ms: 0 })),
);
/** The user's searches today, and the spy that adds to them. */
const searches = vi.hoisted(() => ({ today: 0, count: vi.fn(async () => undefined) }));
vi.mock('@/server/usage', () => ({
  countRequest: countRequestMock,
  searchesToday: async () => searches.today,
  countSearches: searches.count,
}));

/** The admin's web search switch. */
const switches = vi.hoisted(() => ({ webSearch: true }));
vi.mock('@/server/db', () => ({ db: {} }));
vi.mock('@/server/modelAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/modelAccess')>()),
  getWebSearchEnabled: async () => switches.webSearch,
}));

/** The default global prompt for every block. */
vi.mock('@/server/aiInstructions', async () => {
  const { DEFAULT_PROMPTS } = await import('@/server/prompts/defaults');
  return {
    companySettings: async (block: 'live' | 'notes' | 'ask') => ({
      globalPrompt: DEFAULT_PROMPTS[block],
      isDefault: true,
    }),
  };
});

/** Spies standing in for the Claude SDK: stream() answers, create() searches. */
const streamMock = vi.fn();
const createMock = vi.fn();
const getSessionMock = vi.fn();
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  class FakeAnthropic extends actual.default {
    override messages = { stream: streamMock, create: createMock } as never;
  }
  return { ...actual, default: FakeAnthropic, Anthropic: FakeAnthropic };
});
vi.mock('@/server/auth', () => ({
  getCachedSession: async () => ({ session: await getSessionMock(), setCookies: [] }),
}));

vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
vi.stubEnv('KITE_MODEL_FAST', 'claude-haiku-5-5');
vi.stubEnv('KITE_MODEL_SMART', 'claude-sonnet-5-5');

const { POST } = await import('../../../app/api/answer/route');

/** A signed-in user. */
const SIGNED_IN = { user: { id: 'u1', role: 'user', mustChangePassword: false } };

/** An invented session with private details. */
const SESSION = {
  type: 'interview',
  company: 'SECRET-COMPANY',
  role: 'SECRET-ROLE',
  description: 'SECRET-DESCRIPTION',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
  documents: [{ name: 'cv.pdf', text: 'SECRET-CV-TEXT' }],
};

/** A typed question about the latest things. */
const FRESH_CHAT = {
  mode: 'chat',
  session: SESSION,
  question: "What's the newest SECRETQ model?",
  tail: [{ speaker: 'you', text: 'SECRET-TRANSCRIPT', at: 2 }],
};

/** A search reply with an invented digest. */
const SEARCH_REPLY = {
  id: 'msg_s',
  type: 'message',
  role: 'assistant',
  model: 'claude-haiku-5-5',
  stop_reason: 'end_turn',
  stop_sequence: null,
  content: [
    {
      type: 'server_tool_use',
      id: 'srvtoolu_1',
      name: 'web_search',
      input: { query: 'SECRET-QUERY' },
    },
    {
      type: 'web_search_tool_result',
      tool_use_id: 'srvtoolu_1',
      content: [
        {
          type: 'web_search_result',
          url: 'https://www.secret-site.example/a',
          title: 't',
          encrypted_content: 'x',
          page_age: null,
        },
      ],
    },
    {
      type: 'text',
      text: '- SECRET-DIGEST fact (secret-site.example, 1 Dec 2026)',
      citations: [
        {
          type: 'web_search_result_location',
          url: 'https://www.secret-site.example/a',
          title: 't',
          encrypted_index: 'x',
          cited_text: 'c',
        },
      ],
    },
  ],
  usage: {
    input_tokens: 9_000,
    output_tokens: 80,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    server_tool_use: { web_search_requests: 1 },
  },
};

/** ADR-0190: the trusted search's reply when its sites do not answer (the open search's results are used). */
const TRUSTED_NONE = {
  ...SEARCH_REPLY,
  content: [
    ...SEARCH_REPLY.content.slice(0, 2),
    { type: 'text', text: 'NO_RESULTS', citations: null },
  ],
};

/**
 * ADR-0190: makes the two searches of a lookup reply: the trusted one (allowed_domains) finds nothing on its sites,
 * the open one finds the invented digest.
 */
function searchReplies(): void {
  createMock.mockImplementation(async (body: { tools: { allowed_domains?: string[] }[] }) =>
    body.tools[0]?.allowed_domains ? TRUSTED_NONE : SEARCH_REPLY,
  );
}

/**
 * A POST /api/answer request.
 *
 * @param body The JSON body.
 * @returns The request.
 */
function post(body: unknown) {
  return new Request('http://localhost:3000/api/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * The uncached tail of the answer request Claude was sent.
 *
 * @returns The tail's text.
 */
function answerTail(): string {
  const content = streamMock.mock.calls[0]![0].messages[0].content as Anthropic.TextBlockParam[];
  return content.at(-1)!.text;
}

/**
 * The 'answer: done' log line's fields.
 *
 * @returns The fields.
 */
function doneLog(): Record<string, unknown> {
  const call = vi.mocked(console.info).mock.calls.find(([message]) => message === 'answer: done');
  return call![1] as Record<string, unknown>;
}

beforeEach(() => {
  switches.webSearch = true;
  searches.today = 0;
  searches.count.mockClear();
  streamMock.mockReset();
  createMock.mockReset();
  countRequestMock.mockClear();
  getSessionMock.mockResolvedValue(SIGNED_IN);
  streamMock.mockReturnValue(
    fakeMessageStream({ pieces: ['[[factual|call|general]]\n', 'Model Nine.'] }),
  );
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/answer: web search for the latest things (ADR-0188)', () => {
  it("sends 'status' before 'meta', searches with the question alone, and answers from the results", async () => {
    searchReplies();
    const text = await (await POST(post(FRESH_CHAT))).text();
    expect(text.indexOf('event: status\ndata: {"state":"checking"}')).toBe(0);
    expect(text.indexOf('event: status')).toBeLessThan(text.indexOf('event: meta'));
    expect(text).toContain('Model Nine.');
    // The searches (ADR-0190: trusted and open at once): the fast model, the question alone.
    expect(createMock).toHaveBeenCalledTimes(2);
    const sent = JSON.stringify(createMock.mock.calls.map(([body]) => body));
    for (const [body] of createMock.mock.calls) expect(body.model).toBe('claude-haiku-5-5');
    expect(sent).toContain('SECRETQ');
    for (const secret of [
      'SECRET-COMPANY',
      'SECRET-ROLE',
      'SECRET-DESCRIPTION',
      'SECRET-CV-TEXT',
      'SECRET-TRANSCRIPT',
    ]) {
      expect(sent).not.toContain(secret);
    }
    // The answer's tail holds the dated results and the Note line.
    const tail = answerTail();
    expect(tail).toMatch(/<web_results as_of="\d{1,2} [A-Z][a-z]+ \d{4}">/);
    expect(tail).toContain('SECRET-DIGEST');
    expect(tail).toContain('(secret-site.example)');
    expect(searches.count).toHaveBeenCalledWith('u1', 1);
    expect(countRequestMock).toHaveBeenCalledTimes(1);
  });

  it('logs the step as flags, counts and timings, never its text', async () => {
    searchReplies();
    await (await POST(post(FRESH_CHAT))).text();
    // ADR-0190: both searches ran (billed), the open one's results were used; one counts against the cap.
    expect(doneLog().fresh).toMatchObject({
      fired: true,
      ran: true,
      outcome: 'ok',
      searches: 2,
      used: 'B',
      a: { outcome: 'none' },
      b: { outcome: 'ok' },
    });
    expect(searches.count).toHaveBeenCalledWith('u1', 1);
    expect(typeof (doneLog().fresh as { ms: unknown }).ms).toBe('number');
    const logged = JSON.stringify([
      vi.mocked(console.info).mock.calls,
      vi.mocked(console.warn).mock.calls,
      vi.mocked(console.error).mock.calls,
    ]);
    for (const secret of ['SECRETQ', 'SECRET-QUERY', 'SECRET-DIGEST', 'secret-site']) {
      expect(logged).not.toContain(secret);
    }
  });

  it('flags a reply with no answer text in the log, and only such a reply', async () => {
    searchReplies();
    await (await POST(post(FRESH_CHAT))).text();
    expect(doneLog().emptyAnswer).toBeUndefined();

    vi.mocked(console.info).mockClear();
    // The hidden line alone: no text piece reaches the browser.
    streamMock.mockReturnValue(fakeMessageStream({ pieces: ['[[factual|call|general]]\n'] }));
    streamMock.mockClear();
    createMock.mockClear();
    await (await POST(post(FRESH_CHAT))).text();
    expect(doneLog().emptyAnswer).toBe(true);
    // ADR-0189: the searched reply was asked again once (both tries empty here), with no second lookup (one
    // lookup is two search requests since ADR-0190).
    expect(streamMock).toHaveBeenCalledTimes(2);
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(doneLog().fresh).toMatchObject({ outcome: 'ok', emptyRetry: true });
  });

  it('answers from the second try when the first searched reply had no text (ADR-0189)', async () => {
    searchReplies();
    streamMock
      .mockReturnValueOnce(fakeMessageStream({ pieces: ['[[factual|call|general]]\n'] }))
      .mockReturnValueOnce(
        fakeMessageStream({ pieces: ['[[factual|call|general]]\n', 'Model Nine.'] }),
      );
    const text = await (await POST(post(FRESH_CHAT))).text();
    expect(text).toContain('Model Nine.');
    // One meta event: the empty first try sent nothing.
    expect(text.split('event: meta').length - 1).toBe(1);
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(doneLog().emptyAnswer).toBeUndefined();
    expect(doneLog().fresh).toMatchObject({ outcome: 'ok', emptyRetry: true });
  });

  it('answers without results when the search fails', async () => {
    createMock.mockRejectedValue(new Error('search failed'));
    const text = await (await POST(post(FRESH_CHAT))).text();
    expect(text).toContain('event: status');
    expect(text).toContain('Model Nine.');
    expect(answerTail()).not.toContain('<web_results');
    expect(doneLog().fresh).toMatchObject({ ran: true, outcome: 'error', searches: 0 });
    expect(searches.count).not.toHaveBeenCalled();
  });

  it('answers without results at the deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // The search never ends on its own; only its signal (the deadline) stops it.
      createMock.mockImplementation(
        (_body: unknown, options: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            options.signal.addEventListener('abort', () => reject(options.signal.reason));
          }),
      );
      const response = await POST(post(FRESH_CHAT));
      const reading = response.text();
      await vi.advanceTimersByTimeAsync(6_000);
      const text = await reading;
      expect(text).toContain('Model Nine.');
      expect(answerTail()).not.toContain('<web_results');
      expect(doneLog().fresh).toMatchObject({ ran: true, outcome: 'timeout' });
      // It may have run: counted as one.
      expect(searches.count).toHaveBeenCalledWith('u1', 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('neither searches nor sends a status while the switch is off', async () => {
    switches.webSearch = false;
    const text = await (await POST(post(FRESH_CHAT))).text();
    expect(text).not.toContain('event: status');
    expect(createMock).not.toHaveBeenCalled();
    expect(answerTail()).not.toContain('<web_results');
    expect(doneLog().fresh).toEqual({
      fired: true,
      ran: false,
      outcome: 'off',
      ms: 0,
      searches: 0,
    });
  });

  it('neither searches nor sends a status at the daily search cap', async () => {
    searches.today = 30;
    const text = await (await POST(post(FRESH_CHAT))).text();
    expect(text).not.toContain('event: status');
    expect(createMock).not.toHaveBeenCalled();
    expect(doneLog().fresh).toMatchObject({ fired: true, ran: false, outcome: 'capped' });
  });

  it('does nothing for a question that is not about the latest things', async () => {
    const text = await (
      await POST(post({ ...FRESH_CHAT, question: 'How do you manage current state in React?' }))
    ).text();
    expect(text).not.toContain('event: status');
    expect(createMock).not.toHaveBeenCalled();
    expect(doneLog().fresh).toEqual({
      fired: false,
      ran: false,
      outcome: 'none',
      ms: 0,
      searches: 0,
    });
  });

  it("looks up the other side's last line on a key press, and never a screenshot", async () => {
    searchReplies();
    const text = await (
      await POST(
        post({
          mode: 'answer',
          session: SESSION,
          tail: [{ speaker: 'them', text: 'Any big SECRETQ news this week?', at: 3 }],
        }),
      )
    ).text();
    expect(text.startsWith('event: status')).toBe(true);
    expect(JSON.stringify(createMock.mock.calls[0]![0])).toContain('Any big SECRETQ news');

    createMock.mockClear();
    streamMock.mockReturnValue(fakeMessageStream({ pieces: ['[[factual|call|general]]\n', 'x'] }));
    await (
      await POST(
        post({
          mode: 'screenshot',
          session: SESSION,
          question: "What's the latest version shown here?",
          image: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD',
        }),
      )
    ).text();
    expect(createMock).not.toHaveBeenCalled();
  });
});
