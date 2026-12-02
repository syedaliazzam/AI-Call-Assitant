/**
 * File: apps/web/app/api/compass/draft/route.ts
 * Purpose: POST /api/compass/draft (ADR-0164): "Draft goals for me", from the meeting type, the goal, the template
 *          and the documents' summaries.
 * Used by: src/core/compass/client.ts (draftGoals)
 * Depends on: src/server/compass/*, @kite/shared (the reply's schema)
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md; architecture §7.2
 *
 * Logs sizes, timings and token counts only.
 */
import { COMPASS_DRAFT_SCHEMA, type CompassDraftResponse } from '@kite/shared';
import {
  companyAndPlaybook,
  compassError,
  compassFailure,
  compassFailureLog,
  withCompass,
} from '@/server/compass/http';
import { draftPrompt } from '@/server/compass/prompt';
import { recordCompassUsage } from '@/server/compass/usage';
import { parseCompassDraft, readDraftReply } from '@/server/compass/validate';

/** Next.js route setting: Node.js. */
export const runtime = 'nodejs';
/** Next.js route setting: never cached. */
export const dynamic = 'force-dynamic';
/** Vercel function limit in seconds. */
export const maxDuration = 60;

/** How long drafting may take, ms. */
const DRAFT_TIMEOUT_MS = 40_000;

/**
 * Handles POST /api/compass/draft.
 *
 * @param request The incoming request; body is a CompassDraftRequest (JSON).
 * @returns An error, or 200 with a CompassDraftResponse.
 */
export function POST(request: Request): Promise<Response> {
  return withCompass(request, 'other', parseCompassDraft, async (context) => {
    const { data, userId, provider, startedAt } = context;
    try {
      const { company, playbook } = await companyAndPlaybook({ meetingType: data.meetingType });
      const reply = await provider.draftGoals(
        draftPrompt(data, company, playbook),
        COMPASS_DRAFT_SCHEMA,
        AbortSignal.any([request.signal, AbortSignal.timeout(DRAFT_TIMEOUT_MS)]),
      );
      const ms = Math.round(performance.now() - startedAt);
      await recordCompassUsage(userId, reply.model, reply.usage);
      const draft = readDraftReply(reply.text);
      console.info('compass: draft', {
        userId,
        goals: draft?.goals.length ?? 0,
        ms,
        usage: reply.usage,
      });
      if (!draft) return compassError('retry_later', 'The draft could not be read');
      const body: CompassDraftResponse = { ...draft, usage: reply.usage, ms };
      return Response.json(body);
    } catch (error) {
      const code = compassFailure(error);
      console.warn('compass: draft failed', { userId, code, ...compassFailureLog(error) });
      return compassError(code, 'The goals could not be drafted');
    }
  });
}
