/**
 * File: apps/web/src/server/claude.ts
 * Purpose: The ONLY place Kite talks to the Claude API. Holds one SDK client; streamReply(),
 *          which streams a reply as text pieces and finishes with the token usage; and
 *          warmCache(), which writes the prompt cache for a session without answering (Day 3);
 *          and jsonReply(), a non-streaming reply in a fixed JSON shape (structured outputs),
 *          used by the call notes (Day 5) and the evaluations' graders; textReply(), a non-streaming
 *          plain-text reply that survives being cut off, used by the documents summary (ADR-0067,
 *          plain text since ADR-0116); and countInputTokens(), the free token count a measurement
 *          uses (ADR-0067); jsonBatch(), many JSON requests as one Message Batch at half price (the
 *          evaluations' graders only, 30 Nov 2026); searchDigest(), ADR-0188's web search step for a
 *          time-sensitive live question (Anthropic's web search tool, the question sentence alone; a trusted or
 *          an open site filter, ADR-0190). ADR-0196: streamReply() also streams Compass's side-chat replies, with
 *          their own thinking and effort settings.
 * Used by: app/api/answer/route.ts, src/server/prompt.ts (cachedBlock); app/api/notes/route.ts;
 *          src/server/compass/claudeChat.ts (ADR-0196)
 *          (Day 5); scripts/verify-warm.ts, scripts/verify-answer-cache.ts,
 *          scripts/eval-answers.ts (developer-only)
 * Depends on: @anthropic-ai/sdk, src/server/env.ts (ANTHROPIC_API_KEY), src/server/searchDomains.ts (ADR-0190)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §6.3 (prompt caching), §7.2 (server rules)
 *
 * Prompt caching, in short:
 * - The system block is marked `cache_control: { type: 'ephemeral' }`. Claude stores everything
 *   up to that marker, and a later request whose prefix is byte-for-byte IDENTICAL reads it from
 *   the cache instead (cheaper, and faster to the first word).
 * - Any change in the prefix (one character, a timestamp, a different model) is a cache miss.
 * - A cache entry lives 5 minutes, renewed each time it is read.
 * - Prefixes shorter than the model's minimum are silently not cached (512 tokens on
 *   claude-haiku-5-5); the usage then shows cache_creation_input_tokens = 0.
 */
import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import {
  CLAUDE_UNAVAILABLE_MESSAGES,
  type AnswerErrorCode,
  type AnswerUsage,
  type ModelTier,
} from '@kite/shared';
import { getClaudeEnv } from './env';
import { readJsonPrefix } from './jsonPrefix';
import {
  isAllowedSite,
  isBlockedSite,
  SEARCH_ALLOWED_DOMAINS,
  SEARCH_BLOCKED_DOMAINS,
} from './searchDomains';

/** Server time limit for one Claude reply (architecture §7.2: "Set a 60 s timeout"). */
export const CLAUDE_TIMEOUT_MS = 60_000;

/** The shared SDK client, created on first use (so routes that never call Claude need no key). */
let client: Anthropic | undefined;

/**
 * Returns the one Anthropic SDK client for this server process.
 * maxRetries is 1: the SDK only retries before any reply text has arrived (connection errors,
 * 429, 5xx), never mid-stream, and one retry keeps the worst case close to the time limit.
 *
 * @returns The SDK client.
 * @throws Error naming ANTHROPIC_API_KEY (or the model variables) when they are missing.
 * Called from: streamReply()
 */
export function getClaude(): Anthropic {
  client ??= new Anthropic({
    apiKey: getClaudeEnv().apiKey,
    timeout: CLAUDE_TIMEOUT_MS,
    maxRetries: 1,
  });
  return client;
}

/**
 * The thinking setting for each model tier. Thinking is off: live answers need the first word
 * fast, and a short answer gains little from it. The two models turn it off differently:
 * claude-haiku-5-5 accepts `{ type: 'disabled' }`; claude-sonnet-5-5 rejects that with a 400 and
 * uses `{ type: 'between_tools' }` instead (thinking only between tool calls, and Kite uses no
 * tools). The warm-up must send the same setting as the answers, because it is part of the
 * cached prompt: a different setting would write a cache entry the answers never read.
 *
 * @param tier The model tier the request uses.
 * @returns The `thinking` request parameter.
 * Called from: streamReply(), warmCache()
 */
export function thinkingFor(tier: ModelTier): Anthropic.ThinkingConfigParam {
  return tier === 'smart' ? { type: 'between_tools' } : { type: 'disabled' };
}

