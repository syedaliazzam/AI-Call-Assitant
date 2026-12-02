/**
 * File: apps/web/app/api/compass/access/route.ts
 * Purpose: GET /api/compass/access (ADR-0164): whether this account may use Compass, and whether the server can
 *          answer. Never says why, and never anything about keys or lists.
 * Used by: src/core/compass/client.ts (fetchCompassAccess)
 * Depends on: src/server/auth.ts, src/server/compass/access.ts
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md
 */
import type { CompassAccessResponse } from '@kite/shared';
import { getCachedSession } from '@/server/auth';
import { compassAccess } from '@/server/compass/access';

/** Next.js route setting: per account, never cached. */
export const dynamic = 'force-dynamic';

/**
 * Handles GET /api/compass/access.
 *
 * @param request The incoming request.
 * @returns 401 when not signed in, otherwise 200 with a CompassAccessResponse.
 */
export async function GET(request: Request): Promise<Response> {
  const { session, setCookies } = await getCachedSession(request.headers);
  const body: CompassAccessResponse = session
    ? compassAccess(session.user)
    : { allowed: false, ready: false };
  const response = Response.json(body, { status: session ? 200 : 401 });
  for (const cookie of setCookies) response.headers.append('set-cookie', cookie);
  return response;
}
