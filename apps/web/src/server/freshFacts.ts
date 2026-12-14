/**
 * File: apps/web/src/server/freshFacts.ts
 * Purpose: ADR-0188: the web search step of a live answer. For a typed question or the other side's last line that
 *          asks about something that changes over time (needsFreshInfo() in @kite/shared), unless an admin turned the
 *          "Web search for live answers" switch off (it is on by default), and while the user is under the daily cap,
 *          it asks Claude to look the question up (searchDigest() in claude.ts) with the question sentence alone (twice
 *          at once since ADR-0190: on trusted sites and on the open web, preferring the trusted results), waits at most
 *          FRESH_DEADLINE_MS, and hands the answer's prompt a short dated digest (webResultsLines() in prompt.ts).
 *          Without results (off, capped, nothing found, an error or the deadline) the answer goes on as before.
 * Used by: app/api/answer/route.ts; tests
 * Depends on: @kite/shared (needsFreshInfo), src/server/answer-meta.ts (ReplyStatus), src/server/claude.ts
 *             (searchDigest), src/server/prompt.ts (dayInWords), src/server/modelAccess.ts (getWebSearchEnabled),
 *             src/server/usage.ts (searchesToday, countSearches)
 * Architecture: docs/decisions/ADR-0188-live-answers-today-and-web-search.md;
 *               docs/decisions/ADR-0189-live-answers-self-talk-and-empty-replies.md (the second try);
 *               docs/decisions/ADR-0190-live-answers-search-source-quality.md (which sources the search trusts)
 *
 * Privacy: the search request carries the fixed system text below and ONE sentence (at most
 * FRESH_QUESTION_MAX_CHARS characters): never the CV, documents, transcript, session details, user instructions,
 * or anyone's name or company from the session. The search provider sees only the query Claude writes from that
 * sentence. Nothing here logs text: the route logs flags, counts and timings only.
 */
import 'server-only';
import { needsFreshInfo, type AnswerRequest } from '@kite/shared';
import type { ReplyStatus } from './answer-meta';
import {
  searchDigest,
  type SearchDigest,
  type SearchDigestStats,
  type SearchSources,
} from './claude';
import { getWebSearchEnabled } from './modelAccess';
import { dayInWords } from './prompt';
import { countSearches, searchesToday } from './usage';

/**
 * ADR-0188: how long an answer waits for the web search step, ms, from when the search request is sent. Set from
 * scripts/measure-search.ts on 12 Dec 2026 (10 requests, all found results: p50 2,840 ms, p95 3,431 ms), the p95
 * rounded up to the next 100 ms; the developer's cap is 5,000 ms. A search that takes longer is dropped and the
 * answer goes on without it.
 */
export const FRESH_DEADLINE_MS = 3_500;

/**
 * ADR-0190: how much longer, ms, the trusted search (A) is waited for once the open search (B) has results. Short, so
 * a trusted answer is preferred without a noticeable wait; never past FRESH_DEADLINE_MS.
 */
export const FRESH_PREFER_TRUSTED_MS = 500;

/**
 * ADR-0188: web searches a user may run a day (UTC). Not part of the daily answer limit. ADR-0190: one looked-up
 * question counts as one, though it runs two searches at once.
 */
export const FRESH_DAILY_SEARCHES = 30;

/** ADR-0188: most characters of the question sentence sent to the search step. */
export const FRESH_QUESTION_MAX_CHARS = 300;

/**
 * ADR-0188: the fixed system text of the search step. It holds nothing from the session: only how to search and
 * how to reply, and today's date (so a query about "the latest" can name the year). ADR-0190: it says which sources
 * to trust (the subject's own site, then major news outlets and wire services, then Wikipedia), to skip aggregators,
 * newsletters and SEO blogs, and to follow the subject's own site when sources disagree, so the headline facts
 * (names, versions, dates, roles) come from primary sources. The known aggregators are also blocked outright
 * (SEARCH_BLOCKED_DOMAINS in claude.ts).
 *
 * @param asOf Today's date in words ("12 December 2026").
 * @returns The text.
 * Called from: lookUpFreshFacts(); scripts/measure-search.ts; tests
 */