/**
 * Wraps a system prompt as one text block with a cache breakpoint.
 *
 * @param text The block's text. Keep it byte-for-byte identical between requests.
 * @returns The block, marked `cache_control: { type: 'ephemeral' }` (5-minute cache).
 * Called from: streamReply() (a plain-string system prompt); server/prompt.ts (buildPrompt)
 */
export function cachedBlock(text: string): Anthropic.TextBlockParam {
  return { type: 'text', text, cache_control: { type: 'ephemeral' } };
}

/** Input for streamReply(). */
export interface StreamReplyInput {
  /** Full model name, for example 'claude-haiku-5-5' (from KITE_MODEL_FAST / KITE_MODEL_SMART). */
  model: string;
  /** Which tier that model is; picks the thinking setting (default 'fast'). */
  tier?: ModelTier;
  /**
   * ADR-0196: a thinking setting of its own, in place of the tier's (Compass's side chat: each Claude model's lowest;
   * Opus 5.5 cannot turn thinking off). Absent for every answer, so their requests are unchanged.
   */
  thinking?: Anthropic.ThinkingConfigParam;
  /**
   * ADR-0196: output_config.effort (Compass's side chat on Opus 5.5, and ADR-0200 on Opus 5.6 and Sonnet 5.6: 'low').
   * Absent: not sent.
   */
  effort?: NonNullable<Anthropic.OutputConfig['effort']>;
  /**
   * System prompt: a string (sent as one cached block) or ready-made blocks from buildPrompt()
   * (each carrying its own cache breakpoint). Keep it identical between requests.
   */
  system: string | Anthropic.TextBlockParam[];
  /**
   * The user turn after the system prompt. Its blocks may carry their own cache breakpoint (the
   * last conversation chunk, from buildPrompt()); the rest is not cached.
   */
  messages: Anthropic.MessageParam[];
  /** Most tokens Claude may write. */
  maxTokens: number;
  /** Aborts the request (client disconnected, or the server time limit passed). */
  signal?: AbortSignal;
  /**
   * Called once when Claude's streaming response opens (HTTP response headers received),
   * before any text. Used to split server timings into "reaching Claude" and "Claude's
   * time to first token".
   */
  onStreamOpen?: () => void;
}

/** What streamReply() returns once the reply is complete. */
export interface ReplyResult {
  /** Token counts, with null cache counts turned into 0. */
  usage: AnswerUsage;
  /** Why Claude stopped, for example 'end_turn', 'max_tokens' or 'refusal'. */
  stopReason: Anthropic.StopReason | null;
  /**
   * ADR-0191: tokens an OpenAI model spent reasoning (already inside usage.output_tokens). Set by
   * server/openaiLive.ts only; logged as a count, never sent to the browser.
   */
  reasoningTokens?: number;
}

/**
 * Converts the SDK's usage object into Kite's AnswerUsage (cache counts may be null).
 *
 * @param usage Usage from the final message.
 * @returns Usage with every count as a number.
 * Called from: streamReply()
 */
function toAnswerUsage(usage: Anthropic.Usage): AnswerUsage {
  return {
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
    cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
  };
}

/**
 * Streams a Claude reply. Yields each piece of answer text as it arrives; when the reply is
 * complete, returns the token usage and stop reason (the generator's return value).
 * If the caller stops reading early (for example the browser disconnected), the request to
 * Claude is aborted so no more tokens are generated or billed.
 *
 * Thinking is turned off for the tier (see thinkingFor()).
 *
 * @param input See StreamReplyInput.
 * @returns An async generator of text pieces that finishes with a ReplyResult.
 * @throws Anthropic.APIError (and subclasses) for API failures; APIUserAbortError on abort.
 * Called from: POST handler in app/api/answer/route.ts
 */
export async function* streamReply(
  input: StreamReplyInput,
): AsyncGenerator<string, ReplyResult, undefined> {
  const stream = getClaude().messages.stream(
    {
      model: input.model,
      max_tokens: input.maxTokens,
      system: typeof input.system === 'string' ? [cachedBlock(input.system)] : input.system,
      messages: input.messages,
      thinking: input.thinking ?? thinkingFor(input.tier ?? 'fast'),
      // ADR-0196: only when asked for, so the answers' requests keep their exact bytes.
      ...(input.effort ? { output_config: { effort: input.effort } } : {}),
    },
    { signal: input.signal },
  );
  // The SDK emits 'connect' when the HTTP response from Claude arrives (headers received).
  if (input.onStreamOpen) stream.on('connect', input.onStreamOpen);

  let finished = false;
  try {
    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        yield event.delta.text;
      }
    }
    const final = await stream.finalMessage();
    finished = true;
    return { usage: toAnswerUsage(final.usage), stopReason: final.stop_reason };
  } finally {
    // Runs when the consumer stops early (generator.return()) or an error escapes.
    if (!finished) stream.abort();
  }
}

