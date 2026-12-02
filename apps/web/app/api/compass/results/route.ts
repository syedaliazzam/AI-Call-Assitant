/**
 * File: apps/web/app/api/compass/results/route.ts
 * Purpose: POST /api/compass/results (ADR-0164, ADR-0168): a finished call's Compass results, on the results model.
 *          The device checks every quote against its transcript before it keeps anything.
 * Used by: src/core/compass/client.ts (requestResults)
 * Depends on: src/server/compass/*, @kite/shared (the reply's schema)
 * Architecture: docs/decisions/ADR-0168-compass-after-call-results.md; architecture §7.2
 *
 * Logs ids, sizes, timings and token counts only.
 */
import { COMPASS_RESULTS_SCHEMA, type CompassResultsResponse } from '@kite/shared';
import {
  companyAndPlaybook,
  compassError,
  compassFailure,
  compassFailureLog,
  withCompass,
} from '@/server/compass/http';
import { resultsPrompt } from '@/server/compass/prompt';
import { recordCompassUsage } from '@/server/compass/usage';
import { parseCompassResults, readResultsReply } from '@/server/compass/validate';

/** Next.js route setting: Node.js. */
export const runtime = 'nodejs';
/** Next.js route setting: never cached. */
export const dynamic = 'force-dynamic';
/** Vercel function limit in seconds. */
export const maxDuration = 90;

/** How long the results may take, ms. */
const RESULTS_TIMEOUT_MS = 80_000;

/**
 * Handles POST /api/compass/results.
 *
 * @param request The incoming request; body is a CompassResultsRequest (JSON).
 * @returns An error, or 200 with a CompassResultsResponse.
 */
export function POST(request: Request): Promise<Response> {
  return withCompass(request, 'other', parseCompassResults, async (context) => {
    const { data, userId, provider, startedAt } = context;
    // Sizes only, never text.
    const sizes = {
      callId: data.callId,
      lines: data.lines.length,
      chars: data.lines.reduce((total, line) => total + line.text.length, 0),
    };
    try {
      const { company, playbook } = await companyAndPlaybook(data.brief);
      const reply = await provider.results(
        resultsPrompt(data, company, playbook),
        COMPASS_RESULTS_SCHEMA,
        data.callId,
        AbortSignal.any([request.signal, AbortSignal.timeout(RESULTS_TIMEOUT_MS)]),
      );
      const ms = Math.round(performance.now() - startedAt);
      await recordCompassUsage(userId, reply.model, reply.usage);
      const results = readResultsReply(reply.text, data.practice, data.brief.meetingType);
      console.info('compass: results', {
        userId,
        ...sizes,
        model: reply.model,
        ms,
        usage: reply.usage,
        ok: results !== null,
      });
      if (!results) return compassError('retry_later', 'The results could not be read');
      const body: CompassResultsResponse = { results, usage: reply.usage, ms };
      return Response.json(body);
    } catch (error) {
      const code = compassFailure(error);
      console.warn('compass: results failed', {
        userId,
        ...sizes,
        code,
        ...compassFailureLog(error),
      });
      return compassError(code, 'The results could not be written');
    }
  });
}
