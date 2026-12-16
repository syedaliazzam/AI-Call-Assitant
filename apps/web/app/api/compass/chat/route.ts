/**
 * File: apps/web/app/api/compass/chat/route.ts
 * Purpose: POST /api/compass/chat (ADR-0180): a manual, private Compass side-chat reply streamed as SSE.
 *          ADR-0187: the reply's final status line is held back, removed from the text and sent as a 'status'
 *          event before 'done' (no event when the line is missing or malformed); only its level is logged.
 *          The existing automatic Compass loop remains on its old endpoint until the later migration phase.
 *          ADR-0196: the reply comes from the Claude model picked in the chat input bar (Opus 5.5 by default), with
 *          the OpenAI provider as a hidden fallback when Claude fails before its first words. A reply cut at its
 *          token limit never shows the start of a status line it could not finish, sends no status (the browser keeps
 *          the previous one) and is logged as "compass: truncated" (ids, model, a yes/no flag; never text).
 * Used by: features/live/useCompassChat.ts
 * Depends on: src/server/compass/http.ts, src/server/compass/provider.ts, src/server/compass/coach.ts,
 *             src/server/compass/status.ts, src/server/compass/claudeChat.ts
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md, ADR-0182, ADR-0187, ADR-0196
 */
import { compassChatStream } from '@/server/compass/claudeChat';
import { getCoachInstruction } from '@/server/compass/coach';
import { compassFailure, compassFailureLog, withCompass } from '@/server/compass/http';
import { chatPrompt } from '@/server/compass/prompt';
import { recordCompassUsage } from '@/server/compass/usage';
import { StatusStripper } from '@/server/compass/status';
import { parseCompassChat } from '@/server/compass/validate';
import { formatEvent, SSE_HEADERS } from '@/server/sse';

export /**
 *
 */
const runtime = 'nodejs';
export /**
 *
 */
const dynamic = 'force-dynamic';
export /**
 *
 */
const maxDuration = 30;

const encoder = new TextEncoder();

/**
 * The longest wait for the provider's first words, and then between two pieces, ms (an idle limit, not a limit on
 * the whole reply: a long "More detail" reply that keeps arriving is never cut). maxDuration still bounds the whole.
 * Not exported: a route file may export only Next.js's route fields.
 */
const CHAT_IDLE_MS = 10_000;

/** A reply that streamed no words (logged as its reason; the browser gets 'retry_later'). */
class EmptyReplyError extends Error {
  /** Builds the error (its name is the logged reason). */
  constructor() {
    super('empty');
    this.name = 'EmptyReply';
  }
}

/**
 * Streams one manual Compass reply.
 * @param request The authenticated request containing the chat context.
 * @returns A streaming SSE response: 'delta' pieces, then (ADR-0187) 'status' when the reply had a valid status line,
 *          then 'done' (usage, ms, cut); or 'error' (code).
 */
export function POST(request: Request): Promise<Response> {
  return withCompass(
    request,
    'live',
    parseCompassChat,
    async ({ data, userId, provider, startedAt }) => {
      // ADR-0182: the coach's own instruction (the built-in default until an admin saves one), never the old
      // Compass company instructions.
      const instruction = await getCoachInstruction();
      const prompt = chatPrompt(data, instruction);
      // Idle limit: the timer starts now and starts again with every piece that arrives.
      const idle = new AbortController();
      let idleTimer: ReturnType<typeof setTimeout> | undefined;
      const wait = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => idle.abort(new Error('idle')), CHAT_IDLE_MS);
      };
      wait();
      let finishReason: string | null = null;
      const signal = AbortSignal.any([request.signal, idle.signal]);
      const onFinish = (reason: string | null) => {
        finishReason = reason;
      };
      // ADR-0196: the model that answers (the chosen Claude model, or the OpenAI fallback's), for usage and logs.
      let answeredBy = provider.chatModel;
      const source = compassChatStream({
        choice: data.model,
        prompt,
        signal,
        fallback: () => provider.chatTurn(prompt, data.callId, signal, onFinish),
        fallbackModel: provider.chatModel,
        onFinish,
        onModel: (model) => {
          answeredBy = model;
        },
        log: { userId, callId: data.callId },
      });
      let firstAt: number | null = null;
      let chars = 0;
      // ADR-0187: the status line never reaches the browser as text.
      const stripper = new StatusStripper();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            let next = await source.next();
            // A piece held back whole (it may start the status line) sends nothing; read on, because a pull that
            // enqueues nothing is not called again and the stream would stall.
            while (!next.done) {
              wait();
              firstAt ??= performance.now();
              const text = stripper.push(next.value);
              chars += text.length;
              if (text) {
                controller.enqueue(encoder.encode(formatEvent('delta', { text })));
                return;
              }
              next = await source.next();
            }
            clearTimeout(idleTimer);
            const cut = finishReason === 'length';
            // ADR-0196: a reply cut at its token limit never shows the start of a status line it could not finish.
            const rest = stripper.end(cut);
            chars += rest.length;
            if (rest) controller.enqueue(encoder.encode(formatEvent('delta', { text: rest })));
            const status = stripper.status;
            // A reply with no words is a failure the user can retry, never a silent empty bubble. A status-only
            // reply (ADR-0187: the pill's refresh) has no words but a status.
            if ((chars === 0 && !status) || firstAt === null) throw new EmptyReplyError();
            if (status) controller.enqueue(encoder.encode(formatEvent('status', status)));
            // ADR-0187: the level only (how often the line holds); never the reason, which is call content.
            console.info('compass: chat status', {
              userId,
              callId: data.callId,
              level: status?.level ?? 'none',
              // ADR-0196: the choice and the model that answered (ids only).
              choice: data.model ?? 'default',
              model: answeredBy,
            });
            // ADR-0196: a reply that still reached its token limit is counted by name only (never its text). With no
            // status in it, no 'status' event is sent, so the browser keeps the previous call status.
            if (cut) {
              console.warn('compass: truncated', {
                userId,
                callId: data.callId,
                model: answeredBy,
                status: Boolean(status),
              });
            }
            const ms = Math.round(performance.now() - startedAt);
            controller.enqueue(encoder.encode(formatEvent('done', { usage: next.value, ms, cut })));
            await recordCompassUsage(userId, answeredBy, next.value);
            controller.close();
          } catch (error) {
            clearTimeout(idleTimer);
            console.warn('compass: chat failed', {
              userId,
              callId: data.callId,
              lines: data.lines.length,
              messages: data.messages.length,
              questionChars: data.question.length,
              // ADR-0182: the CV's size only, never its text.
              resumeChars: data.brief.resume?.length ?? 0,
              code: compassFailure(error),
              ...compassFailureLog(error),
              model: answeredBy,
              idle: idle.signal.aborted,
              ms: Math.round(performance.now() - startedAt),
              firstMs: firstAt === null ? null : Math.round(firstAt - startedAt),
            });
            controller.enqueue(
              encoder.encode(formatEvent('error', { code: compassFailure(error) })),
            );
            controller.close();
          }
        },
        async cancel() {
          clearTimeout(idleTimer);
          await source.return(undefined as never);
        },
      });
      return new Response(body, { status: 200, headers: SSE_HEADERS });
    },
  );
}