/** Input for warmCache(). */
export interface WarmCacheInput {
  /** Full model name; must be the model the answers will use (the cache is per model). */
  model: string;
  /** Which tier that model is; picks the same thinking setting the answers use. */
  tier: ModelTier;
  /** The cached system blocks from buildPrompt(), exactly as the answers will send them. */
  system: Anthropic.TextBlockParam[];
  /** A placeholder user turn (read while the cache is written, never answered). */
  messages: Anthropic.MessageParam[];
  /** Aborts the request (client disconnected, or the server time limit passed). */
  signal?: AbortSignal;
}

/**
 * Writes the prompt cache for a session without generating an answer (architecture §6.3,
 * "Pre-warm"). Uses `max_tokens: 0`, which the official prompt-caching docs allow for exactly
 * this: Claude reads the prompt, writes the cache at each `cache_control` breakpoint and
 * returns at once with no content, stop reason 'max_tokens' and full usage. No output tokens
 * are billed, only the normal cache write (or a cheap cache read when it is already warm).
 *
 * The docs reject `max_tokens: 0` together with `stream: true`, so this is a plain
 * (non-streaming) request; streaming is a transport option and not part of the cached prompt,
 * so the answers' streamed requests still read this cache entry. The `thinking` setting is part
 * of the cached prompt, so it is the same as the answers' (thinkingFor()).
 *
 * @param input See WarmCacheInput.
 * @returns Token usage (cache write or read counts) and the stop reason ('max_tokens').
 * @throws Anthropic.APIError (and subclasses) for API failures; APIUserAbortError on abort.
 * Called from: POST handler in app/api/answer/route.ts (mode 'warm')
 */
export async function warmCache(input: WarmCacheInput): Promise<ReplyResult> {
  const message = await getClaude().messages.create(
    {
      model: input.model,
      max_tokens: 0,
      system: input.system,
      messages: input.messages,
      thinking: thinkingFor(input.tier),
    },
    { signal: input.signal },
  );
  return { usage: toAnswerUsage(message.usage), stopReason: message.stop_reason };
}

/** Input for jsonReply(). */
export interface JsonReplyInput {
  /** Full model name. */
  model: string;
  /** Which tier that model is (thinking setting). */
  tier: ModelTier;
  /**
   * System prompt: a string (sent as one cached block) or ready-made blocks, each with its own
   * cache breakpoint (the notes: rules, then the session block).
   */
  system: string | Anthropic.TextBlockParam[];
  /** The user turn. */
  prompt: string;
  /**
   * Time limit for this request, in ms (default CLAUDE_TIMEOUT_MS). The notes of a long call
   * can take longer than an answer.
   */
  timeoutMs?: number;
  /** JSON schema the reply must follow (structured outputs). */
  schema: Record<string, unknown>;
  /** Most tokens Claude may write. */
  maxTokens: number;
  /**
   * ADR-0121: true to keep the complete part of a reply cut off at maxTokens (readJsonPrefix()) instead
   * of throwing ReplyCutOffError. The call notes set it; the graders do not (half a grade is no grade).
   */
  keepCutOff?: boolean;
}

/** What jsonReply() returns. */
export interface JsonReplyResult {
  /**
   * The parsed JSON value. When `cutOff` is true it holds only the values completed before the cut
   * (readJsonPrefix()), so required fields may be missing: the caller checks its shape. Never logged.
   */
  value: unknown;
  /** Token counts. */
  usage: AnswerUsage;
  /** Why Claude stopped ('end_turn' normally; 'max_tokens' when cut off). */
  stopReason: Anthropic.StopReason | null;
  /** ADR-0121: true when the reply reached maxTokens and `value` is its complete part only. */
  cutOff: boolean;
}

/**
 * ADR-0121: a reply reached its output-token limit and nothing usable came before the cut (or the caller
 * did not ask to keep a cut-off reply). Sending the same request again would be cut off the same way, so
 * callers must not retry it. Carries counts only, never text.
 */
export class ReplyCutOffError extends Error {
  /**
   * @param outputTokens How many tokens the reply used (its limit), for the log.
   */
  constructor(readonly outputTokens: number) {
    super('REPLY_CUT_OFF');
    this.name = 'ReplyCutOffError';
  }
}

/**
 * ADR-0121: Claude declined to write the reply (stop reason 'refusal'). The same request would be declined
 * again, so callers must not retry it.
 */
