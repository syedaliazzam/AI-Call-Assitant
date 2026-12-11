/**
 * File: apps/web/src/server/desktopLatest.ts
 * Purpose: ADR-0186: the newest published desktop version for each system, read from the updater's own files in
 *          the public releases repository: latest.yml of the newest release (Windows) and latest-mac.yml of the
 *          mac-latest release (Mac). The home panel compares it with the running app's version, so an app too old
 *          to report its own update state (before Windows 1.7.25 / Mac 1.8.22) still learns it is behind and how
 *          to update. Each answer is kept for five minutes (a failed read for one), with a five-second timeout;
 *          a system whose file cannot be read answers null, and the notice then shows nothing.
 * Used by: app/api/desktop/latest/route.ts
 * Depends on: @kite/shared (DesktopLatestVersions); fetch (the releases repository is public, so no token)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §10 (installation); ADR-0186, ADR-0028, ADR-0109
 */
import 'server-only';
import type { DesktopLatestVersions } from '@kite/shared';
import { LATEST_YML_URL } from './desktopDownload';
import { MAC_LATEST_YML_URL } from './macRelease';

/** How long a version read from a feed is reused, ms (five minutes: one read serves every panel meanwhile). */
export const LATEST_TTL_MS = 5 * 60_000;

/** How long a failed read is remembered before GitHub is asked again, ms. */
export const FAILED_TTL_MS = 60_000;

/** How long to wait for GitHub before answering null for that system, ms. */
const FETCH_TIMEOUT_MS = 5_000;

/** The feed of each system (the same files the installed apps read). */
const FEEDS: Readonly<Record<keyof DesktopLatestVersions, string>> = {
  windows: LATEST_YML_URL,
  mac: MAC_LATEST_YML_URL,
};

/** The last answer per system and until when it is reused (Date.now() time). */
const cached = new Map<keyof DesktopLatestVersions, { version: string | null; until: number }>();

/**
 * The version in an updater feed file: its top-level `version:` line (electron-builder writes
 * `version: 1.7.24`, sometimes quoted). Only plain x.y.z numbers are accepted.
 *
 * @param yml The file's text.
 * @returns The version, or null when there is none or it is not x.y.z.
 * Called from: readVersion(); tests
 */
export function feedVersion(yml: string): string | null {
  const match = /^version:[ \t]*['"]?(\d{1,4}\.\d{1,4}\.\d{1,4})['"]?[ \t]*$/m.exec(yml);
  return match ? match[1]! : null;
}

/**
 * Reads one system's feed now.
 *
 * @param os The system.
 * @returns Its newest version, or null when GitHub did not answer in time, answered with an error or sent a
 *          file without a readable version.
 * Called from: latestDesktopVersions()
 */
async function readVersion(os: keyof DesktopLatestVersions): Promise<string | null> {
  try {
    const response = await fetch(FEEDS[os], {
      // GitHub answers with a redirect to the release's own copy; follow it.
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn('desktop latest: feed answered', { os, status: response.status });
      return null;
    }
    return feedVersion(await response.text());
  } catch (error) {
    // Offline, DNS, timeout: the name only, never a body.
    console.warn('desktop latest: feed unreachable', {
      os,
      error: error instanceof Error ? error.name : 'error',
    });
    return null;
  }
}

/**
 * ADR-0186: the newest published desktop version for Windows and Mac. Never throws.
 *
 * @param now The current time (Date.now()); tests pass their own.
 * @returns Both versions (null for a system whose feed cannot be read now).
 * Called from: GET in app/api/desktop/latest/route.ts
 */
export async function latestDesktopVersions(
  now: number = Date.now(),
): Promise<DesktopLatestVersions> {
  const read = async (os: keyof DesktopLatestVersions) => {
    const hit = cached.get(os);
    if (hit && now < hit.until) return hit.version;
    const version = await readVersion(os);
    cached.set(os, { version, until: now + (version ? LATEST_TTL_MS : FAILED_TTL_MS) });
    return version;
  };
  const [windows, mac] = await Promise.all([read('windows'), read('mac')]);
  return { windows, mac };
}

/**
 * Forgets every answer, so the next call reads the feeds again.
 * Called from: tests only
 */
export function forgetLatestVersions(): void {
  cached.clear();
}
