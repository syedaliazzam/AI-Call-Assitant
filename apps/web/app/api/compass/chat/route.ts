/**
 * File: apps/web/app/api/compass/chat/route.ts
 * Purpose: POST /api/compass/chat (ADR-0180): a manual, private Compass side-chat reply streamed as SSE.
 *          The existing automatic Compass loop remains on its old endpoint until the later migration phase.
 * Used by: features/live/useCompassChat.ts
 * Depends on: src/server/compass/http.ts, src/server/compass/provider.ts, src/server/compass/coach.ts
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md, ADR-0182
 */
import { getCoachInstruction } from '@/server/compass/coach';
import { compassFailure, compassFailureLog, withCompass } from '@/server/compass/http';
import { chatPrompt } from '@/server/compass/prompt';
import { recordCompassUsage } from '@/server/compass/usage';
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
 * @returns A streaming SSE response: 'delta' pieces, then 'done' (usage, ms, cut) or 'error' (code).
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
      const source = provider.chatTurn(
        prompt,
        data.callId,
        AbortSignal.any([request.signal, idle.signal]),
        (reason) => {
          finishReason = reason;
        },
      );
      let firstAt: number | null = null;
      let chars = 0;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const next = await source.next();
            if (!next.done) {
              wait();
              firstAt ??= performance.now();
              chars += next.value.length;
              controller.enqueue(encoder.encode(formatEvent('delta', { text: next.value })));
              return;
            }
            clearTimeout(idleTimer);
            // A reply with no words is a failure the user can retry, never a silent empty bubble.
            if (chars === 0 || firstAt === null) throw new EmptyReplyError();
            const ms = Math.round(performance.now() - startedAt);
            const cut = finishReason === 'length';
            controller.enqueue(encoder.encode(formatEvent('done', { usage: next.value, ms, cut })));
            await recordCompassUsage(userId, provider.chatModel, next.value);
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