export function searchSystem(asOf: string): string {
  return `You look up current facts on the web for a live call assistant. Today's date: ${asOf}.
The user's message is one question someone asked during a call. Run one web search. Make the query only from the question's public subject (a product, company, public figure, event, version, market or result), with the year when it helps. Never put anything about the people talking in the query: no names of people in the conversation, no employers, no personal details, and no words like "my", "our" or "your".
Trust sources in this order: the subject's own site (the company's or project's announcements, blog, docs or release notes), then major news outlets and wire services, then Wikipedia. Skip newsletters, AI news roundups, SEO and listicle blogs, and model-comparison or aggregator sites. Use a fact only if a trusted source in the results states it. When sources disagree about what is newest, the current version or who holds a role, follow the subject's own site, else the most recent major outlet.
Then reply with at most 5 short bullets, newest first, each in the form "- fact (site, page date)", using only what the results say. No introduction, no conclusion, no advice and no questions.
If the results do not answer the question, reply with exactly NO_RESULTS.`;
}

/**
 * ADR-0188: the sentence a request would look up, or null when it should not be looked up. A typed question ('chat'),
 * or the other side's last line ('answer': from the press's window, else the latest lines), at most
 * FRESH_QUESTION_MAX_CHARS characters, and only when needsFreshInfo() says so. Never for a screenshot, a warm-up,
 * the hello test or the Ask AI page (v1).
 *
 * @param request The answer request.
 * @returns The sentence, or null.
 * Called from: POST in app/api/answer/route.ts; tests
 */
export function freshQuestion(request: AnswerRequest): string | null {
  let text = '';
  if (request.mode === 'chat') {
    text = (request.question ?? '').trim().slice(0, FRESH_QUESTION_MAX_CHARS);
  } else if (request.mode === 'answer') {
    const recent = request.press?.recent ?? [];
    const lines = recent.length > 0 ? recent : (request.tail ?? []);
    const last = lines.findLast((line) => line.speaker === 'them');
    // The end of a long line holds its question.
    text = (last?.text ?? '').trim().slice(-FRESH_QUESTION_MAX_CHARS).trim();
  }
  return text !== '' && needsFreshInfo(text) ? text : null;
}

/** ADR-0188: how a request's web search step ended, as the route logs it. */
export type FreshOutcome = 'ok' | 'timeout' | 'error' | 'none' | 'capped' | 'off';

/** ADR-0190: how one of a lookup's two searches ended, for the log (no text). */
export interface SearchRunLog {
  /** How it ended ('error' also when it was stopped because the other search was used). */
  outcome: SearchDigestStats['outcome'];
  /** Ms from the lookup's start to its end. */
  ms: number;
}

/** ADR-0188: the `fresh` field of the route's 'answer: done' log line: flags, counts and timings only. */
export interface FreshLog {
  /** The question matched needsFreshInfo(). */
  fired: boolean;
  /** A search request was sent. */
  ran: boolean;
  /** How it ended ('none' when it did not fire, or found nothing). */
  outcome: FreshOutcome;
  /** How long the answer waited for it, ms (0 when it did not run). */
  ms: number;
  /** Web searches the API ran, both requests together (billed per search). */
  searches: number;
  /** ADR-0190: whose results the answer got: 'A' (trusted sites), 'B' (open web) or 'none'. Absent when no search ran. */
  used?: 'A' | 'B' | 'none';
  /** ADR-0190: how the trusted search (A) ended, and its ms from the lookup's start. */
  a?: SearchRunLog;
  /** ADR-0190: how the open search (B) ended, and its ms from the lookup's start. */
  b?: SearchRunLog;
  /**
   * ADR-0189: set (true) when the reply that waited for the search ended with no answer text and was asked again once
   * with the same results (withFreshFacts()). Absent otherwise.
   */
  emptyRetry?: boolean;
}