export class ReplyRefusedError extends Error {
  /** Creates the error (no details: a refusal carries nothing worth logging). */
  constructor() {
    super('REPLY_REFUSED');
    this.name = 'ReplyRefusedError';
  }
}

/**
 * Asks Claude for a reply in a fixed JSON shape, using structured outputs
 * (`output_config.format` with a JSON schema), not streamed.
 *
 * ADR-0121: the stop reason is checked before the text is parsed. A reply cut off at maxTokens is not
 * whole JSON: with `keepCutOff` its complete part is returned (`cutOff: true`); otherwise, or when nothing
 * complete came before the cut, ReplyCutOffError is thrown. A refusal throws ReplyRefusedError. Before,
 * a cut-off reply threw a SyntaxError that became a generic 'internal' failure, and the after-call runner
 * paid for the same request three times.
 *
 * @param input See JsonReplyInput.
 * @returns The parsed JSON value, the token usage, the stop reason and whether it was cut off.
 * @throws Anthropic.APIError for API failures; ReplyCutOffError (see above); ReplyRefusedError;
 *         Error('NO_JSON') when a finished reply has no text.
 * Called from: scripts/eval-answers.ts and scripts/eval-notes.ts (the graders);
 *              src/server/notes.ts (the call notes, Day 5; keepCutOff since ADR-0121). Not the documents
 *              summary, which is plain text (textReply(), ADR-0116).
 */
export async function jsonReply(input: JsonReplyInput): Promise<JsonReplyResult> {
  const message = await getClaude().messages.create(jsonParams(input), {
    timeout: input.timeoutMs ?? CLAUDE_TIMEOUT_MS,
  });
  return readJsonMessage(message, input);
}

/**
 * The request body of a JSON reply: the same for jsonReply() and for each request of jsonBatch().
 *
 * @param input See JsonReplyInput.
 * @returns The Messages API parameters (not streamed).
 * Called from: jsonReply(), jsonBatch()
 */
function jsonParams(input: JsonReplyInput): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: input.model,
    max_tokens: input.maxTokens,
    system: typeof input.system === 'string' ? [cachedBlock(input.system)] : input.system,
    messages: [{ role: 'user', content: input.prompt }],
    thinking: thinkingFor(input.tier),
    output_config: { format: { type: 'json_schema', schema: input.schema } },
  };
}

/**
 * Reads a finished JSON reply: the stop reason first (ADR-0121), then the text.
 *
 * @param message The finished message.
 * @param input   The request's input (keepCutOff).
 * @returns The parsed value, usage, stop reason and whether it was cut off.
 * @throws ReplyRefusedError, ReplyCutOffError, Error('NO_JSON'), or a SyntaxError for text that is not JSON.
 * Called from: jsonReply(), jsonBatch()
 */
function readJsonMessage(message: Anthropic.Message, input: JsonReplyInput): JsonReplyResult {
  const usage = toAnswerUsage(message.usage);
  const stopReason = message.stop_reason;
  if (stopReason === 'refusal') throw new ReplyRefusedError();
  const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  if (stopReason === 'max_tokens') {
    const value = input.keepCutOff ? readJsonPrefix(text) : undefined;
    if (value === undefined || value === null) throw new ReplyCutOffError(usage.output_tokens);
    return { value, usage, stopReason, cutOff: true };
  }
  if (!text) throw new Error('NO_JSON');
  return { value: JSON.parse(text) as unknown, usage, stopReason, cutOff: false };
}

/** How often jsonBatch() asks whether its batch has finished, in ms. */
export const BATCH_POLL_MS = 15_000;

/**
 * 30 Nov 2026 (the cheap evaluation gate): sends many JSON requests as one Message Batch, at half the
 * price of separate requests, and waits for it to finish (usually minutes; at most 24 hours). For the
 * evaluations' graders only: nothing a user waits for goes through a batch.
 *
 * @param inputs The requests, each as jsonReply() would send it.
 * @param pollMs How often to check (default BATCH_POLL_MS; tests pass 0).
 * @returns One result per input, in the inputs' order: the parsed reply, or the Error it ended with
 *          (refused, cut off, no JSON, errored or expired in the batch).
 * @throws Anthropic.APIError when the batch cannot be created or read.
 * Called from: scripts/eval-calltypes.ts (--batch); tests
 */
