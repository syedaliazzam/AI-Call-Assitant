/**
 * File: apps/web/scripts/lib/spend.ts
 * Purpose: Adds up what an evaluation really spent, from the token counts Claude reports, and keeps
 *          a running total in a git-ignored file, so a paid run can be checked against its budget.
 * Used by: scripts/eval-answers.ts, scripts/eval-notes.ts, scripts/measure-first-word.ts
 * Depends on: @kite/shared (AnswerUsage)
 * Architecture: docs/testing/answer-eval.md; CLAUDE.md "Claude key and spend"
 *
 * The prices are the list prices per million tokens when this was written; the Console's numbers
 * are the real bill. It holds token counts and dollars only, never prompt or answer text.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { AnswerUsage } from '@kite/shared';
import { EVAL_RESULTS_DIR } from './eval-results';

/** Dollars per million tokens: input, output. Cache writes cost 1.25 × input, reads 0.1 × input. */
const PRICES: readonly { match: RegExp; input: number; output: number }[] = [
  { match: /haiku/i, input: 0.1, output: 0.5 },
  { match: /sonnet/i, input: 2, output: 10 },
  // ADR-0099: Google's paid-tier list price on 17 Nov 2026. Cache reads are priced at 0.1 × input, as for
  // Claude, which matches its published cached rate.
  { match: /flash-lite/i, input: 0.3, output: 2.5 },
  // 16 Dec 2026 (ADR-0194's GPT runs): not list prices, which the repo does not hold. ADR-0191 measured $0.0002
  // per answer for GPT-6 Luna (none) against Claude Haiku's $0.0003, so Haiku's prices never read low; and $0.0071
  // for GPT-5.6 Sol (none) against Sonnet's $0.0069, so Sonnet's prices plus 10%. The Console and OpenAI's
  // dashboard hold the real bills.
  { match: /gpt-6-luna/i, input: 0.1, output: 0.5 },
  { match: /gpt-5\.6-sol/i, input: 2.2, output: 11 },
];

/** The running total's file, inside the git-ignored results folder. */
const LEDGER_FILE = 'spend.jsonl';

/**
 * What one request cost.
 *
 * @param model The model's name.
 * @param usage The request's token counts.
 * @returns Dollars. An unknown model is priced as Sonnet, the dearer one, so totals never read low.
 * Called from: createSpendMeter(); tests
 */
export function requestCost(model: string, usage: AnswerUsage): number {
  const price = PRICES.find((entry) => entry.match.test(model)) ?? PRICES[1]!;
  const dollars =
    usage.input_tokens * price.input +
    usage.output_tokens * price.output +
    usage.cache_creation_input_tokens * price.input * 1.25 +
    usage.cache_read_input_tokens * price.input * 0.1;
  return dollars / 1_000_000;
}

/** Adds up one run's spend. */
export interface SpendMeter {
  /**
   * Counts one request.
   *
   * @param model The model's name.
   * @param usage Its token counts.
   * @param batch True for a request sent in a Message Batch (half price, 30 Nov 2026).
   */
  add(model: string, usage: AnswerUsage, batch?: boolean): void;
  /**
   * The dollars counted so far in this run (for --max-dollars).
   *
   * @returns Dollars.
   */
  spent(): number;
  /**
   * Writes the run to the running total.
   *
   * @param label What ran, for example 'answers --only=adaptive'.
   * @returns The line to print: the run's dollars and requests, and the total so far.
   */
  finish(label: string): string;
}

/**
 * Starts a meter for one run.
 *
 * @param root The folder holding the results folder (apps/web, the scripts' working directory).
 * @returns The meter.
 * Called from: main() of the evaluation scripts; tests
 */
export function createSpendMeter(root: string = process.cwd()): SpendMeter {
  let dollars = 0;
  let requests = 0;
  return {
    add(model, usage, batch = false) {
      // Message Batches cost half the list price on every token kind.
      dollars += requestCost(model, usage) * (batch ? 0.5 : 1);
      requests += 1;
    },
    spent: () => dollars,
    finish(label) {
      mkdirSync(path.join(root, EVAL_RESULTS_DIR), { recursive: true });
      const file = path.join(root, EVAL_RESULTS_DIR, LEDGER_FILE);
      const earlier = existsSync(file)
        ? readFileSync(file, 'utf8')
            .split('\n')
            .filter((line) => line.trim() !== '')
            .reduce((sum, line) => sum + (JSON.parse(line) as { dollars: number }).dollars, 0)
        : 0;
      const at = new Date().toISOString();
      appendFileSync(file, `${JSON.stringify({ at, label, dollars, requests })}\n`);
      return `Spend: $${dollars.toFixed(4)} for ${requests} requests; ledger total $${(earlier + dollars).toFixed(4)}`;
    },
  };
}