/** ADR-0188: the log of a request whose question did not match (no search, no wait). */
export const NOT_FIRED: FreshLog = {
  fired: false,
  ran: false,
  outcome: 'none',
  ms: 0,
  searches: 0,
};

/** ADR-0188: what a started lookup gives the route. */
export interface FreshLookup {
  /** Resolves true when the search runs (switch on, under the cap), so the route says "Checking the latest…". */
  allowed: Promise<boolean>;
  /** Resolves (never rejects) with the digest, or null, and the log; at most FRESH_DEADLINE_MS after the start. */
  result: Promise<{ facts: SearchDigest | null; log: FreshLog }>;
}

/** ADR-0188: what lookUpFreshFacts() needs, replaceable in tests. */
export interface FreshDeps {
  /** The admin's switch (on unless an admin turned it off). */
  enabled: () => Promise<boolean>;
  /** The user's searches today. */
  searchesToday: (userId: string) => Promise<number>;
  /** Adds a user's searches to today's count. */
  countSearches: (userId: string, searches: number) => Promise<void>;
  /** The search itself. */
  search: typeof searchDigest;
}

/** The real dependencies. */
const DEPS: FreshDeps = {
  enabled: () => getWebSearchEnabled(),
  searchesToday: (userId) => searchesToday(userId),
  countSearches: (userId, searches) => countSearches(userId, searches),
  search: searchDigest,
};

/** ADR-0188: input for lookUpFreshFacts(). */
export interface FreshInput {
  /** The sentence to look up (freshQuestion()). Never logged. */
  question: string;
  /** The signed-in user (for the switch's cap). */
  userId: string;
  /** The fast model's id (KITE_MODEL_FAST), whatever the session's model. */
  model: string;
  /** The route's signal (the browser leaving, the daily limit, the 60 s limit). */
  signal: AbortSignal;
  /** When the request arrived (its date is the "as of"). */
  today: Date;
  /** How long to wait, ms (default FRESH_DEADLINE_MS). */
  deadlineMs?: number;
  /** ADR-0190: how long A is still waited for once B has results, ms (default FRESH_PREFER_TRUSTED_MS). */
  preferTrustedMs?: number;
}

/**
 * ADR-0188: starts a question's web search step: reads the admin's switch, then (only when it is on) the user's
 * searches today, then (under FRESH_DAILY_SEARCHES) runs searchDigest() with a deadline. A search that ran is added to
 * the user's count afterwards, without holding the answer up; one cut off at the deadline counts as one search
 * (it may have run). Never rejects.
 *
 * ADR-0190: two searches run at once under the one deadline: A on the trusted sites (SEARCH_ALLOWED_DOMAINS) and B on
 * the open web (without SEARCH_BLOCKED_DOMAINS). chooseSearch() picks A when it has results, waiting for it at most
 * FRESH_PREFER_TRUSTED_MS after B has results; the other is stopped. The question counts once against the cap. The
 * log says which was used and how each ended (outcomes and ms only).
 *
 * @param input See FreshInput.
 * @param deps  The switch, the counts and the search (tests pass their own).
 * @returns See FreshLookup.
 * Called from: POST in app/api/answer/route.ts; tests
 */
