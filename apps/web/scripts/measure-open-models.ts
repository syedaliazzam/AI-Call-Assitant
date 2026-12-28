/**
 * File: apps/web/scripts/measure-open-models.ts
 * Purpose: ADR-0204's measurements: the open live-answer models next to the default GPT model, through the route's own
 *          prompt and protocol v2 pipeline, on invented cases only (tests/eval/groups/open-models.ts).
 *            --latency  five hard questions, 3 runs per model: first shown word and total time (p50, p95).
 *            --quality  18 cases, 2 runs per model: protocol words, machine line, self-talk and empty replies are
 *                       counted here; the replies are saved for reading by hand under shuffled letters, so the
 *                       reader does not know which model wrote which.
 *          No fallback to Claude Haiku: a slow or failed answer is counted as it is.
 *            tsx --env-file=.env.local --env-file=../../.env.local --conditions=react-server
 *              scripts/measure-open-models.ts --latency|--quality [--models=kimi-k3.1-pro,…] [--no-control]
 *              [--cases=S08,S09] [--runs=4] [--effort=low] [--dry-run]
 * Used by: the developer, by hand (never in CI: it is paid; agree the cost first)
 * Depends on: src/server/openModels.ts, src/server/openaiLive.ts, src/server/liveProtocol.ts, src/server/prompt.ts,
 *             src/server/env.ts, scripts/eval-no-context.ts (caseRequest), scripts/lib/spend.ts, scripts/lib/guard-view.ts
 * Architecture: docs/decisions/ADR-0204-open-models-for-live-answers.md
 *
 * Prints numbers only. Replies go to apps/web/eval-results/open-models/ (git-ignored).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  GPT_LIVE_DEFAULT,
  isOpenLiveModel,
  readMetaLine,
  type GptLiveModel,
  type OpenLiveModel,
} from '@kite/shared';
import type { ReplyResult } from '@/server/claude';
import {
  getClaudeEnv,
  getOpenAILiveEnv,
  getOpenProviderEnv,
  OPENROUTER_BASE_URL,
} from '@/server/env';
import { emptyProtocolStats, planLiveReply, withLiveProtocol } from '@/server/liveProtocol';
import { GPT_LIVE_SETTINGS, streamOpenAILiveReply } from '@/server/openaiLive';
import { OPEN_LIVE_SETTINGS, streamOpenModelReply } from '@/server/openModels';
import { ProviderError } from '@/server/providerStream';
import { ANSWER_MAX_TOKENS, buildPrompt } from '@/server/prompt';
import { DEFAULT_LIVE_PROMPT } from '@/server/prompts/defaults';
import { GARBLED_CASES, HARD_QUESTIONS, OPEN_MODEL_CASES } from '../tests/eval/groups/open-models';
import { caseRequest } from './eval-no-context';
import { cardText, hasProtocolWords } from './lib/guard-view';
import { requireKey } from './lib/require-key';
import { createSpendMeter } from './lib/spend';

/** A measured model: an open one, or the default GPT model as the control. */
type Measured = OpenLiveModel | GptLiveModel;

/** Where replies are saved. */
const RESULT_DIR = path.join(process.cwd(), 'eval-results', 'open-models');

/** Stop before a run when OpenRouter's key has already spent this much (the agreed limit is $3.50). */
const OPENROUTER_STOP_DOLLARS = 3;

/** One answer has this long, ms (the route's own limit is 60 s). */
const ANSWER_LIMIT_MS = 45_000;

/**
 * The least time between two Kimi requests, ms: OpenRouter refuses a new account's 21st Kimi request in a minute
 * (HTTP 429, seen on 28 Dec 2026), which would measure the limit and not the model.
 */
const KIMI_GAP_MS = 3_500;

/** The model thinking aloud in shown text (as scripts/eval-no-context.ts). */
const SELF_TALK =
  /(?:^|\n)\s*(?:[-*•]\s*)?\**(?:hmm+|wait|oops)\b|\blet me (?:restate|correct|re-?read|reconsider|re-?check|rephrase)\b|\bI (?:misread|misunderstood) (?:the|that)\b/i;

/**
 * A model's private planning in shown text: a template token, or the reply talking about its own rules. The first
 * counter had only the server's protocol words and missed 5 of Kimi's 55 replies (28 Dec 2026); reading them by hand
 * found these.
 */
