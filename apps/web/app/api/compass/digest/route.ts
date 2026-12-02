/**
 * File: apps/web/app/api/compass/digest/route.ts
 * Purpose: POST /api/compass/digest (ADR-0164): summarises a session's Compass documents (and, in an interview, the
 *          CV) once, on OpenAI, to at most 1,500 tokens. Never through /api/summary, which belongs to the answers.
 * Used by: src/core/compass/client.ts (requestDigest)
 * Depends on: src/server/compass/*, @kite/shared (the reply's schema)
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md; architecture §7.2
 *
 * Logs sizes, timings and token counts only.
 */
import { COMPASS_DIGEST_SCHEMA, type CompassDigestResponse } from '@kite/shared';
import {
  compassError,
  compassFailure,
  compassFailureLog,
  withCompass,
} from '@/server/compass/http';
import { digestPrompt } from '@/server/compass/prompt';
import { recordCompassUsage } from '@/server/compass/usage';
import { parseCompassDigest, readDigestReply } from '@/server/compass/validate';

/** Next.js route setting: Node.js. */
export const runtime = 'nodejs';
/** Next.js route setting: never cached. */
export const dynamic = 'force-dynamic';
/** Vercel function limit in seconds. */
export const maxDuration = 90;

/** How long a digest may take, ms. */
const DIGEST_TIMEOUT_MS = 80_000;

/**
 * Handles POST /api/compass/digest.
 *
 * @param request The incoming request; body is a CompassDigestRequest (JSON).
 * @returns An error, or 200 with a CompassDigestResponse.
 */
export function POST(request: Request): Promise<Response> {
  return withCompass(request, 'other', parseCompassDigest, async (context) => {
    const { data, userId, provider, startedAt } = context;
    // Sizes only, never text.
    const sizes = {
      documents: data.documents.length,
      chars: data.documents.reduce((total, one) => total + one.text.length, 0),
    };
    try {
      const reply = await provider.digestDocs(
        digestPrompt(data),
        COMPASS_DIGEST_SCHEMA,
        AbortSignal.any([request.signal, AbortSignal.timeout(DIGEST_TIMEOUT_MS)]),
      );
      const ms = Math.round(performance.now() - startedAt);
      await recordCompassUsage(userId, reply.model, reply.usage);
      const digest = readDigestReply(reply.text);
      console.info('compass: digest', { userId, ...sizes, ms, usage: reply.usage, ok: !!digest });
      if (!digest) return compassError('retry_later', 'The documents could not be summarised');
      const body: CompassDigestResponse = { digest, usage: reply.usage, ms };
      return Response.json(body);
    } catch (error) {
      const code = compassFailure(error);
      console.warn('compass: digest failed', {
        userId,
        ...sizes,
        code,
        ...compassFailureLog(error),
      });
      return compassError(code, 'The documents could not be summarised');
    }
  });
}
