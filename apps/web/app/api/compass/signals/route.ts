/**
 * File: apps/web/app/api/compass/signals/route.ts
 * Purpose: POST /api/compass/signals (ADR-0173): a finished call's learning signals (counts only). No provider is
 *          used, and it is not counted as a Compass run.
 * Used by: src/core/compass/client.ts (sendSignals)
 * Depends on: src/server/auth.ts, src/server/requestBody.ts, src/server/compass/{access,http,signals,validate}.ts
 * Architecture: docs/decisions/ADR-0173-compass-v2-fixes.md
 */
import { getCachedSession } from '@/server/auth';
import { compassAccess } from '@/server/compass/access';
import { compassError } from '@/server/compass/http';
import { recordSignals } from '@/server/compass/signals';
import { parseCompassSignals } from '@/server/compass/validate';
import { readRequestText } from '@/server/requestBody';

/** Next.js route setting: never cached. */
export const dynamic = 'force-dynamic';

/** The largest body accepted: 200 counters. */
const MAX_BYTES = 64 * 1024;

/**
 * Handles POST /api/compass/signals.
 *
 * @param request The incoming request; body is a CompassSignalsRequest (JSON).
 * @returns 401, 403 (not allowed), 400, or 200 with whether the counts were kept.
 */
export async function POST(request: Request): Promise<Response> {
  const { session, setCookies } = await getCachedSession(request.headers);
  const respond = async (): Promise<Response> => {
    const user = session?.user;
    if (!user || user.mustChangePassword) return compassError('unauthorized', 'Sign in required');
    if (!compassAccess(user).allowed) {
      return compassError('disabled', 'Compass is off for this account');
    }
    const body = await readRequestText(request, MAX_BYTES);
    if (!body.ok) return compassError('bad_request', 'The body could not be read');
    let json: unknown;
    try {
      json = JSON.parse(body.text);
    } catch {
      return compassError('bad_request', 'Body must be JSON');
    }
    const parsed = parseCompassSignals(json);
    if (!parsed.ok) return compassError('bad_request', parsed.message);
    return Response.json({ kept: await recordSignals(parsed.data) });
  };
  const response = await respond();
  for (const cookie of setCookies) response.headers.append('set-cookie', cookie);
  return response;
}