export function lookUpFreshFacts(input: FreshInput, deps: FreshDeps = DEPS): FreshLookup {
  // The switch first (cached for 60 s, so usually no database read): while it is off, nothing more is read.
  const gate: Promise<'go' | 'off' | 'capped'> = deps
    .enabled()
    .catch(() => false)
    .then(async (on) => {
      if (!on) return 'off';
      // Fail open on the count, as the daily limit does: an unreadable counter never stops an answer.
      const count = await deps.searchesToday(input.userId).catch(() => 0);
      return count >= FRESH_DAILY_SEARCHES ? 'capped' : 'go';
    });
  const result = gate.then(async (state) => {
    if (state !== 'go') {
      return {
        facts: null,
        log: { fired: true, ran: false, outcome: state, ms: 0, searches: 0 } satisfies FreshLog,
      };
    }
    const startedAt = performance.now();
    const asOf = dayInWords(input.today);
    // ADR-0190: both searches share the route's signal and one deadline; each can also be stopped on its own once
    // the other is chosen. The same fixed system text and the same sentence go to both (privacy unchanged).
    const deadline = AbortSignal.timeout(input.deadlineMs ?? FRESH_DEADLINE_MS);
    const start = (sources: SearchSources): StartedSearch => {
      const stop = new AbortController();
      const stats: SearchDigestStats = { outcome: 'none', searches: 0 };
      const done = deps
        .search(
          {
            model: input.model,
            system: searchSystem(asOf),
            question: input.question,
            asOf,
            signal: AbortSignal.any([input.signal, deadline, stop.signal]),
            sources,
          },
          stats,
        )
        .then((digest) => ({ digest, ms: Math.round(performance.now() - startedAt) }));
      return { stop, stats, done };
    };
    const trusted = start('trusted');
    const open = start('open');
    const used = await chooseSearch(
      trusted.done,
      open.done,
      input.preferTrustedMs ?? FRESH_PREFER_TRUSTED_MS,
    );
    const ms = Math.round(performance.now() - startedAt);
    // The search not used is stopped if still running (its result would be thrown away; stopping one that has ended
    // changes nothing), and both are read for the log.
    if (used !== 'A') trusted.stop.abort();
    if (used !== 'B') open.stop.abort();
    const [a, b] = await Promise.all([trusted.done, open.done]);
    const facts = used === 'A' ? a.digest : used === 'B' ? b.digest : null;
    const searches = trusted.stats.searches + open.stats.searches;
    // One question is one search against the daily cap, whichever ran (a search cut off at the deadline may have run).
    const ran =
      searches > 0 || trusted.stats.outcome === 'timeout' || open.stats.outcome === 'timeout';
    if (ran) void deps.countSearches(input.userId, 1).catch(() => undefined);
    return {
      facts,
      log: {
        fired: true,
        ran: true,
        outcome: used === 'A' ? 'ok' : used === 'B' ? 'ok' : noneOutcome(trusted.stats, open.stats),
        ms,
        searches,
        used,
        a: { outcome: trusted.stats.outcome, ms: a.ms },
        b: { outcome: open.stats.outcome, ms: b.ms },
      } satisfies FreshLog,
    };
  });
  return { allowed: gate.then((state) => state === 'go'), result };
}

/** ADR-0190: one of the two searches of a lookup, as started. */
interface StartedSearch {
  /** Stops this search alone (when the other one is used). */
  stop: AbortController;
  /** Its outcome and searches, filled in when it ends. */
  stats: SearchDigestStats;
  /** Resolves (never rejects) with its digest, or null, and the ms from the lookup's start to its end. */
  done: Promise<{ digest: SearchDigest | null; ms: number }>;
}

/**
 * ADR-0190: the log outcome of a lookup that used neither search: 'timeout' when either hit the deadline, else
 * 'error' when either failed, else 'none' (both found nothing).
 *
 * @param a The trusted search's stats.
 * @param b The open search's stats.
 * @returns The outcome.
 * Called from: lookUpFreshFacts()
 */
function noneOutcome(a: SearchDigestStats, b: SearchDigestStats): FreshOutcome {
  if (a.outcome === 'timeout' || b.outcome === 'timeout') return 'timeout';
  if (a.outcome === 'error' || b.outcome === 'error') return 'error';
  return 'none';
}

/**
 * ADR-0190: picks between the trusted search (A) and the open search (B), which run at the same time:
 * - A as soon as it ends with results;
 * - when B ends with results first, A still gets `preferTrustedMs` more; then B;
 * - when one ends with nothing, the other is waited for; when both end with nothing, neither.
 * Never waits past the searches themselves, and they end at the lookup's deadline (each resolves null when
 * aborted), so the deadline bounds the wait.
 *
 * @param a               The trusted search's result.
 * @param b               The open search's result.
 * @param preferTrustedMs How long A is still waited for after B ended with results (FRESH_PREFER_TRUSTED_MS).
 * @returns 'A', 'B' or 'none'.
 * Called from: lookUpFreshFacts(); tests
 */
