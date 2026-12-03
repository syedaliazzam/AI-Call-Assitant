/**
 * File: apps/web/app/api/compass/plan/route.ts
 * Purpose: POST /api/compass/plan (ADR-0170): the planner writes a session's plan from its playbook, documents,
 *          details and earlier calls; ADR-0176: or (`edit`) changes a plan the way the user asks ("Fix it for me").
 *          The device checks every line of it before it is used.
 * Used by: src/core/compass/client.ts (requestPlan)
 * Depends on: src/server/compass/*, @kite/shared (the reply's schema)
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md, ADR-0176; architecture §7.2
 *
 * Logs sizes, timings and token counts only.
 */
import { COMPASS_PLAN_SCHEMA, type CompassPlanResponse } from '@kite/shared';
import {
  companyAndPlaybook,
  compassError,
  compassFailure,
  compassFailureLog,
  withCompass,
} from '@/server/compass/http';
import { planEditPrompt, planPrompt } from '@/server/compass/prompt';
import { recordCompassUsage } from '@/server/compass/usage';
import { parseCompassPlan, readPlanReply } from '@/server/compass/validate';

/** Next.js route setting: Node.js. */
export const runtime = 'nodejs';
/** Next.js route setting: never cached. */
export const dynamic = 'force-dynamic';
/** Vercel function limit in seconds. */
export const maxDuration = 60;

/** How long planning may take, ms. */
const PLAN_TIMEOUT_MS = 45_000;

/**
 * Handles POST /api/compass/plan.
 *
 * @param request The incoming request; body is a CompassPlanRequest (JSON).
 * @returns An error, or 200 with a CompassPlanResponse.
 */
export function POST(request: Request): Promise<Response> {
  return withCompass(request, 'other', parseCompassPlan, async (context) => {
    const { data, userId, provider, startedAt } = context;
    // Sizes only, never text.
    const sizes = {
      documents: data.documents.length,
      chars: data.documents.reduce((total, document) => total + document.text.length, 0),
      open: data.memory.open.length,
      // ADR-0176: "Fix it for me" (never its words).
      edit: data.edit !== undefined,
    };
    try {
      const { company, playbook } = await companyAndPlaybook(data);
      const reply = await provider.plan(
        (data.edit ? planEditPrompt : planPrompt)(data, company, playbook),
        COMPASS_PLAN_SCHEMA,
        AbortSignal.any([request.signal, AbortSignal.timeout(PLAN_TIMEOUT_MS)]),
      );
      const ms = Math.round(performance.now() - startedAt);
      await recordCompassUsage(userId, reply.model, reply.usage);
      const plan = readPlanReply(reply.text);
      console.info('compass: plan', {
        userId,
        ...sizes,
        goals: plan?.goals.length ?? 0,
        points: plan?.talkingPoints.length ?? 0,
        ms,
        usage: reply.usage,
      });
      if (!plan) return compassError('retry_later', 'The plan could not be read');
      const body: CompassPlanResponse = { plan, usage: reply.usage, ms };
      return Response.json(body);
    } catch (error) {
      const code = compassFailure(error);
      console.warn('compass: plan failed', { userId, ...sizes, code, ...compassFailureLog(error) });
      return compassError(code, 'The plan could not be made');
    }
  });
}