export async function jsonBatch(
  inputs: readonly JsonReplyInput[],
  pollMs: number = BATCH_POLL_MS,
): Promise<(JsonReplyResult | Error)[]> {
  if (inputs.length === 0) return [];
  const claude = getClaude();
  const created = await claude.messages.batches.create({
    requests: inputs.map((input, index) => ({
      custom_id: `r${index}`,
      params: jsonParams(input),
    })),
  });
  let batch = created;
  while (batch.processing_status !== 'ended') {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    batch = await claude.messages.batches.retrieve(created.id);
  }
  const results: (JsonReplyResult | Error)[] = inputs.map(() => new Error('BATCH_MISSING'));
  // Results come in any order: matched by custom_id, never by position.
  for await (const entry of await claude.messages.batches.results(created.id)) {
    const index = Number(entry.custom_id.slice(1));
    const input = inputs[index];
    if (!input) continue;
    if (entry.result.type !== 'succeeded') {
      results[index] = new Error(`BATCH_${entry.result.type.toUpperCase()}`);
      continue;
    }
    try {
      results[index] = readJsonMessage(entry.result.message, input);
    } catch (error) {
      results[index] = error instanceof Error ? error : new Error(String(error));
    }
  }
  return results;
}

/** Input for textReply(). */
export interface TextReplyInput {
  /** Full model name. */
  model: string;
  /** Which tier that model is (thinking setting). */
  tier: ModelTier;
  /** System prompt: a string, sent as one cached block. */
  system: string;
  /** The user turn. */
  prompt: string;
  /** Time limit for this request, in ms (default CLAUDE_TIMEOUT_MS). */
  timeoutMs?: number;
  /** Most tokens Claude may write. */
  maxTokens: number;
  /** ADR-0194: aborts the request (the live answer's classifier: the request's signal and its deadline). */
  signal?: AbortSignal;
  /** ADR-0194: the SDK's retries for this request (default the client's 1; the classifier uses 0: it has a deadline). */
  maxRetries?: number;
}

/** What textReply() returns. */
export interface TextReplyResult {
  /** The reply's text blocks joined ('' when there are none, for example a refusal). Never logged. */
  text: string;
  /** Token counts. */
  usage: AnswerUsage;
  /**
   * Why Claude stopped. 'max_tokens' means the text was cut off at input.maxTokens; the caller
   * decides whether a cut-off reply is still usable.
   */
  stopReason: Anthropic.StopReason | null;
}

/**
 * Asks Claude for a plain-text reply, not streamed. Unlike jsonReply() nothing has to parse, so a
 * reply cut off at the token limit is still returned (with stopReason 'max_tokens') instead of
 * failing (ADR-0116).
 *
 * @param input See TextReplyInput.
 * @returns The reply text, the token usage and the stop reason. Never throws for a cut-off or empty
 *          reply.
 * @throws Anthropic.APIError for API failures.
 * Called from: src/server/summary.ts (the documents summary, ADR-0116); src/server/moment.ts (ADR-0194: the live
 *              answer's moment classifier)
 */
export async function textReply(input: TextReplyInput): Promise<TextReplyResult> {
  const message = await getClaude().messages.create(
    {
      model: input.model,
      max_tokens: input.maxTokens,
      system: [cachedBlock(input.system)],
      messages: [{ role: 'user', content: input.prompt }],
      thinking: thinkingFor(input.tier),
    },
    {
      timeout: input.timeoutMs ?? CLAUDE_TIMEOUT_MS,
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
    },
  );
  const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
  return { text, usage: toAnswerUsage(message.usage), stopReason: message.stop_reason };
}

/** ADR-0188: most tokens the web search step may write (at most 5 short bullets). */
export const SEARCH_DIGEST_MAX_TOKENS = 400;

/** ADR-0188: most characters of the search digest put into the answer's prompt. */
export const DIGEST_MAX_CHARS = 800;

/** ADR-0188: most source sites named in the answer's Note line. */
export const MAX_DIGEST_SOURCES = 3;

/** ADR-0188: most characters of a source's host name; a longer one is left out (it bounds the prompt's size). */
export const MAX_SITE_CHARS = 64;

/**
 * ADR-0190: which sites a search reads. 'trusted' (request A): only SEARCH_ALLOWED_DOMAINS, the companies' own sites,
 * major news outlets and Wikipedia. 'open' (request B, and every search before ADR-0190): the whole web but
 * SEARCH_BLOCKED_DOMAINS.
 */
export type SearchSources = 'trusted' | 'open';

/**
 * ADR-0190: the search tool's site filter for a search: the allow-list for 'trusted', the block-list for 'open' (the
 * API takes one or the other, never both).
 *
 * @param sources Which sites the search reads.
 * @returns The tool's domain field.
 * Called from: searchDigest()
 */
