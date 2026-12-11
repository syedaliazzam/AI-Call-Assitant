/**
 * File: apps/web/src/core/updates/latest.ts
 * Purpose: ADR-0186: asks the server once per page for the newest published desktop versions
 *          (GET /api/desktop/latest), for the home panel's update notice. Any failure answers null for both
 *          systems, and the notice then shows nothing (it never blocks the app).
 * Used by: src/features/updates/useDesktopUpdate.ts
 * Depends on: @kite/shared (DesktopLatestVersions); fetch (same origin)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §10 (installation); ADR-0186
 */
import type { DesktopLatestVersions } from '@kite/shared';

/** The answer when nothing is known. */
const UNKNOWN: DesktopLatestVersions = { windows: null, mac: null };

/** The one question asked per page. */
let asked: Promise<DesktopLatestVersions> | null = null;

/**
 * A version string from the server, or null for anything that is not x.y.z.
 *
 * @param value What the server sent.
 * @returns The version or null.
 */
function version(value: unknown): string | null {
  return typeof value === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value) ? value : null;
}

/**
 * The newest published desktop versions, asked once per page.
 *
 * @param fetchImpl The fetch to use (tests pass their own).
 * @returns Both versions (null for unknown; both null after any failure).
 * Called from: src/features/updates/useDesktopUpdate.ts; tests
 */
export function latestDesktopVersions(
  fetchImpl: typeof fetch = fetch,
): Promise<DesktopLatestVersions> {
  asked ??= fetchImpl('/api/desktop/latest', { cache: 'no-store' })
    .then(async (response) => {
      if (!response.ok) return UNKNOWN;
      const body = (await response.json()) as Partial<Record<keyof DesktopLatestVersions, unknown>>;
      return { windows: version(body.windows), mac: version(body.mac) };
    })
    .catch(() => UNKNOWN);
  return asked;
}

/**
 * Forgets the answer, so the next call asks again.
 * Called from: tests only
 */
export function forgetLatestDesktopVersions(): void {
  asked = null;
}
