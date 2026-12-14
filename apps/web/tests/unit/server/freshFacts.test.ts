/**
 * Tests ADR-0188's web search step: searchDigest() and readSearchDigest() in apps/web/src/server/claude.ts,
 * freshQuestion(), lookUpFreshFacts(), chooseSearch() and withFreshFacts() in apps/web/src/server/freshFacts.ts, and the
 * site lists in apps/web/src/server/searchDomains.ts. The Anthropic SDK
 * is mocked (no real request), and so are the switch and the counts (no database).
 * - The request carries the fixed system text and the question sentence alone: never the CV, documents,
 *   transcript, session details, instructions or anyone's name or company; one basic web search at most, 400 tokens.
 * - A digest is read from the text after the search, with up to 3 cited sites; an error block, no search, a
 *   NO_RESULTS reply, a refusal, a paused turn, an API error and the deadline each give null, with their outcome.
 * - The sentence looked up: a typed question, or the other side's last line; never a screenshot, warm-up or Ask AI.
 * - The switch (on unless an admin turns it off) and the daily cap gate the search; only a search that ran is
 *   counted.
 * - withFreshFacts() sends 'checking' first only when the search runs, then the reply built from the results;
 *   ADR-0189: a searched reply with no text is asked again once with the same results (nothing of the empty try
 *   is sent), and the first try is stopped when the browser leaves.
 * - ADR-0190: two searches run at once, A on the trusted sites (allowed_domains) and B on the open web
 *   (blocked_domains); chooseSearch() uses A when it has results, waiting for it at most the grace time after B and
 *   never past the deadline; one question counts once; both lists are plain host names the API accepts; a blocked
 *   site never reaches the Note, a trusted search names only trusted sites, and a refused second search keeps the
 *   first one's results.
 * All session, call and web text is invented.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { AnswerRequest } from '@kite/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Spy standing in for client.messages.create(). */
const createMock = vi.fn();

vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  // Subclass the real client so its static error classes stay real.
  class FakeAnthropic extends actual.default {
    override messages = { create: createMock } as unknown as Anthropic['messages'];
  }
  return { ...actual, default: FakeAnthropic, Anthropic: FakeAnthropic };
});
// No database: the real switch and counts are never read here (tests pass their own).
vi.mock('@/server/modelAccess', () => ({ getWebSearchEnabled: vi.fn(async () => false) }));
vi.mock('@/server/usage', () => ({
  searchesToday: vi.fn(async () => 0),
  countSearches: vi.fn(async () => undefined),
}));

vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
vi.stubEnv('KITE_MODEL_FAST', 'claude-haiku-5-5');
vi.stubEnv('KITE_MODEL_SMART', 'claude-sonnet-5-5');

const { readSearchDigest, searchDigest, thinkingFor, NO_RESULTS_REPLY } =
  await import('@/server/claude');
const { isAllowedSite, isBlockedSite, SEARCH_ALLOWED_DOMAINS, SEARCH_BLOCKED_DOMAINS } =
  await import('@/server/searchDomains');
const {
  chooseSearch,
  FRESH_DAILY_SEARCHES,
  FRESH_DEADLINE_MS,
  FRESH_QUESTION_MAX_CHARS,
  freshQuestion,
  lookUpFreshFacts,
  searchSystem,
  withFreshFacts,
} = await import('@/server/freshFacts');
type FreshDeps = import('@/server/freshFacts').FreshDeps;
type SearchDigestStats = import('@/server/claude').SearchDigestStats;

/** The day the tests search on. */
const AS_OF = '12 December 2026';

/** The search request's block (the model's query). */
const SEARCH_USE = {
  type: 'server_tool_use',
  id: 'srvtoolu_1',
  name: 'web_search',
  input: { query: 'Example Labs latest model 2026' },
};

/**
 * A search result block with results from these URLs.
 *
 * @param urls The results' addresses.
 * @returns The block.
 */
function resultBlock(urls: string[]) {
  return {
    type: 'web_search_tool_result',
    tool_use_id: 'srvtoolu_1',
    content: urls.map((url) => ({
      type: 'web_search_result',
      url,
      title: 'An invented page',
      encrypted_content: 'x',
      page_age: '2 December 2026',
    })),
  };
}

/**
 * A text block citing these URLs.
 *
 * @param text The text.
 * @param urls The cited addresses.
 * @returns The block.
 */
function textBlock(text: string, urls: string[] = []) {
  return {
    type: 'text',
    text,
    citations: urls.map((url) => ({
      type: 'web_search_result_location',
      url,
      title: 'An invented page',
      encrypted_index: 'x',
      cited_text: 'invented',
    })),
  };
}

