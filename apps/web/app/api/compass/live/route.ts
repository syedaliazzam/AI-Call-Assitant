/**
 * File: apps/web/app/api/compass/live/route.ts
 * Purpose: POST /api/compass/live (ADR-0164, ADR-0165): one run of Compass's live loop, streamed as server-sent
 *          events: pieces of the reply's JSON text (delta), then done (usage) or error (a code).
 * Used by: src/core/compass/client.ts (streamCompassLive)
 * Depends on: src/server/compass/*, src/server/sse.ts, @kite/shared (the reply's schema)
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md; architecture §7.2
 *
 * Logs ids, sizes, timings and token counts only. Never counted against the daily answer limit (ADR-0036).
 */
import { COMPASS_LIMITS, COMPASS_LIVE_SCHEMA } from '@kite/shared';
import {
  companyAndPlaybook,
  compassError,
  compassFailure,
  compassFailureLog,
  withCompass,
} from '@/server/compass/http';
import { livePrompt } from '@/server/compass/prompt';
import { recordCompassUsage } from '@/server/compass/usage';
import { parseCompassLive } from '@/server/compass/validate';
import { formatEvent, SSE_HEADERS } from '@/server/sse';

/** Next.js route setting: streaming needs Node.js (not Edge). */
export const runtime = 'nodejs';
/** Next.js route setting: never cached. */
export const dynamic = 'force-dynamic';
/** Vercel function limit in seconds (the run itself has 10 s). */
export const maxDuration = 30;

/**
 * How long one run may take on the server, ms. ADR-0175: the device gives a run up after 8 s; this is the backstop for
 * a device that went away, so no run passes 10 s (was 12 s).
 */
const LIVE_TIMEOUT_MS = 10_000;

/** Encodes event text. */
const encoder = new TextEncoder();

/**
 * Handles POST /api/compass/live.
 *
 * @param request The incoming request; body is a CompassLiveRequest (JSON).
 * @returns 401, 400, 403 (disabled), 429 (a cap), or 200 with a text/event-stream body.
 */
export function POST(request: Request): Promise<Response> {
  return withCompass(request, 'live', parseCompassLive, async (context) => {
    const { data, userId, provider, startedAt } = context;
    if (data.run > COMPASS_LIMITS.runsPerCall) {
      return compassError('limit', 'This call has used all its Compass runs');
    }
    const { company, playbook } = await companyAndPlaybook(data.brief);
    const prompt = livePrompt(data, company, playbook);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(LIVE_TIMEOUT_MS)]);
    const source = provider.liveTurn(prompt, COMPASS_LIVE_SCHEMA, data.callId, signal);
    // Sizes only, never text.
    const sizes = {
      callId: data.callId,
      run: data.run,
      trigger: data.trigger,
      lines: data.lines.length,
      systemChars: prompt.system.length,
      userChars: prompt.user.length,
    };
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
          const msFirst = firstAt === null ? null : Math.round(firstAt - startedAt);
          // ADR-0175: output tokens per second while the reply streamed (numbers only).
          const streamMs = msFirst === null ? 0 : ms - msFirst;
          console.info('compass: live', {
            userId,
            ...sizes,
            model: provider.liveModel,
            msFirst,
            ms,
            tps:
              streamMs > 0 ? Math.round((next.value.output_tokens * 10_000) / streamMs) / 10 : null,
            usage: next.value,
          });
          controller.enqueue(encoder.encode(formatEvent('done', { usage: next.value, ms })));
          // Before the stream closes: the function may stop as soon as it has.
          await recordCompassUsage(userId, provider.liveModel, next.value);
          controller.close();
        } catch (error) {
          const code = compassFailure(error);
          console.warn('compass: live failed', {
            userId,
            ...sizes,
            code,
            ...compassFailureLog(error),
            ms: Math.round(performance.now() - startedAt),
          });
          controller.enqueue(encoder.encode(formatEvent('error', { code })));
          controller.close();
        }
      },
      async cancel() {
        // The browser gave the run up: stop the provider writing (and billing) it.
        await source.return(undefined as never);
      },
    });
    return new Response(body, { status: 200, headers: SSE_HEADERS });
  });
}