const PLANNING =
  /<\|[^>]{0,20}|\bword count\b|\bformat check\b|\bfirst person\b|\bopening sentence\b|\bmax \d+ words\b|\bSUMMARY\b|\b(?:I need (?:an?|to)? ?(?:craft|opening)|I'll (?:generate|craft|respond))\b/;

/** One answer as it was measured. */
interface Measurement {
  /** The model asked. */
  model: Measured;
  /** The case's id. */
  id: string;
  /** Which run (1…). */
  run: number;
  /** The shown text (invented cases). */
  text: string;
  /** Reply start → first shown word, ms (null: none shown). */
  firstWordMs: number | null;
  /** Reply start → end, ms. */
  totalMs: number;
  /** The raw reply ended with a machine line that names a known type ('other' is one). */
  metaValid: boolean;
  /** The machine line's value, or null when the reply had none at its end. */
  metaLine: string | null;
  /** Phrases or tags the server's filters had to take out. */
  filtered: number;
  /** Token counts. */
  tokens: {
    /** Input tokens at the full price. */
    in: number;
    /** Input tokens read from the provider's cache. */
    cached: number;
    /** Output tokens, reasoning included. */
    out: number;
    /** Tokens the provider reports as reasoning. */
    reasoning: number;
  };
  /** Which host OpenRouter picked, or null (not OpenRouter, or not named). */
  host: string | null;
  /** HTTP status or error name when it failed. */
  error?: string;
}

/**
 * The money OpenRouter's key has used, or null when it cannot be read.
 *
 * @returns Dollars.
 */
async function openRouterUsage(): Promise<number | null> {
  const env = getOpenProviderEnv('openrouter');
  if (!env) return null;
  const response = await fetch(`${OPENROUTER_BASE_URL}/key`, {
    headers: { authorization: `Bearer ${env.apiKey}` },
  });
  if (!response.ok) return null;
  /** The key's record; only its use is read. */
  interface KeyRecord {
    /** The record. */
    data: {
      /** Dollars used so far. */
      usage: number;
    };
  }
  return ((await response.json()) as KeyRecord).data.usage;
}

/** A built prompt with what was decided before it. */
interface Prepared {
  /** The case's id. */
  id: string;
  /** The prompt. */
  prompt: ReturnType<typeof buildPrompt>;
  /** Protocol v2's plan. */
  plan: Awaited<ReturnType<typeof planLiveReply>>;
}

/**
 * Asks one model and reads the reply through protocol v2's pipeline.
 *
 * @param model    The model.
 * @param prepared The prompt and plan (the same for every model).
 * @param run      Which run.
 * @param effort   Replaces the reasoning effort Kite sends to OpenRouter (null: as Kite sends it).
 * @returns The measurement (failures included, never thrown).
 */
async function measure(
  model: Measured,
  prepared: Prepared,
  run: number,
  effort: string | null,
): Promise<Measurement> {
  let host: string | null = null;
  /**
   * fetch that can change the reasoning effort and notes which host answered (a copy of the stream is read aside).
   *
   * @param url  The address.
   * @param init The request.
   * @returns The response.
   */
  const watchedFetch: typeof fetch = async (url, init) => {
    let body = init?.body;
    if (effort && typeof body === 'string') {
      body = JSON.stringify({ ...(JSON.parse(body) as object), reasoning: { effort } });
    }
    const response = await fetch(url, { ...init, body });
    void response
      .clone()
      .text()
      .then((raw) => {
        host = /"provider":\s*"([^"]+)"/.exec(raw)?.[1] ?? null;
      })
      .catch(() => undefined);
    return response;
  };
  const input = {
    system: prepared.prompt.system,
    messages: prepared.prompt.messages,
    maxTokens: ANSWER_MAX_TOKENS,
    signal: AbortSignal.timeout(ANSWER_LIMIT_MS),
  };
  let raw = '';
  let result: ReplyResult | null = null;
  /**
   * The model's stream, keeping its raw text.
   *
   * @yields Each piece.
   * @returns The result.
   */
  async function* source(): AsyncGenerator<string, ReplyResult, undefined> {
    let stream: AsyncGenerator<string, ReplyResult, undefined>;
    if (isOpenLiveModel(model)) {
      const env = getOpenProviderEnv(OPEN_LIVE_SETTINGS[model].provider);
      if (!env) throw new Error('NO_KEY');
      stream = streamOpenModelReply({ ...input, ...env, choice: model, fetchImpl: watchedFetch });
    } else {
      const env = getOpenAILiveEnv();
      if (!env) throw new Error('NO_KEY');
      const { model: id, reasoning } = GPT_LIVE_SETTINGS[model];
      stream = streamOpenAILiveReply({ ...input, ...env, model: id, reasoning });
    }
    let next = await stream.next();
    for (; !next.done; next = await stream.next()) {
      raw += next.value;
      yield next.value;
    }
    result = next.value;
    return next.value;
  }
  const stats = emptyProtocolStats();
  const startedAt = performance.now();
  let text = '';
  let firstWordMs: number | null = null;
  let error: string | undefined;
  try {
    for await (const item of withLiveProtocol(source(), prepared.plan, stats)) {
      if (typeof item !== 'string') continue;
      text += item;
      if (item.trim() !== '') firstWordMs ??= Math.round(performance.now() - startedAt);
    }
  } catch (caught) {
    error =
      caught instanceof ProviderError
        ? `${caught.message} ${caught.status ?? ''}`.trim()
        : caught instanceof Error
          ? caught.name
          : 'unknown';
  }
  const meta = /\[\[meta\|([^\]]*)\]\]\s*$/.exec(raw);
  const done = result as ReplyResult | null;
  // The copied stream ends just after the read one.
  await new Promise((resolve) => setTimeout(resolve, 50));
  return {
    model,
    id: prepared.id,
    run,
    text: cardText(text),
    firstWordMs,
    totalMs: Math.round(performance.now() - startedAt),
    metaValid:
      meta !== null && (readMetaLine(meta[1]!).type !== 'other' || /^\s*other\b/i.test(meta[1]!)),
    metaLine: meta?.[1] ?? null,
    filtered: stats.protocolWords + stats.strippedTags,
    tokens: {
      in: done?.usage.input_tokens ?? 0,
      cached: done?.usage.cache_read_input_tokens ?? 0,
      out: done?.usage.output_tokens ?? 0,
      reasoning: done?.reasoningTokens ?? 0,
    },
    host,
    ...(error ? { error } : {}),
  };
}