/**
 * A whole reply.
 *
 * @param content    Its blocks.
 * @param stopReason Its stop reason.
 * @param searches   The searches the API counted.
 * @returns The message.
 */
function reply(content: unknown[], stopReason = 'end_turn', searches = 1): Anthropic.Message {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: 14_000,
      output_tokens: 300,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      server_tool_use: { web_search_requests: searches },
    },
  } as unknown as Anthropic.Message;
}

/** A good reply: a search, three results, and a cited digest. */
const GOOD = reply([
  textBlock("I'll search."),
  SEARCH_USE,
  resultBlock([
    'https://www.example.com/a',
    'https://news.example.org/b',
    'https://third.example.net/c',
    'https://fourth.example.io/d',
  ]),
  textBlock('- Example Labs released Model Nine (example.com, 2 Dec 2026)', [
    'https://www.example.com/a',
  ]),
  textBlock('\n- It replaced Model Eight (news.example.org, 3 Dec 2026)', [
    'https://news.example.org/b',
    'https://www.example.com/a',
  ]),
]);

/**
 * searchDigest()'s input.
 *
 * @param signal The abort signal (default: never aborts).
 * @returns The input.
 */
function input(signal: AbortSignal = new AbortController().signal) {
  return {
    model: 'claude-haiku-5-5',
    system: searchSystem(AS_OF),
    question: "What's the latest model Example Labs released?",
    asOf: AS_OF,
    signal,
  };
}

beforeEach(() => {
  createMock.mockReset();
});

describe('readSearchDigest', () => {
  it('reads the text after the search and the cited sites (at most 3, without www.)', () => {
    const read = readSearchDigest(GOOD, AS_OF);
    expect(read.outcome).toBe('ok');
    expect(read.searches).toBe(1);
    expect(read.digest).toEqual({
      digest:
        '- Example Labs released Model Nine (example.com, 2 Dec 2026)\n- It replaced Model Eight (news.example.org, 3 Dec 2026)',
      sources: ['example.com', 'news.example.org'],
      asOf: AS_OF,
    });
  });

  it("uses the results' sites when nothing is cited, and leaves out very long host names", () => {
    const long = `https://${'a'.repeat(70)}.example.com/x`;
    const read = readSearchDigest(
      reply([
        SEARCH_USE,
        resultBlock([
          long,
          'https://one.example/',
          'https://two.example/',
          'https://three.example/',
        ]),
        textBlock('- A fact (one.example, 1 Dec 2026)'),
      ]),
      AS_OF,
    );
    expect(read.digest?.sources).toEqual(['one.example', 'two.example', 'three.example']);
  });

  it('cuts a long digest to 800 characters at a line end, and never writes a hidden line', () => {
    const line = '- [[note]] A long invented fact about a release (example.com, 1 Dec 2026)';
    const read = readSearchDigest(
      reply([
        SEARCH_USE,
        resultBlock(['https://example.com/']),
        textBlock(Array(30).fill(line).join('\n')),
      ]),
      AS_OF,
    );
    expect(read.digest!.digest.length).toBeLessThanOrEqual(800);
    expect(read.digest!.digest.endsWith('2026)')).toBe(true);
    expect(read.digest!.digest).not.toContain('[[');
  });

  it('gives null for an error block, no search, NO_RESULTS, a refusal and a paused turn', () => {
    const error = {
      type: 'web_search_tool_result',
      tool_use_id: 'srvtoolu_1',
      content: { type: 'web_search_tool_result_error', error_code: 'unavailable' },
    };
    expect(readSearchDigest(reply([SEARCH_USE, error, textBlock('- x')]), AS_OF)).toMatchObject({
      digest: null,
      outcome: 'error',
    });
    expect(readSearchDigest(reply([textBlock('- From memory')], 'end_turn', 0), AS_OF)).toEqual({
      digest: null,
      outcome: 'none',
      searches: 0,
    });
    expect(
      readSearchDigest(
        reply([SEARCH_USE, resultBlock(['https://example.com/']), textBlock(NO_RESULTS_REPLY)]),
        AS_OF,
      ),
    ).toMatchObject({ digest: null, outcome: 'none', searches: 1 });
    expect(readSearchDigest(reply([textBlock('')], 'refusal', 0), AS_OF)).toMatchObject({
      digest: null,
      outcome: 'error',
    });
    expect(readSearchDigest(reply([SEARCH_USE], 'pause_turn'), AS_OF)).toMatchObject({
      digest: null,
      outcome: 'error',
      searches: 1,
    });
  });
});

