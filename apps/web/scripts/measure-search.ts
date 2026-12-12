/**
 * File: apps/web/scripts/measure-search.ts
 * Purpose: ADR-0188: measures the live answers' web search step (searchDigest() in src/server/claude.ts) as the
 *          route runs it: the five time-sensitive test questions, twice each (10 requests), one after another, each
 *          with the 5,000 ms upper limit. Prints, per request, its time, outcome, searches, digest size and token
 *          counts, then p50/p95 and the cost; FRESH_DEADLINE_MS in src/server/freshFacts.ts is set from the p95.
 *          Never prints a question, query, digest or URL.
 *          Usage: pnpm --filter web measure:search [--dry-run]
 *          Paid: 10 requests to the fast model, each with at most one web search ($10 per 1,000 searches), about
 *          $0.11 in all. Run it only after the developer agreed (CLAUDE.md "Claude key and spend").
 * Used by: the developer, when the search step or its deadline changes
 * Depends on: src/server (claude, env, freshFacts, prompt), scripts/lib (require-key, spend)
 * Architecture: docs/decisions/ADR-0188-live-answers-today-and-web-search.md
 */
import { searchDigest, type SearchDigestStats } from '@/server/claude';
import { getClaudeEnv } from '@/server/env';
import { searchSystem } from '@/server/freshFacts';
import { dayInWords } from '@/server/prompt';
import { requireKey } from './lib/require-key';
import { requestCost } from './lib/spend';

/** The developer's time-sensitive test questions (ADR-0188, 1 to 5). */
const QUESTIONS = [
  "What's the latest model OpenAI has released?",
  "What's the newest Claude model?",
  'Any big AI news this week?',
  "Who's the current CEO of OpenAI?",
  "What's the latest version of Next.js?",
];

/** Each question is asked this many times. */
const ROUNDS = 2;

/** The upper limit on the deadline (the developer's 5,000 ms cap). */
const LIMIT_MS = 5_000;

/** Dollars per web search. */
const SEARCH_PRICE = 0.01;

/**
 * The value at a percentile of sorted numbers (nearest rank).
 *
 * @param sorted Ascending numbers.
 * @param p      The percentile, 0 to 100.
 * @returns The value.
 * Called from: main()
 */
function percentile(sorted: readonly number[], p: number): number {
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1]!;
}

/**
 * Runs the 10 requests and prints the numbers.
 *
 * @returns Nothing.
 * Called from: the command line
 */
async function main(): Promise<void> {
  const total = QUESTIONS.length * ROUNDS;
  console.info(
    `measure-search: ${total} requests to the fast model, at most one web search each (paid).`,
  );
  if (process.argv.includes('--dry-run')) return;
  requireKey('measure-search');
  const model = getClaudeEnv().modelFast;
  const asOf = dayInWords(new Date());
  const times: number[] = [];
  let dollars = 0;
  for (let round = 1; round <= ROUNDS; round += 1) {
    for (const [index, question] of QUESTIONS.entries()) {
      const stats: SearchDigestStats = { outcome: 'none', searches: 0 };
      const startedAt = performance.now();
      const digest = await searchDigest(
        {
          model,
          system: searchSystem(asOf),
          question,
          asOf,
          signal: AbortSignal.timeout(LIMIT_MS),
        },
        stats,
      );
      const ms = Math.round(performance.now() - startedAt);
      times.push(ms);
      const cost =
        (stats.usage ? requestCost(model, stats.usage) : 0) + stats.searches * SEARCH_PRICE;
      dollars += cost;
      console.info(
        `q${index + 1} round ${round}: ${ms} ms, ${stats.outcome}, searches ${stats.searches}, digest ${
          digest?.digest.length ?? 0
        } chars, sources ${digest?.sources.length ?? 0}, tokens in ${stats.usage?.input_tokens ?? 0} out ${
          stats.usage?.output_tokens ?? 0
        }, $${cost.toFixed(4)}`,
      );
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  console.info(
    `measure-search: p50 ${percentile(sorted, 50)} ms, p95 ${percentile(sorted, 95)} ms, min ${sorted[0]} ms, max ${
      sorted.at(-1) ?? 0
    } ms, cost $${dollars.toFixed(3)}`,
  );
}

await main();