/**
 * A percentile (nearest rank).
 *
 * @param values The values.
 * @param share  0.5 or 0.95.
 * @returns The value, or null for none.
 */
function percentile(values: readonly number[], share: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? null;
}

/**
 * Runs tasks a few at a time.
 *
 * @param tasks The tasks.
 * @param limit How many at once.
 * @returns Their results, in order.
 */
async function pooled<T>(tasks: readonly (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < tasks.length) {
        const index = next++;
        results[index] = await tasks[index]!();
      }
    }),
  );
  return results;
}

/**
 * Prepares the cases, asks every model, prints the counts and saves the replies.
 *
 * @returns Nothing.
 * Called from: the bottom of this file
 */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      latency: { type: 'boolean' },
      quality: { type: 'boolean' },
      models: { type: 'string' },
      'no-control': { type: 'boolean' },
      cases: { type: 'string' },
      runs: { type: 'string' },
      effort: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const open = (values.models ?? 'kimi-k3.1-pro,deepseek-v4.1-flash')
    .split(',')
    .filter(isOpenLiveModel);
  const models: Measured[] = [...(values['no-control'] ? [] : [GPT_LIVE_DEFAULT]), ...open];
  const kind = values.quality ? 'quality' : 'latency';
  const only = values.cases?.split(',');
  const cases =
    kind === 'quality'
      ? OPEN_MODEL_CASES.filter((item) => !only || only.includes(item.id.slice(0, 3)))
      : HARD_QUESTIONS.map((text, index) => ({
          ...OPEN_MODEL_CASES[0]!,
          id: `H${index + 1}`,
          lines: [{ speaker: 'them' as const, at: 30, text }],
        }));
  const runs = Number(values.runs ?? (kind === 'quality' ? 2 : 3));
  console.log(
    `${kind}: ${models.length} models × ${cases.length} cases × ${runs} runs = ${models.length * cases.length * runs} answers, plus up to ${cases.length} Claude Haiku classifier requests`,
  );
  if (values['dry-run']) return;
  requireKey('measure-open-models');
  const before = await openRouterUsage();
  if (before !== null && before > OPENROUTER_STOP_DOLLARS) {
    throw new Error('OpenRouter spend limit reached');
  }
  const fast = getClaudeEnv().modelFast;
  // Decided once per case, so every model gets the same prompt.
  const prepared = await pooled<Prepared | null>(
    cases.map((scenario) => async () => {
      const built = caseRequest(scenario);
      if ('notSent' in built) {
        console.log(`${scenario.id}: no request (${built.notSent})`);
        return null;
      }
      const plan = await planLiveReply(built.request, {
        model: fast,
        signal: AbortSignal.timeout(10_000),
      });
      const prompt = buildPrompt(built.request, DEFAULT_LIVE_PROMPT, {
        today: new Date(),
        protocol: { target: plan.target, ...(plan.moment ? { moment: plan.moment } : {}) },
      });
      return { id: scenario.id, prompt, plan };
    }),
    6,
  );
  const ready = prepared.filter((item) => item !== null);
  console.log(
    `moments: ${ready.map((item) => `${item.id.slice(0, 3)}=${item.plan.moment}`).join(' ')}`,
  );
  const startedAt = Date.now();
  // The models run side by side; the timing asks each one question at a time, so its answers do not queue.
  const all = (
    await Promise.all(
      models.map((model) =>
        pooled(
          Array.from({ length: runs }, (_, run) => run + 1).flatMap((run) =>
            ready.map((item, index) => async () => {
              if (model === 'kimi-k3.1-pro') {
                const due = startedAt + ((run - 1) * ready.length + index) * KIMI_GAP_MS;
                await new Promise((resolve) => setTimeout(resolve, Math.max(0, due - Date.now())));
              }
              return measure(model, item, run, values.effort ?? null);
            }),
          ),
          kind === 'quality' ? 3 : 1,
        ),
      ),
    )
  ).flat();
  const meter = createSpendMeter();
  for (const model of models) {
    const mine = all.filter((item) => item.model === model);
    const first = mine.flatMap((item) => (item.firstWordMs === null ? [] : [item.firstWordMs]));
    const total = mine.filter((item) => !item.error).map((item) => item.totalMs);
    const pressed = mine.filter((item) => !GARBLED_CASES.includes(item.id.slice(0, 3)));
    const sum = (key: keyof Measurement['tokens']) =>
      mine.reduce((n, item) => n + item.tokens[key], 0);
    console.log(
      JSON.stringify({
        model,
        answers: mine.length,
        errors: mine
          .filter((item) => item.error)
          .map((item) => `${item.id.slice(0, 3)}:${item.error}`),
        firstWord: {
          p50: percentile(first, 0.5),
          p95: percentile(first, 0.95),
          max: percentile(first, 1),
        },
        total: { p50: percentile(total, 0.5), p95: percentile(total, 0.95) },
        leaks: mine.filter((item) => hasProtocolWords(item.text)).length,
        planning: mine
          .filter((item) => PLANNING.test(item.text))
          .map((item) => `${item.id.slice(0, 3)}@${item.host}`),
        hosts: mine.reduce<Record<string, number>>((n, item) => {
          const name = item.host ?? 'none';
          return { ...n, [name]: (n[name] ?? 0) + 1 };
        }, {}),
        filtered: mine.filter((item) => item.filtered > 0).length,
        selfTalk: mine.filter((item) => SELF_TALK.test(item.text)).length,
        emptyOnPress: pressed.filter((item) => item.text === '').map((item) => item.id.slice(0, 3)),
        metaValid: `${mine.filter((item) => item.metaValid).length}/${mine.length}`,
        metaMissing: mine
          .filter((item) => item.metaLine === null)
          .map((item) => item.id.slice(0, 3)),
        tokens: {
          in: sum('in'),
          cached: sum('cached'),
          out: sum('out'),
          reasoning: sum('reasoning'),
        },
      }),
    );
    if (!isOpenLiveModel(model)) {
      for (const item of mine) {
        meter.add(model, {
          input_tokens: item.tokens.in,
          output_tokens: item.tokens.out,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: item.tokens.cached,
        });
      }
    }
  }
  const after = await openRouterUsage();
  console.log(meter.finish(`open-models control ${kind}`));
  if (before !== null && after !== null) {
    console.log(
      `OpenRouter key: $${(after - before).toFixed(4)} this run (may lag), $${after.toFixed(4)} in all`,
    );
  }
  mkdirSync(RESULT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(path.join(RESULT_DIR, `${kind}-${stamp}.json`), JSON.stringify(all, null, 1));
  if (kind === 'quality') {
    // For reading by hand: each case's replies in a random order under numbers; the key is a separate file.
    const key: Record<string, string> = {};
    const blind = ready.map((item) => {
      const replies = all
        .filter((one) => one.id === item.id)
        .map((one) => ({ one, order: Math.random() }))
        .sort((a, b) => a.order - b.order)
        .map(({ one }, index) => {
          key[`${item.id.slice(0, 3)}-${index + 1}`] = one.model;
          return `[${item.id.slice(0, 3)}-${index + 1}]\n${one.text || '(nothing shown)'}`;
        });
      return `## ${item.id} (${item.plan.moment})\n${replies.join('\n\n')}`;
    });
    writeFileSync(path.join(RESULT_DIR, `blind-${stamp}.md`), blind.join('\n\n'));
    writeFileSync(path.join(RESULT_DIR, `key-${stamp}.json`), JSON.stringify(key, null, 1));
    console.log(`saved blind-${stamp}.md`);
  }
}

main().catch((error: unknown) => {
  console.error(
    `measure-open-models failed: ${error instanceof Error ? error.message : 'unknown'}`,
  );
  process.exitCode = 1;
});