function siteFilter(
  sources: SearchSources,
): { allowed_domains: string[] } | { blocked_domains: string[] } {
  return sources === 'trusted'
    ? { allowed_domains: [...SEARCH_ALLOWED_DOMAINS] }
    : { blocked_domains: [...SEARCH_BLOCKED_DOMAINS] };
}

/** ADR-0188: what the search step replies when the results do not answer the question (no digest then). */
export const NO_RESULTS_REPLY = 'NO_RESULTS';

/** ADR-0188: input for searchDigest(). */
export interface SearchDigestInput {
  /** Full model name (KITE_MODEL_FAST). */
  model: string;
  /** The fixed system text (server/freshFacts.ts SEARCH_SYSTEM()); never anything from the session. */
  system: string;
  /** The one question sentence, and nothing else: no CV, documents, transcript, session or names. Never logged. */
  question: string;
  /** Today's date in words (the digest's "as of"). */
  asOf: string;
  /** Aborts the request: the route's signal and the search's deadline together. */
  signal: AbortSignal;
  /** ADR-0190: which sites the search reads (default 'open'). */
  sources?: SearchSources;
}

/** ADR-0188: what searchDigest() found. Never logged (counts only). */
export interface SearchDigest {
  /** At most 5 short bullets "fact (site, page date)", at most DIGEST_MAX_CHARS characters. */
  digest: string;
  /** The sites the digest cites (host names without "www."), at most MAX_DIGEST_SOURCES. */
  sources: string[];
  /** The day the search ran, in words ("12 December 2026"). */
  asOf: string;
}

/** ADR-0188: how a search step ended, for the route's log line (flags and counts only). */
export type SearchOutcome = 'ok' | 'none' | 'error' | 'timeout';

/** ADR-0188: what searchDigest() reports besides its result (filled in place). */
export interface SearchDigestStats {
  /** How it ended. */
  outcome: SearchOutcome;
  /** Web searches the API ran (billed per search); 0 when it reported none. */
  searches: number;
  /** Token counts, when a reply arrived (search results count as input tokens). */
  usage?: AnswerUsage;
}

/**
 * ADR-0188: a host name for the Note line ("www.example.com" → "example.com"), or null for a URL that does not
 * parse or a host name longer than MAX_SITE_CHARS.
 *
 * @param url A result's or citation's URL.
 * @returns The host name, or null.
 * Called from: readSearchDigest()
 */
function siteOf(url: string): string | null {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return host !== '' && host.length <= MAX_SITE_CHARS ? host : null;
  } catch {
    return null;
  }
}

/**
 * ADR-0188: cuts a digest to at most `max` characters at a line end (a whole bullet), or at a word when its first
 * line alone is longer.
 *
 * @param text The digest.
 * @param max  The most characters.
 * @returns The text, cut.
 * Called from: readSearchDigest()
 */
function clampDigest(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lineEnd = cut.lastIndexOf('\n');
  if (lineEnd > 0) return cut.slice(0, lineEnd).trimEnd();
  const wordEnd = cut.lastIndexOf(' ');
  return (wordEnd > 0 ? cut.slice(0, wordEnd) : cut).trimEnd();
}

/**
 * ADR-0190: whether a search result block is the tool's "max_uses_exceeded" error: the model asked for a second
 * search, which max_uses 1 refuses. The first search's results still stand.
 *
 * @param content A web_search_tool_result block's content.
 * @returns True for that error.
 * Called from: readSearchDigest()
 */
function isSecondSearchRefused(content: unknown): boolean {
  return (
    typeof content === 'object' &&
    content !== null &&
    !Array.isArray(content) &&
    (content as { error_code?: unknown }).error_code === 'max_uses_exceeded'
  );
}

/**
 * ADR-0188: reads the web search step's reply: the text written after the last search result (with its citations),
 * as at most DIGEST_MAX_CHARS characters, and the sites it cites (or, without citations, the sites of the results).
 * ADR-0190: never a blocked site, and for a 'trusted' search only allowed sites.
 * No digest when no search ran, a search failed (its result is an error object, with HTTP 200), the reply was
 * refused or paused, or the results did not answer the question (NO_RESULTS_REPLY). ADR-0190: a refused second
 * search ("max_uses_exceeded") is not a failure when the first one returned results.
 *
 * @param message The API's reply.
 * @param asOf    Today's date in words.
 * @param sources Which sites the search read (default 'open').
 * @returns The digest (or null), how it ended and the searches the API ran.
 * Called from: searchDigest(); tests
 */
