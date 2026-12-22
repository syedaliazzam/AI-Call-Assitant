/**
 * File: apps/web/src/server/compass/claudeChat.ts
 * Purpose: ADR-0196: Compass's side chat on Claude. Each choice of the chat input bar's selector (ADR-0200: Opus 5.6,
 *          the default; Opus 5.5; Sonnet 5.6; Sonnet 5.5; Haiku 5.5) maps to its Claude model and its lowest thinking
 *          setting; the reply is
 *          streamed through src/server/claude.ts (the one place Kite talks to Claude) with the same prompt the OpenAI
 *          path had and its own output limit (Opus 800, Sonnet and Haiku 450: Claude writes longer replies, and Opus's
 *          thinking counts towards its limit). When Claude fails before its first words (or the server has no
 *          Claude key), the old OpenAI path (gpt-5.6-luna, reasoning none) answers instead; the user is told nothing.
 * Used by: app/api/compass/chat/route.ts
 * Depends on: src/server/claude.ts (streamReply), src/server/env.ts (getClaudeEnv: the key's presence only),
 *             ./provider.ts (CompassPrompt)
 * Architecture: docs/decisions/ADR-0196-compass-chat-on-claude.md (amends ADR-0164's separation: Compass may call
 *               Claude, only through server/claude.ts; the answers' prompts and models stay out of reach)
 *
 * Logs carry the choice, the model, codes and times only: never the prompt, the question or the reply.
 */
import 'server-only';
import { COMPASS_CHAT_DEFAULT_MODEL, type AnswerUsage, type CompassChatModel } from '@kite/shared';
import { streamReply, type StreamReplyInput } from '@/server/claude';
import { getClaudeEnv } from '../env';
import type { CompassPrompt } from './provider';

/** One choice's Claude request settings. */
export interface CompassClaudeSetting {
  /** The Claude model id. */
  model: string;
  /** Its lowest thinking setting ("no reasoning" where the model allows it). */
  thinking: NonNullable<StreamReplyInput['thinking']>;
  /** Its effort, when one must be sent (Opus 5.5, Opus 5.6, Sonnet 5.6: 'low', the least thinking they allow). */
  effort?: StreamReplyInput['effort'];
  /** Its output limit in tokens (thinking included). */
  maxTokens: number;
}

/**
 * ADR-0196: each choice's model and thinking. The ids are the ones the team's key listed on 16 Dec 2026 (the
 * Models API). Thinking:
 * - Opus 5.5 cannot turn thinking off (`disabled` is a 400): adaptive thinking at effort 'low', where it keeps
 *   thinking short or skips it;
 * - Sonnet 5.5 refuses `disabled`; `between_tools` turns thinking off for a reply without tools;
 * - Haiku 5.5 takes `disabled`.
 * Output limits (16 Dec 2026): at the OpenAI path's 300 tokens (COMPASS_MAX_TOKENS.chat, still the fallback's limit)
 * Opus cut 17 of 24 replies (its thinking took about half) and Sonnet and Haiku 3 of 12 each (they write about 100
 * words where gpt-5.6-luna writes 60), and a cut reply loses its status line. At 600, Opus still cut 1 of 12 (thinking
 * included), so: Opus 800,
 * Sonnet and Haiku 450. The prompt still asks for short replies; the limits only stop a reply being cut.
 * ADR-0200 (22 Dec 2026): Opus 5.6 and Sonnet 5.6, at the same limits as their 5.5 models. The Models API lists
 * neither `disabled` nor `between_tools` for them, so both run adaptive thinking at effort 'low', the lowest the
 * API accepts.
 */
export const COMPASS_CLAUDE_SETTINGS: Readonly<Record<CompassChatModel, CompassClaudeSetting>> = {
  'opus-5-6': {
    model: 'claude-opus-5-6',
    thinking: { type: 'adaptive' },
    effort: 'low',
    maxTokens: 800,
  },
  opus: { model: 'claude-opus-5-5', thinking: { type: 'adaptive' }, effort: 'low', maxTokens: 800 },
  'sonnet-5-6': {
    model: 'claude-sonnet-5-6',
    thinking: { type: 'adaptive' },
    effort: 'low',
    maxTokens: 450,
  },
  sonnet: { model: 'claude-sonnet-5-5', thinking: { type: 'between_tools' }, maxTokens: 450 },
  haiku: { model: 'claude-haiku-5-5', thinking: { type: 'disabled' }, maxTokens: 450 },
};