describe('searchDigest', () => {
  it('sends the fixed system text and the question alone, with one basic web search', async () => {
    createMock.mockResolvedValue(GOOD);
    const stats: SearchDigestStats = { outcome: 'none', searches: 0 };
    const digest = await searchDigest(input(), stats);
    expect(digest?.sources).toEqual(['example.com', 'news.example.org']);
    expect(stats).toMatchObject({ outcome: 'ok', searches: 1 });
    expect(stats.usage?.input_tokens).toBe(14_000);
    const [body, options] = createMock.mock.calls[0]!;
    expect(Object.keys(body).sort()).toEqual(
      ['max_tokens', 'messages', 'model', 'system', 'thinking', 'tools'].sort(),
    );
    expect(body).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 400,
      system: searchSystem(AS_OF),
      messages: [{ role: 'user', content: "What's the latest model Example Labs released?" }],
      tools: [
        {
          type: 'web_search_20250305',
          name: 'web_search',
          max_uses: 1,
          blocked_domains: [...SEARCH_BLOCKED_DOMAINS],
        },
      ],
      thinking: thinkingFor('fast'),
    });
    // Not retried: the deadline is short.
    expect(options).toMatchObject({ maxRetries: 0 });
  });

  it('gives null with "error" when the request fails', async () => {
    createMock.mockRejectedValue(new Error('overloaded'));
    const stats: SearchDigestStats = { outcome: 'none', searches: 0 };
    expect(await searchDigest(input(), stats)).toBeNull();
    expect(stats.outcome).toBe('error');
  });

  it('gives null with "timeout" when the deadline passes', async () => {
    createMock.mockImplementation(
      (_body: unknown, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason));
        }),
    );
    const stats: SearchDigestStats = { outcome: 'none', searches: 0 };
    expect(await searchDigest(input(AbortSignal.timeout(20)), stats)).toBeNull();
    expect(stats.outcome).toBe('timeout');
  });

  it('gives null for a refusal', async () => {
    createMock.mockResolvedValue(reply([textBlock('')], 'refusal', 0));
    const stats: SearchDigestStats = { outcome: 'none', searches: 0 };
    expect(await searchDigest(input(), stats)).toBeNull();
    expect(stats.outcome).toBe('error');
  });
});

/** An invented session full of private details that must never reach the search. */
const PRIVATE_REQUEST: AnswerRequest = {
  mode: 'answer',
  session: {
    type: 'interview',
    company: 'Zephyrine Holdings',
    role: 'Staff Engineer',
    description: 'Interview with Quentin Marlowe.',
    instructions: 'Mention my years at Brightwater.',
    keyTerms: ['Brightwater'],
    style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
    documents: [{ name: 'cv.pdf', text: 'Ottoline Faraday. Led payments at Brightwater.' }],
  },
  conversation: [
    [{ kind: 'line', speaker: 'them', text: 'Hi Ottoline, I am Quentin from Zephyrine.', at: 1 }],
  ],
  tail: [
    { speaker: 'you', text: 'Hello Quentin, nice to meet you.', at: 5 },
    { speaker: 'them', text: "What's the newest Example Labs model?", at: 9 },
  ],
};

