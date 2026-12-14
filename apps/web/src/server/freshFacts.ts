/**
 * File: apps/web/src/server/freshFacts.ts
 * Purpose: ADR-0188: the web search step of a live answer. For a typed question or the other side's last line that
 *          asks about something that changes over time (needsFreshInfo() in @kite/shared), unless an admin turned the
 *          "Web search for live answers" switch off (it is on by default), and while the user is under the daily cap,
 *          it asks Claude to look the question up (searchDigest() in claude.ts) with the question sentence alone, waits at most
 *          FRESH_DEADLINE_MS, and hands the answer's prompt a short dated digest (webResultsLines() in prompt.ts).
 *          Without results (off, capped, nothing found, an error or the deadline) the answer goes on as before.
 * Used by: app/api/answer/route.ts; tests
 * Depends on: @kite/shared (needsFreshInfo), src/server/answer-meta.ts (ReplyStatus), src/server/claude.ts
 *             (searchDigest), src/server/prompt.ts (dayInWords), src/server/modelAccess.ts (getWebSearchEnabled),
 *             src/server/usage.ts (searchesToday, countSearches)
 * Architecture: docs/decisions/ADR-0188-live-answers-today-and-web-search.md
 *
 * Privacy: the search request carries the fixed system text below and ONE sentence (at most
 * FRESH_QUESTION_MAX_CHARS characters): never the CV, documents, transcript, session details, user instructions,
 * or anyone's name or company from the session. The search provider sees only the query Claude writes from that
 * sentence. Nothing here logs text: the route logs flags, counts and timings only.
 */
import 'server-only';
import { needsFreshInfo, type AnswerRequest } from '@kite/shared';
import type { ReplyStatus } from './answer-meta';
import { searchDigest, type SearchDigest, type SearchDigestStats } from './claude';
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

/** ADR-0188: web searches a user may run a day (UTC). Not part of the daily answer limit. */
export const FRESH_DAILY_SEARCHES = 30;

/** ADR-0188: most characters of the question sentence sent to the search step. */
export const FRESH_QUESTION_MAX_CHARS = 300;

/**
 * ADR-0188: the fixed system text of the search step. It holds nothing from the session: only how to search and
 * how to reply, and today's date (so a query about "the latest" can name the year).
 *
 * @param asOf Today's date in words ("12 December 2026").
 * @returns The text.
 * Called from: lookUpFreshFacts(); scripts/measure-search.ts; tests
 */
export function searchSystem(asOf: string): string {
  return `You look up current facts on the web for a live call assistant. Today's date: ${asOf}.
The user's message is one question someone asked during a call. Run one web search. Make the query only from the question's public subject (a product, company, public figure, event, version, market or result), with the year when it helps. Never put anything about the people talking in the query: no names of people in the conversation, no employers, no personal details, and no words like "my", "our" or "your".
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
  /** Web searches the API ran (billed per search). */
  searches: number;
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
}

/**
 * ADR-0188: starts a question's web search step: reads the admin's switch, then (only when it is on) the user's
 * searches today, then (under FRESH_DAILY_SEARCHES) runs searchDigest() with a deadline. A search that ran is added to
 * the user's count afterwards, without holding the answer up; one cut off at the deadline counts as one search
 * (it may have run). Never rejects.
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
    const stats: SearchDigestStats = { outcome: 'none', searches: 0 };
    const asOf = dayInWords(input.today);
    const facts = await deps.search(
      {
        model: input.model,
        system: searchSystem(asOf),
        question: input.question,
        asOf,
        signal: AbortSignal.any([
          input.signal,
          AbortSignal.timeout(input.deadlineMs ?? FRESH_DEADLINE_MS),
        ]),
      },
      stats,
    );
    const counted = stats.outcome === 'timeout' ? Math.max(1, stats.searches) : stats.searches;
    if (counted > 0) {
      void deps.countSearches(input.userId, counted).catch(() => undefined);
    }
    return {
      facts,
      log: {
        fired: true,
        ran: true,
        outcome: stats.outcome,
        ms: Math.round(performance.now() - startedAt),
        searches: stats.searches,
      } satisfies FreshLog,
    };
  });
  return { allowed: gate.then((state) => state === 'go'), result };
}

/**
 * ADR-0188: a reply that waits for a web search first. When the search runs it sends the 'checking' status at once
 * (the browser shows "Checking the latest…" and its resend timer stops), waits for the lookup (at most
 * FRESH_DEADLINE_MS), then builds and streams the reply with the results, or without them (off, capped, nothing
 * found, an error or the deadline), exactly as an answer that was never looked up.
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
  return yield* build(facts);
}