/** What compassChatStream() needs. */
export interface CompassChatStreamInput {
  /** The choice from the request (absent: COMPASS_CHAT_DEFAULT_MODEL, Opus 5.6). */
  choice: CompassChatModel | undefined;
  /** The side chat's prompt (chatPrompt()), the same text the OpenAI path gets. */
  prompt: CompassPrompt;
  /** Aborts the request (the browser left, or the route's idle limit). */
  signal: AbortSignal;
  /** The hidden fallback: the OpenAI provider's chatTurn(), started only when it is needed. */
  fallback: () => AsyncGenerator<string, AnswerUsage, undefined>;
  /** The OpenAI fallback's model id (for onModel). */
  fallbackModel: string;
  /** Told why a Claude reply ended ('length' when it stopped at the token limit, as the OpenAI path says). */
  onFinish: (reason: string | null) => void;
  /** Told which model is answering (the Claude model, or the fallback's once it takes over). */
  onModel: (model: string) => void;
  /** Ids for the fallback's log line. */
  log: {
    /** The signed-in account's id. */
    userId: string;
    /** The call's id. */
    callId: string;
  };
  /** The Claude stream (tests replace it). */
  stream?: typeof streamReply;
  /** Whether the server has a Claude key (tests replace it). */
  hasClaudeKey?: () => boolean;
}

/**
 * Whether the server has its Claude key.
 *
 * @returns True when ANTHROPIC_API_KEY (and the model settings) are set.
 * Called from: compassChatStream()
 */
function claudeKeySet(): boolean {
  try {
    getClaudeEnv();
    return true;
  } catch {
    return false;
  }
}

/**
 * Streams one side-chat reply from the chosen Claude model, or from the hidden OpenAI fallback when Claude fails
 * before its first words or ends with none. A failure after the first words is thrown (the route ends the reply
 * with an error, as before); so is an abort.
 *
 * @param input See CompassChatStreamInput.
 * @returns The reply's text pieces, finishing with the token usage of the model that answered.
 * Called from: POST in app/api/compass/chat/route.ts; tests
 */
export async function* compassChatStream(
  input: CompassChatStreamInput,
): AsyncGenerator<string, AnswerUsage, undefined> {
  const setting = COMPASS_CLAUDE_SETTINGS[input.choice ?? COMPASS_CHAT_DEFAULT_MODEL];
  const toFallback = async function* (reason: string, status?: number) {
    console.warn('compass: chat fallback to openai', {
      ...input.log,
      choice: input.choice ?? COMPASS_CHAT_DEFAULT_MODEL,
      reason,
      ...(status !== undefined ? { status } : {}),
    });
    input.onModel(input.fallbackModel);
    return yield* input.fallback();
  };
  if (!(input.hasClaudeKey ?? claudeKeySet)()) return yield* toFallback('no_key');
  input.onModel(setting.model);
  const source = (input.stream ?? streamReply)({
    model: setting.model,
    system: input.prompt.system,
    messages: [{ role: 'user', content: input.prompt.user }],
    maxTokens: setting.maxTokens,
    thinking: setting.thinking,
    ...(setting.effort ? { effort: setting.effort } : {}),
    signal: input.signal,
  });
  let started = false;
  try {
    let next = await source.next();
    while (!next.done) {
      started = true;
      yield next.value;
      next = await source.next();
    }
    // No words at all (Opus can spend the whole limit thinking): the fallback answers, never an empty bubble.
    if (!started && !input.signal.aborted) return yield* toFallback('empty');
    // The same word the OpenAI path uses for a reply cut at its limit (the route marks it as cut).
    input.onFinish(next.value.stopReason === 'max_tokens' ? 'length' : next.value.stopReason);
    return next.value.usage;
  } catch (error) {
    if (started || input.signal.aborted) throw error;
    const status = (error as { status?: unknown }).status;
    return yield* toFallback(
      error instanceof Error ? error.name : 'unknown',
      typeof status === 'number' ? status : undefined,
    );
  }
}