export function readSearchDigest(
  message: Anthropic.Message,
  asOf: string,
  sources: SearchSources = 'open',
): { digest: SearchDigest | null; outcome: SearchOutcome; searches: number } {
  const ran = message.content.filter(
    (block) => block.type === 'server_tool_use' && block.name === 'web_search',
  ).length;
  const searches = message.usage.server_tool_use?.web_search_requests ?? ran;
  if (message.stop_reason === 'refusal' || message.stop_reason === 'pause_turn') {
    return { digest: null, outcome: 'error', searches };
  }
  const all = message.content.flatMap((block, index) =>
    block.type === 'web_search_tool_result' ? [{ block, index }] : [],
  );
  const results = all.filter(({ block }) => !isSecondSearchRefused(block.content));
  if (results.some(({ block }) => !Array.isArray(block.content))) {
    return { digest: null, outcome: 'error', searches };
  }
  if (ran === 0 || results.length === 0) return { digest: null, outcome: 'none', searches };
  // The digest is the text after the last result block, a refused second search's included.
  const after = message.content.slice(all.at(-1)!.index + 1);
  const text = after
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('')
    .trim()
    // The answer's prompt reads hidden lines as [[…]]: a digest never writes one.
    .replaceAll('[[', '[')
    .replaceAll(']]', ']');
  if (text === '' || text.includes(NO_RESULTS_REPLY)) {
    return { digest: null, outcome: 'none', searches };
  }
  const cited = after.flatMap((block) =>
    block.type === 'text'
      ? (block.citations ?? []).flatMap((citation) =>
          citation.type === 'web_search_result_location' ? [citation.url] : [],
        )
      : [],
  );
  const found = results.flatMap(({ block }) =>
    Array.isArray(block.content) ? block.content.map((result) => result.url) : [],
  );
  // ADR-0190: a blocked site never reaches the Note, and a trusted search names only allowed sites, even if the
  // search provider let another page through.
  const sites = [...new Set((cited.length > 0 ? cited : found).map(siteOf))].filter(
    (site): site is string =>
      site !== null && !isBlockedSite(site) && (sources === 'open' || isAllowedSite(site)),
  );
  return {
    digest: {
      digest: clampDigest(text, DIGEST_MAX_CHARS),
      sources: sites.slice(0, MAX_DIGEST_SOURCES),
      asOf,
    },
    outcome: 'ok',
    searches,
  };
}

/**
 * ADR-0188: looks a live question up on the web: one non-streaming request with Anthropic's web search tool (the
 * basic version, no dynamic filtering, at most one search), the fixed system text and the question sentence alone.
 * ADR-0190: `input.sources` picks the site filter: the trusted allow-list, or the open web without the block-list.
 * Never throws: every failure (an API error, a failed search, a refusal, a paused turn, an abort or the deadline)
 * gives null, and `stats` says which. Not retried: the deadline is short, and the answer goes on without it.
 *
 * @param input See SearchDigestInput.
 * @param stats Filled in place: how it ended and the searches the API ran.
 * @returns The digest, or null.
 * Called from: lookUpFreshFacts() in src/server/freshFacts.ts; scripts/measure-search.ts
 */
export async function searchDigest(
  input: SearchDigestInput,
  stats: SearchDigestStats = { outcome: 'none', searches: 0 },
): Promise<SearchDigest | null> {
  try {
    const message = await getClaude().messages.create(
      {
        model: input.model,
        max_tokens: SEARCH_DIGEST_MAX_TOKENS,
        system: input.system,
        messages: [{ role: 'user', content: input.question }],
        tools: [
          {
            type: 'web_search_20250305',
            name: 'web_search',
            max_uses: 1,
            // ADR-0190: the provider applies the filter itself (no extra search, no extra wait).
            ...siteFilter(input.sources ?? 'open'),
          },
        ],
        thinking: thinkingFor('fast'),
      },
      { signal: input.signal, maxRetries: 0 },
    );
    const read = readSearchDigest(message, input.asOf, input.sources ?? 'open');
    stats.outcome = read.outcome;
    stats.searches = read.searches;
    stats.usage = toAnswerUsage(message.usage);
    return read.digest;
  } catch {
    // An abort at the deadline is a timeout; anything else (an API error, the browser leaving) is an error.
    const reason: unknown = input.signal.reason;
    stats.outcome =
      input.signal.aborted && reason instanceof DOMException && reason.name === 'TimeoutError'
        ? 'timeout'
        : 'error';
    return null;
  }
}

/** Input for countInputTokens(). */
export interface CountTokensInput {
  /** Full model name (token counts are per model). */
  model: string;
  /** Which tier that model is (thinking setting, as the real request sends it). */
  tier: ModelTier;
  /** The system blocks, as the real request sends them. */
  system: Anthropic.TextBlockParam[];
  /** The messages, as the real request sends them. */
  messages: Anthropic.MessageParam[];
}

