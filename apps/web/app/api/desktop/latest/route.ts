/**
 * File: apps/web/app/api/desktop/latest/route.ts
 * Purpose: ADR-0186: GET /api/desktop/latest answers { windows, mac }: the newest published desktop version for
 *          each system, so the desktop home panel can tell an older app that it is behind and how to update.
 *          Signed-in only (proxy.ts). Thin: the work is in src/server/desktopLatest.ts.
 * Used by: src/core/updates/latest.ts (the browser side)
 * Depends on: src/server/desktopLatest.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §10 (installation); ADR-0186
 */
import { latestDesktopVersions } from '@/server/desktopLatest';

/** Next.js route setting: Node.js (a plain fetch to GitHub). */
export const runtime = 'nodejs';
/** Next.js route setting: never pre-rendered at build time (a release changes the answer after a deploy). */
export const dynamic = 'force-dynamic';

/**
 * Handles GET /api/desktop/latest.
 *
 * @returns 200 { windows, mac } (never an error: null for a system whose feed cannot be read). Not cached by
 *          browsers or the CDN: the server keeps each answer for five minutes itself.
 */
export async function GET(): Promise<Response> {
  const versions = await latestDesktopVersions();
  return Response.json(versions, { headers: { 'cache-control': 'no-store' } });
}
