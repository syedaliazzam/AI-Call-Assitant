/**
 * File: apps/web/app/api/compass/chat/route.ts
 * Purpose: POST /api/compass/chat (ADR-0180): a manual, private Compass side-chat reply streamed as SSE.
 *          The existing automatic Compass loop remains on its old endpoint until the later migration phase.
 * Used by: features/live/useCompassChat.ts
 * Depends on: src/server/compass/http.ts, src/server/compass/provider.ts
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md
 */
import { DEFAULT_COMPASS_CHAT_INSTRUCTION } from '@kite/shared';
import { compassFailure, compassFailureLog, withCompass } from '@/server/compass/http';
import { getCompanyInstructions } from '@/server/compass/company';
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
const CHAT_TIMEOUT_MS = 10_000;

/**
 * Streams one manual Compass reply.
 * @param request The authenticated request containing the chat context.
 * @returns A streaming SSE response.
 */
export function POST(request: Request): Promise<Response> {
  return withCompass(
    request,
    'live',
    parseCompassChat,
    async ({ data, userId, provider, startedAt }) => {
      const instruction =
        (await getCompanyInstructions()).trim() || DEFAULT_COMPASS_CHAT_INSTRUCTION;
      const prompt = chatPrompt(data, instruction);
      const source = provider.chatTurn(
        prompt,
        data.callId,
        AbortSignal.any([request.signal, AbortSignal.timeout(CHAT_TIMEOUT_MS)]),
      );
      let firstAt: number | null = null;
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const next = await source.next();
            if (!next.done) {
              firstAt ??= performance.now();
              controller.enqueue(encoder.encode(formatEvent('delta', { text: next.value })));
              return;
            }
            const ms = Math.round(performance.now() - startedAt);
            controller.enqueue(encoder.encode(formatEvent('done', { usage: next.value, ms })));
            await recordCompassUsage(userId, provider.chatModel, next.value);
            controller.close();
          } catch (error) {
            console.warn('compass: chat failed', {
              userId,
              callId: data.callId,
              lines: data.lines.length,
              messages: data.messages.length,
              questionChars: data.question.length,
              code: compassFailure(error),
              ...compassFailureLog(error),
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
          await source.return(undefined as never);
        },
      });
      return new Response(body, { status: 200, headers: SSE_HEADERS });
    },
  );
}