describe('source quality (ADR-0190)', () => {
  it('leaves blocked sites out of the Note, whether cited or only found', () => {
    const cited = readSearchDigest(
      reply([
        SEARCH_USE,
        resultBlock(['https://blog.mean.ceo/x', 'https://www.example.com/a']),
        textBlock('- Model Nine is the newest (example.com, 2 Dec 2026)', [
          'https://blog.mean.ceo/x',
          'https://www.example.com/a',
        ]),
      ]),
      AS_OF,
    );
    expect(cited.digest?.sources).toEqual(['example.com']);
    const found = readSearchDigest(
      reply([
        SEARCH_USE,
        resultBlock([
          'https://news.theneuron.ai/y',
          'https://www.buildfastwithai.com/z',
          'https://news.example.org/b',
        ]),
        textBlock('- Model Nine is the newest (news.example.org, 3 Dec 2026)'),
      ]),
      AS_OF,
    );
    expect(found.digest?.sources).toEqual(['news.example.org']);
  });

  it('blocks each listed site and its subdomains, and nothing else', () => {
    for (const host of ['mean.ceo', 'blog.mean.ceo', 'BuildFastWithAI.com', 'news.theneuron.ai']) {
      expect(isBlockedSite(host)).toBe(true);
    }
    for (const host of [
      'notmean.ceo',
      'mean.ceo.example.com',
      'openai.com',
      'anthropic.com',
      'blog.google',
      'reuters.com',
      'en.wikipedia.org',
    ]) {
      expect(isBlockedSite(host)).toBe(false);
    }
  });

  it('lists plain host names the API accepts, at most 64, no duplicates, no primary source', () => {
    expect(SEARCH_BLOCKED_DOMAINS.length).toBeGreaterThan(0);
    expect(SEARCH_BLOCKED_DOMAINS.length).toBeLessThanOrEqual(64);
    expect(new Set(SEARCH_BLOCKED_DOMAINS).size).toBe(SEARCH_BLOCKED_DOMAINS.length);
    for (const domain of SEARCH_BLOCKED_DOMAINS) {
      // No scheme, port, path, wildcard, "www." or capital letter; at least two labels.
      expect(domain).toMatch(/^(?!www\.)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
    }
    for (const primary of ['openai.com', 'anthropic.com', 'google.com', 'wikipedia.org']) {
      expect(SEARCH_BLOCKED_DOMAINS).not.toContain(primary);
    }
  });

  it('keeps a trusted list the API accepts: plain host names, at most 64, none blocked', () => {
    expect(SEARCH_ALLOWED_DOMAINS.length).toBeGreaterThan(0);
    expect(SEARCH_ALLOWED_DOMAINS.length).toBeLessThanOrEqual(64);
    expect(new Set(SEARCH_ALLOWED_DOMAINS).size).toBe(SEARCH_ALLOWED_DOMAINS.length);
    for (const domain of SEARCH_ALLOWED_DOMAINS) {
      expect(domain).toMatch(/^(?!www\.)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
      expect(isBlockedSite(domain)).toBe(false);
    }
    for (const primary of ['openai.com', 'anthropic.com', 'blog.google', 'wikipedia.org']) {
      expect(SEARCH_ALLOWED_DOMAINS).toContain(primary);
    }
    // The API rejected these on 14 Dec 2026 ("not accessible to our user agent"): one would fail every request.
    for (const refused of [
      'reuters.com',
      'apnews.com',
      'nytimes.com',
      'wsj.com',
      'ft.com',
      'bbc.com',
      'theverge.com',
      'wired.com',
      'theguardian.com',
      'usatoday.com',
    ]) {
      expect(SEARCH_ALLOWED_DOMAINS).not.toContain(refused);
    }
    expect(isAllowedSite('en.wikipedia.org')).toBe(true);
    expect(isAllowedSite('blog.mean.ceo')).toBe(false);
  });

  it('sends the trusted list alone for a trusted search, the block-list alone for an open one', async () => {
    createMock.mockResolvedValue(GOOD);
    await searchDigest({ ...input(), sources: 'trusted' });
    await searchDigest(input());
    const [trusted, open] = createMock.mock.calls.map(([body]) => body.tools[0]);
    expect(trusted).toEqual({
      type: 'web_search_20250305',
      name: 'web_search',
      max_uses: 1,
      allowed_domains: [...SEARCH_ALLOWED_DOMAINS],
    });
    expect(open).toEqual({
      type: 'web_search_20250305',
      name: 'web_search',
      max_uses: 1,
      blocked_domains: [...SEARCH_BLOCKED_DOMAINS],
    });
  });

  it('names only trusted sites in a trusted search Note', () => {
    const read = readSearchDigest(
      reply([
        SEARCH_USE,
        resultBlock(['https://blog.google/a', 'https://unknown.example/b']),
        textBlock('- Model Nine is the newest (blog.google, 18 Nov 2026)', [
          'https://blog.google/a',
          'https://unknown.example/b',
        ]),
      ]),
      AS_OF,
      'trusted',
    );
    expect(read.digest?.sources).toEqual(['blog.google']);
  });

  it('keeps the results when the model asked for a second search that max_uses refused', () => {
    const read = readSearchDigest(
      reply([
        SEARCH_USE,
        resultBlock(['https://www.example.com/a']),
        { ...SEARCH_USE, id: 'srvtoolu_2' },
        {
          type: 'web_search_tool_result',
          tool_use_id: 'srvtoolu_2',
          content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' },
        },
        textBlock('- Model Nine is the newest (example.com, 2 Dec 2026)', [
          'https://www.example.com/a',
        ]),
      ]),
      AS_OF,
    );
    expect(read.outcome).toBe('ok');
    expect(read.digest?.digest).toBe('- Model Nine is the newest (example.com, 2 Dec 2026)');
    expect(read.digest?.sources).toEqual(['example.com']);
    // Any other error still fails the search.
    const failed = readSearchDigest(
      reply([
        SEARCH_USE,
        {
          type: 'web_search_tool_result',
          tool_use_id: 'srvtoolu_1',
          content: { type: 'web_search_tool_result_error', error_code: 'unavailable' },
        },
        textBlock('- Something'),
      ]),
      AS_OF,
    );
    expect(failed.outcome).toBe('error');
  });

  it('tells the search step which sources to trust, and holds only the date', () => {
    const system = searchSystem(AS_OF);
    expect(system).toContain("the subject's own site");
    expect(system).toContain('major news outlets and wire services');
    expect(system).toContain('Skip newsletters, AI news roundups, SEO and listicle blogs');
    expect(system).toContain("follow the subject's own site");
    // Still one search and the same reply shape.
    expect(system).toContain('Run one web search.');
    expect(system).toContain('"- fact (site, page date)"');
    expect(system).toBe(searchSystem(AS_OF));
    expect(system).toContain(`Today's date: ${AS_OF}.`);
  });
});

describe('the search request holds only the question (privacy)', () => {
  it('never sends the CV, documents, transcript, session details or names', async () => {
    createMock.mockResolvedValue(GOOD);
    const question = freshQuestion(PRIVATE_REQUEST);
    expect(question).toBe("What's the newest Example Labs model?");
    const lookup = lookUpFreshFacts(
      {
        question: question!,
        userId: 'user-1',
        model: 'claude-haiku-5-5',
        signal: new AbortController().signal,
        today: new Date('2026-12-12T09:00:00Z'),
      },
      {
        enabled: async () => true,
        searchesToday: async () => 0,
        countSearches: async () => undefined,
        search: searchDigest,
      },
    );
    await lookup.result;
    // ADR-0190: both requests (trusted and open) carry the sentence alone.
    expect(createMock).toHaveBeenCalledTimes(2);
    const sent = JSON.stringify(createMock.mock.calls.map(([body]) => body));
    for (const secret of [
      'Ottoline',
      'Quentin',
      'Zephyrine',
      'Brightwater',
      'Staff Engineer',
      'payments',
      'nice to meet you',
      'Interview with',
    ]) {
      expect(sent).not.toContain(secret);
    }
  });
});

describe('freshQuestion', () => {
  it('takes a typed question, cut to 300 characters', () => {
    expect(freshQuestion({ mode: 'chat', question: 'Any big AI news this week?' })).toBe(
      'Any big AI news this week?',
    );
    const long = `What is the latest release ${'of the thing '.repeat(40)}?`;
    const sent = freshQuestion({ mode: 'chat', question: long });
    expect(sent?.length).toBe(FRESH_QUESTION_MAX_CHARS);
  });

  it("takes the other side's last line: from the press's window, else the latest lines", () => {
    expect(
      freshQuestion({
        mode: 'answer',
        press: {
          recent: [
            { speaker: 'them', text: "Who's the current CEO of Example Labs?", at: 3 },
            { speaker: 'you', text: 'Let me think.', at: 4 },
          ],
        },
        tail: [{ speaker: 'them', text: 'How was your weekend?', at: 1 }],
      } as AnswerRequest),
    ).toBe("Who's the current CEO of Example Labs?");
    // The end of a long line holds its question.
    const long = `${'So anyway, '.repeat(40)}what's the latest version of Next.js?`;
    const sent = freshQuestion({ mode: 'answer', tail: [{ speaker: 'them', text: long, at: 1 }] });
    expect(sent?.endsWith("what's the latest version of Next.js?")).toBe(true);
    expect(sent!.length).toBeLessThanOrEqual(FRESH_QUESTION_MAX_CHARS);
  });

  it('gives null when the question is not about the latest things, or about the user', () => {
    expect(
      freshQuestion({ mode: 'chat', question: 'How would you reverse a linked list?' }),
    ).toBeNull();
    expect(
      freshQuestion({ mode: 'chat', question: 'Tell me about your current role.' }),
    ).toBeNull();
    expect(
      freshQuestion({
        mode: 'answer',
        tail: [{ speaker: 'you', text: 'Any news this week?', at: 1 }],
      }),
    ).toBeNull();
  });

  it('is never used for a screenshot, a warm-up, the hello test or Ask AI', () => {
    const question = "What's the latest model?";
    for (const mode of ['screenshot', 'warm', 'hello', 'kite'] as const) {
      expect(freshQuestion({ mode, question } as AnswerRequest)).toBeNull();
    }
  });
});

/**
 * Dependencies for lookUpFreshFacts() with spies.
 *
 * @param overrides The parts a test changes.
 * @returns The dependencies.
 */
function deps(overrides: Partial<FreshDeps> = {}): FreshDeps {
  return {
    enabled: vi.fn(async () => true),
    searchesToday: vi.fn(async () => 0),
    countSearches: vi.fn(async () => undefined),
    search: vi.fn<FreshDeps['search']>(async (_input, stats) => {
      stats!.outcome = 'ok';
      stats!.searches = 1;
      return {
        digest: '- A fact (example.com, 1 Dec 2026)',
        sources: ['example.com'],
        asOf: AS_OF,
      };
    }),
    ...overrides,
  };
}

/**
 * ADR-0190: a fake search that ends after a set time, with or without results, per site filter. It stops when its
 * signal aborts ('timeout' for the deadline, 'error' when stopped because the other search was used), as the real
 * searchDigest() does.
 *
 * @param plan For 'trusted' and 'open': [ms until it ends, whether it finds results].
 * @returns The fake.
 */
function plannedSearch(plan: Record<'trusted' | 'open', [number, boolean]>): FreshDeps['search'] {
  return vi.fn<FreshDeps['search']>(
    (sent, stats) =>
      new Promise((resolve) => {
        const sources = sent.sources ?? 'open';
        const [ms, found] = plan[sources];
        let ended = false;
        const timer = setTimeout(() => {
          ended = true;
          stats!.outcome = found ? 'ok' : 'none';
          stats!.searches = 1;
          resolve(
            found ? { digest: '- A fact', sources: [`${sources}.example`], asOf: AS_OF } : null,
          );
        }, ms);
        sent.signal.addEventListener('abort', () => {
          // Like the real request: stopping a search that has ended changes nothing.
          if (ended) return;
          clearTimeout(timer);
          const reason: unknown = sent.signal.reason;
          stats!.outcome =
            reason instanceof DOMException && reason.name === 'TimeoutError' ? 'timeout' : 'error';
          resolve(null);
        });
      }),
  );
}

/** A search's result, as chooseSearch() reads it. */
interface SearchResult {
  /** The digest, or null when the search found nothing. */
  digest: import('@/server/claude').SearchDigest | null;
}

describe('chooseSearch (ADR-0190)', () => {
  /**
   * A result that ends after `ms`.
   *
   * @param ms    When it ends.
   * @param found Whether it has results.
   * @returns The promise.
   */
  const after = (ms: number, found: boolean) =>
    new Promise<SearchResult>((resolve) =>
      setTimeout(
        () => resolve({ digest: found ? { digest: 'x', sources: [], asOf: AS_OF } : null }),
        ms,
      ),
    );

  it('picks A at once when it ends first with results', async () => {
    const started = performance.now();
    expect(await chooseSearch(after(5, true), after(300, true), 50)).toBe('A');
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('gives A the grace time after B, then picks B', async () => {
    expect(await chooseSearch(after(30, true), after(5, true), 100)).toBe('A');
    expect(await chooseSearch(after(300, true), after(5, true), 20)).toBe('B');
  });

  it('picks the one with results, or none', async () => {
    expect(await chooseSearch(after(5, false), after(20, true), 10)).toBe('B');
    expect(await chooseSearch(after(40, true), after(5, false), 10)).toBe('A');
    expect(await chooseSearch(after(5, false), after(10, false), 10)).toBe('none');
  });
});

/** lookUpFreshFacts()'s input. */
const LOOKUP = {
  question: "What's the newest Example Labs model?",
  userId: 'user-1',
  model: 'claude-haiku-5-5',
  signal: new AbortController().signal,
  today: new Date('2026-12-12T09:00:00Z'),
};

describe('lookUpFreshFacts', () => {
  it('reads no count and runs no search while the switch is off', async () => {
    const fake = deps({ enabled: vi.fn(async () => false) });
    const lookup = lookUpFreshFacts(LOOKUP, fake);
    expect(await lookup.allowed).toBe(false);
    expect((await lookup.result).log).toEqual({
      fired: true,
      ran: false,
      outcome: 'off',
      ms: 0,
      searches: 0,
    });
    expect(fake.searchesToday).not.toHaveBeenCalled();
    expect(fake.search).not.toHaveBeenCalled();
  });

  it('runs no search at the daily cap', async () => {
    const fake = deps({ searchesToday: vi.fn(async () => FRESH_DAILY_SEARCHES) });
    const lookup = lookUpFreshFacts(LOOKUP, fake);
    expect(await lookup.allowed).toBe(false);
    expect((await lookup.result).log.outcome).toBe('capped');
    expect(fake.search).not.toHaveBeenCalled();
  });

  it('treats an unreadable switch as off, and an unreadable count as zero', async () => {
    const broken = deps({ enabled: vi.fn(async () => Promise.reject(new Error('db'))) });
    expect(await lookUpFreshFacts(LOOKUP, broken).allowed).toBe(false);
    const counted = deps({ searchesToday: vi.fn(async () => Promise.reject(new Error('db'))) });
    expect(await lookUpFreshFacts(LOOKUP, counted).allowed).toBe(true);
  });

  it('searches with the fast model and the dated system text, and counts the search', async () => {
    const fake = deps();
    const lookup = lookUpFreshFacts(LOOKUP, fake);
    expect(await lookup.allowed).toBe(true);
    const { facts, log } = await lookup.result;
    expect(facts?.sources).toEqual(['example.com']);
    // ADR-0190: two searches (trusted and open), the same sentence and system text; one against the cap.
    expect(log).toMatchObject({ fired: true, ran: true, outcome: 'ok', searches: 2, used: 'A' });
    expect(vi.mocked(fake.search).mock.calls.map(([sent]) => sent.sources)).toEqual([
      'trusted',
      'open',
    ]);
    for (const [sent] of vi.mocked(fake.search).mock.calls) {
      expect(sent).toMatchObject({
        model: 'claude-haiku-5-5',
        question: LOOKUP.question,
        asOf: AS_OF,
        system: searchSystem(AS_OF),
      });
    }
    expect(fake.countSearches).toHaveBeenCalledTimes(1);
    expect(fake.countSearches).toHaveBeenCalledWith('user-1', 1);
  });

  it('stops waiting at the deadline, and counts the search that may have run', async () => {
    const fake = deps({
      search: vi.fn(
        (sent: { signal: AbortSignal }, stats: SearchDigestStats) =>
          new Promise((resolve) => {
            sent.signal.addEventListener('abort', () => {
              stats.outcome = 'timeout';
              resolve(null);
            });
          }),
      ) as unknown as FreshDeps['search'],
    });
    const { facts, log } = await lookUpFreshFacts({ ...LOOKUP, deadlineMs: 20 }, fake).result;
    expect(facts).toBeNull();
    expect(log).toMatchObject({ ran: true, outcome: 'timeout', searches: 0, used: 'none' });
    expect(log.a?.outcome).toBe('timeout');
    expect(log.b?.outcome).toBe('timeout');
    expect(log.ms).toBeGreaterThanOrEqual(15);
    expect(fake.countSearches).toHaveBeenCalledWith('user-1', 1);
  });

  it('does not count a search that never ran', async () => {
    const fake = deps({
      search: vi.fn<FreshDeps['search']>(async (_input, stats) => {
        stats!.outcome = 'error';
        stats!.searches = 0;
        return null;
      }),
    });
    const { log } = await lookUpFreshFacts(LOOKUP, fake).result;
    expect(log.outcome).toBe('error');
    expect(fake.countSearches).not.toHaveBeenCalled();
  });

  it('uses the trusted search when it has results, even after the open one (ADR-0190)', async () => {
    const fake = deps({ search: plannedSearch({ trusted: [40, true], open: [5, true] }) });
    const { facts, log } = await lookUpFreshFacts({ ...LOOKUP, preferTrustedMs: 200 }, fake).result;
    expect(log.used).toBe('A');
    expect(facts?.sources).toEqual(['trusted.example']);
    expect(log.a?.outcome).toBe('ok');
    expect(log.b?.outcome).toBe('ok');
  });

  it('uses the open search when the trusted one is not back within the grace time (ADR-0190)', async () => {
    const fake = deps({ search: plannedSearch({ trusted: [400, true], open: [5, true] }) });
    const { facts, log } = await lookUpFreshFacts({ ...LOOKUP, preferTrustedMs: 30 }, fake).result;
    expect(log.used).toBe('B');
    expect(facts?.sources).toEqual(['open.example']);
    // B's 5 ms plus the 30 ms grace, not A's 400 ms; A is stopped.
    expect(log.ms).toBeLessThan(200);
    expect(log.a?.outcome).toBe('error');
    expect(fake.countSearches).toHaveBeenCalledWith('user-1', 1);
  });

  it('waits for the other search when one finds nothing, and uses neither when both find nothing (ADR-0190)', async () => {
    const openOnly = await lookUpFreshFacts(
      { ...LOOKUP, preferTrustedMs: 10 },
      deps({ search: plannedSearch({ trusted: [5, false], open: [40, true] }) }),
    ).result;
    expect(openOnly.log.used).toBe('B');
    expect(openOnly.facts?.sources).toEqual(['open.example']);
    // B found nothing: A is waited for past the grace time.
    const trustedLate = await lookUpFreshFacts(
      { ...LOOKUP, preferTrustedMs: 10 },
      deps({ search: plannedSearch({ trusted: [60, true], open: [5, false] }) }),
    ).result;
    expect(trustedLate.log.used).toBe('A');
    const neither = await lookUpFreshFacts(
      LOOKUP,
      deps({ search: plannedSearch({ trusted: [5, false], open: [10, false] }) }),
    ).result;
    expect(neither.facts).toBeNull();
    expect(neither.log).toMatchObject({ used: 'none', outcome: 'none' });
  });

  it('never waits for the trusted search past the deadline (ADR-0190)', async () => {
    const fake = deps({ search: plannedSearch({ trusted: [5_000, true], open: [5, true] }) });
    const { log } = await lookUpFreshFacts(
      { ...LOOKUP, deadlineMs: 60, preferTrustedMs: 5_000 },
      fake,
    ).result;
    expect(log.used).toBe('B');
    expect(log.ms).toBeLessThan(1_000);
    expect(log.a?.outcome).toBe('timeout');
  });

  it('waits at most the measured deadline, capped at 5 s', () => {
    expect(FRESH_DEADLINE_MS).toBeGreaterThan(0);
    expect(FRESH_DEADLINE_MS).toBeLessThanOrEqual(5_000);
  });
});

/**
 * Collects a generator's items and result.
 *
 * @param source The generator.
 * @returns The items and the result.
 */
async function collect<T, R>(
  source: AsyncGenerator<T, R, undefined>,
): Promise<{ items: T[]; result: R }> {
  const items: T[] = [];
  let next = await source.next();
  while (!next.done) {
    items.push(next.value);
    next = await source.next();
  }
  return { items, result: next.value };
}

/**
 * A reply built from the results: says whether it got some.
 *
 * @param facts The results.
 * @returns The reply.
 */
async function* replyFrom(facts: unknown): AsyncGenerator<string, string, undefined> {
  yield facts ? 'with results' : 'without results';
  return 'done';
}

describe('withFreshFacts', () => {
  it("sends 'checking' first when the search runs, then the reply with its results", async () => {
    const onLog = vi.fn();
    const { items, result } = await collect(
      withFreshFacts(lookUpFreshFacts(LOOKUP, deps()), replyFrom, onLog),
    );
    expect(items).toEqual([{ status: 'checking' }, 'with results']);
    expect(result).toBe('done');
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'ok', ran: true }));
  });

  it('sends no status and answers without results when the search does not run', async () => {
    const onLog = vi.fn();
    const { items } = await collect(
      withFreshFacts(
        lookUpFreshFacts(LOOKUP, deps({ enabled: vi.fn(async () => false) })),
        replyFrom,
        onLog,
      ),
    );
    expect(items).toEqual(['without results']);
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'off', ran: false }));
  });

  it('asks again once, with the same results, when the searched reply has no text (ADR-0189)', async () => {
    const onLog = vi.fn();
    const seen: unknown[] = [];
    let tries = 0;
    /**
     * A reply whose first try holds only its hidden lines, and whose second try answers.
     *
     * @param facts The results it was built from.
     * @yields The items.
     * @returns Which try ended.
     */
    async function* emptyThenAnswer(facts: unknown) {
      seen.push(facts);
      tries += 1;
      yield { meta: 'first label' };
      yield '\n';
      if (tries === 1) return 'first';
      yield 'Model Nine.';
      return 'second';
    }
    const { items, result } = await collect(
      withFreshFacts(lookUpFreshFacts(LOOKUP, deps()), emptyThenAnswer, onLog),
    );
    // The empty first try sends nothing; the second try's items go out as they come.
    expect(items).toEqual([{ status: 'checking' }, { meta: 'first label' }, '\n', 'Model Nine.']);
    expect(result).toBe('second');
    expect(tries).toBe(2);
    expect(seen[0]).not.toBeNull();
    expect(seen[1]).toBe(seen[0]);
    expect(onLog.mock.calls[0]![0]).toMatchObject({ ran: true, emptyRetry: true });
  });

  it('does not ask again when the first try answers, or when the search did not run (ADR-0189)', async () => {
    let tries = 0;
    /**
     * A reply with no text at all.
     *
     * @yields Nothing.
     * @returns 'empty'.
     */
    async function* silent(): AsyncGenerator<string, string, undefined> {
      tries += 1;
      return 'empty';
    }
    const onLog = vi.fn();
    await collect(withFreshFacts(lookUpFreshFacts(LOOKUP, deps()), replyFrom, onLog));
    expect(onLog.mock.calls[0]![0].emptyRetry).toBeUndefined();
    await collect(
      withFreshFacts(
        lookUpFreshFacts(LOOKUP, deps({ enabled: vi.fn(async () => false) })),
        silent,
        vi.fn(),
      ),
    );
    expect(tries).toBe(1);
  });

  it('stops the reply when the browser leaves during it (ADR-0189)', async () => {
    const stopped = vi.fn();
    /**
     * A reply that never ends by itself.
     *
     * @yields A hidden line's item, then waits.
     * @returns Never.
     */
    async function* endless(): AsyncGenerator<unknown, string, undefined> {
      try {
        yield { meta: 'label' };
        yield 'First words.';
        await new Promise(() => undefined);
        return 'never';
      } finally {
        stopped();
      }
    }
    const reply = withFreshFacts(lookUpFreshFacts(LOOKUP, deps()), endless, vi.fn());
    expect((await reply.next()).value).toEqual({ status: 'checking' });
    expect((await reply.next()).value).toEqual({ meta: 'label' });
    expect((await reply.next()).value).toBe('First words.');
    await reply.return('left');
    expect(stopped).toHaveBeenCalledTimes(1);
  });
});