/**
 * Counts a prompt's input tokens without running it (the free token-counting endpoint), so a
 * measurement can price a prompt it does not send.
 *
 * @param input See CountTokensInput.
 * @returns The prompt's input tokens.
 * @throws Anthropic.APIError for API failures.
 * Called from: scripts/measure-large-docs.ts (developer-only, ADR-0067)
 */
export async function countInputTokens(input: CountTokensInput): Promise<number> {
  const result = await getClaude().messages.countTokens({
    model: input.model,
    system: input.system,
    messages: input.messages,
    thinking: thinkingFor(input.tier),
  });
  return result.input_tokens;
}

/** The `error` object inside an Anthropic error body ({ type: 'error', error: { type, message } }). */
interface ApiErrorDetail {
  /** For example 'overloaded_error' or 'invalid_request_error'. */
  type?: unknown;
  /** Anthropic's explanation. Read here to classify the error; never logged or forwarded. */
  message?: unknown;
}

/**
 * Says whether an error means Claude cannot answer for anyone right now, and why.
 * - Usage limit: the workspace's spend limit is reached. The API sends HTTP 400
 *   invalid_request_error "You have reached your specified API usage limits…" (seen on
 *   2026-10-30); a billing_error type or "credit balance is too low" is the same situation.
 * - Overloaded: HTTP 529, or an overloaded_error event in the middle of a stream (the SDK then
 *   throws an APIError with no status and the event's body).
 * A per-minute rate limit (429 rate_limit_error) is not included: it clears in seconds.
 *
 * @param error What was thrown.
 * @returns 'usageLimit', 'overloaded', or null for any other error.
 * Called from: describeClaudeError()
 */
function unavailableReason(error: unknown): keyof typeof CLAUDE_UNAVAILABLE_MESSAGES | null {
  if (!(error instanceof Anthropic.APIError) || error instanceof Anthropic.APIConnectionError) {
    return null;
  }
  const detail = ((error.error as { error?: ApiErrorDetail } | undefined)?.error ??
    {}) as ApiErrorDetail;
  const type = error.type ?? (typeof detail.type === 'string' ? detail.type : null);
  const text = typeof detail.message === 'string' ? detail.message : error.message;
  if (type === 'overloaded_error' || error.status === 529) return 'overloaded';
  if (type === 'billing_error' || /usage limit|credit balance/i.test(text)) return 'usageLimit';
  return null;
}

/**
 * Turns an error from streamReply() into a code and a safe message for the browser.
 * Messages never include request content; API error text from Anthropic is not forwarded.
 *
 * @param error What was thrown.
 * @returns The error code and a short message.
 * Called from: app/api/answer/route.ts (error event and logging)
 */
export function describeClaudeError(error: unknown): { code: AnswerErrorCode; message: string } {
  const unavailable = unavailableReason(error);
  if (unavailable) {
    return { code: 'claude_unavailable', message: CLAUDE_UNAVAILABLE_MESSAGES[unavailable] };
  }
  // ADR-0121: a reply that would end the same way if asked again (callers must not retry these codes).
  if (error instanceof ReplyCutOffError) {
    return {
      code: 'cut_off',
      message: 'The reply was too long and stopped before anything usable.',
    };
  }
  if (error instanceof ReplyRefusedError) {
    return { code: 'refused', message: 'Claude declined to write this.' };
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return { code: 'timeout', message: 'Claude took too long to answer.' };
  }
  if (error instanceof Anthropic.APIUserAbortError) {
    return { code: 'timeout', message: 'The request was stopped before Claude finished.' };
  }
  if (error instanceof Anthropic.RateLimitError) {
    return { code: 'upstream_error', message: 'Claude is busy (rate limited). Try again shortly.' };
  }
  if (error instanceof Anthropic.AuthenticationError) {
    return { code: 'upstream_error', message: 'The server could not authenticate with Claude.' };
  }
  if (error instanceof Anthropic.APIError) {
    return { code: 'upstream_error', message: 'Claude returned an error.' };
  }
  return { code: 'internal', message: 'Something went wrong on the server.' };
}

/**
 * Extracts loggable details from an error (status and request id only, never content).
 *
 * @param error What was thrown.
 * @returns HTTP status and Anthropic request id when available.
 * Called from: app/api/answer/route.ts (logging)
 */
export function errorLogDetails(error: unknown): { status?: number; requestId?: string } {
  if (error instanceof Anthropic.APIError) {
    return { status: error.status, requestId: error.requestID ?? undefined };
  }
  return {};
}