export function chooseSearch(
  a: Promise<{ digest: SearchDigest | null }>,
  b: Promise<{ digest: SearchDigest | null }>,
  preferTrustedMs: number,
): Promise<'A' | 'B' | 'none'> {
  return new Promise((resolve) => {
    let aEnded = false;
    let aFound = false;
    let bEnded = false;
    let bFound = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const settle = (choice: 'A' | 'B' | 'none') => {
      clearTimeout(grace);
      resolve(choice);
    };
    const check = () => {
      if (aEnded && aFound) return settle('A');
      if (aEnded && bEnded) return settle(bFound ? 'B' : 'none');
      // B has results and A is still running: give A a little longer, never more.
      if (bEnded && bFound && grace === undefined) {
        grace = setTimeout(() => settle('B'), preferTrustedMs);
      }
    };
    void a.then(({ digest }) => {
      aEnded = true;
      aFound = digest !== null;
      check();
    });
    void b.then(({ digest }) => {
      bEnded = true;
      bFound = digest !== null;
      check();
    });
  });
}

/**
 * ADR-0189: whether a reply item is answer text (a string with more than white space), not a hidden line's item.
 *
 * @param item A reply item.
 * @returns True for answer text.
 * Called from: withFreshFacts()
 */
function isAnswerText(item: unknown): boolean {
  return typeof item === 'string' && item.trim() !== '';
}

/**
 * ADR-0188: a reply that waits for a web search first. When the search runs it sends the 'checking' status at once
 * (the browser shows "Checking the latest…" and its resend timer stops), waits for the lookup (at most
 * FRESH_DEADLINE_MS), then builds and streams the reply with the results, or without them (off, capped, nothing
 * found, an error or the deadline), exactly as an answer that was never looked up.
 *
 * ADR-0189: when the search ran, a reply that ends with no answer text (measured: about 1 in 17 searched replies held
 * only the hidden lines) is asked again once, with the same results and no second search, instead of leaving the
 * browser to ask again (which would search again). Until the first reply's first word, its other items (the hidden
 * lines' meta and question) are held, so an empty first reply sends nothing; after it, everything goes out as it
 * comes. The log gains `emptyRetry: true`. A reply whose search did not run is passed through as before.
 *
 * @param lookup The started lookup (lookUpFreshFacts()).
 * @param build  Builds the reply's items from the results (null: none).
 * @param onLog  Receives the lookup's log, before the reply starts (the route's 'answer: done' line).
 * @returns The status (when the search runs), then the reply's items and its result.
 * Called from: POST in app/api/answer/route.ts; tests
 */
export async function* withFreshFacts<T, R>(
  lookup: FreshLookup,
  build: (facts: SearchDigest | null) => AsyncGenerator<T, R, undefined>,
  onLog: (log: FreshLog) => void,
): AsyncGenerator<T | ReplyStatus, R, undefined> {
  if (await lookup.allowed) yield { status: 'checking' };
  const { facts, log } = await lookup.result;
  onLog(log);
  if (!log.ran) return yield* build(facts);
  const first = build(facts);
  // ADR-0189: the first reply's items before its first word (meta, question, white space).
  const held: T[] = [];
  let spoke = false;
  try {
    for (;;) {
      const next = await first.next();
      if (next.done) {
        if (spoke) return next.value;
        break;
      }
      const item = next.value;
      if (spoke) {
        yield item;
      } else if (isAnswerText(item)) {
        spoke = true;
        yield* held;
        yield item;
      } else {
        held.push(item);
      }
    }
  } finally {
    // The browser left (or the reply ended): stop the first reply, so Claude stops writing it. A no-op once it is done.
    await first.return(undefined as R);
  }
  // The log object is the one onLog() received, so the route's 'answer: done' line shows the second try.
  log.emptyRetry = true;
  return yield* build(facts);
}
