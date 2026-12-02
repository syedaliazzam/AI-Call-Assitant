/**
 * File: apps/web/app/api/compass/templates/route.ts
 * Purpose: GET /api/compass/templates (ADR-0167): the company's Compass templates, for the session setup. An
 *          account that may not use Compass gets an empty list, as does a database without the tables.
 * Used by: src/core/compass/client.ts (fetchCompanyTemplates)
 * Depends on: src/server/auth.ts (getCachedSession), src/server/compass/{access,company}.ts
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
import type { CompassErrorBody, CompassTemplatesResponse } from '@kite/shared';
import { getCachedSession } from '@/server/auth';
import { compassAccess } from '@/server/compass/access';
import { listCompanyTemplates } from '@/server/compass/company';

/** Next.js route setting: an admin's change must show, so never cache this. */
export const dynamic = 'force-dynamic';

/**
 * Handles GET /api/compass/templates.
 *
 * @param request The incoming request.
 * @returns 401 when not signed in, otherwise 200 with a CompassTemplatesResponse.
 */
export async function GET(request: Request): Promise<Response> {
  const { session, setCookies } = await getCachedSession(request.headers);
  let response: Response;
  if (!session || session.user.mustChangePassword) {
    const body: CompassErrorBody = { code: 'unauthorized', message: 'Sign in required' };
    response = Response.json(body, { status: 401 });
  } else {
    const body: CompassTemplatesResponse = {
      templates: compassAccess(session.user).allowed ? await listCompanyTemplates() : [],
    };
    response = Response.json(body);
  }
  for (const cookie of setCookies) response.headers.append('set-cookie', cookie);
  return response;
}
