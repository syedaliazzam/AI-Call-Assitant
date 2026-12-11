/**
 * Tests apps/web/src/server/desktopLatest.ts and its route, app/api/desktop/latest/route.ts (ADR-0186): the newest
 * Windows and Mac versions are read from the updaters' own feeds (latest.yml, latest-mac.yml), only plain x.y.z
 * versions are accepted, an answer is reused for five minutes (a failure for one), and a feed that cannot be
 * reached in time or answers an error gives null for that system only. fetch is replaced; nothing goes to GitHub.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../../app/api/desktop/latest/route';
import {
  FAILED_TTL_MS,
  feedVersion,
  forgetLatestVersions,
  LATEST_TTL_MS,
  latestDesktopVersions,
} from '@/server/desktopLatest';
import { LATEST_YML_URL } from '@/server/desktopDownload';
import { MAC_LATEST_YML_URL } from '@/server/macRelease';

/** The fetch spy standing in for GitHub. */
const fetchMock = vi.fn<typeof fetch>();

/**
 * Answers each feed with its own text (or a failure).
 *
 * @param windows latest.yml's text, a status number, or an Error to throw.
 * @param mac     latest-mac.yml's text, a status number, or an Error to throw.
 */
function feeds(windows: string | number | Error, mac: string | number | Error): void {
  fetchMock.mockImplementation(async (input) => {
    const answer = String(input) === LATEST_YML_URL ? windows : mac;
    if (answer instanceof Error) throw answer;
    return typeof answer === 'number'
      ? new Response('nope', { status: answer })
      : new Response(answer, { status: 200 });
  });
}

beforeEach(() => {
  forgetLatestVersions();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  forgetLatestVersions();
});

describe('feedVersion', () => {
  it('reads the top-level version, quoted or not, and refuses anything else', () => {
    expect(feedVersion('version: 1.7.24\nfiles:\n  - url: x.exe\n')).toBe('1.7.24');
    expect(feedVersion("version: '1.8.21'\n")).toBe('1.8.21');
    expect(feedVersion('  version: 1.0.0\n')).toBeNull();
    expect(feedVersion('version: 1.8\n')).toBeNull();
    expect(feedVersion('version: <script>\n')).toBeNull();
    expect(feedVersion('')).toBeNull();
  });
});

describe('latestDesktopVersions', () => {
  it('reads both feeds from the release addresses', async () => {
    feeds('version: 1.7.25\n', 'version: 1.8.22\n');
    expect(await latestDesktopVersions(0)).toEqual({ windows: '1.7.25', mac: '1.8.22' });
    expect(fetchMock.mock.calls.map(([url]) => String(url)).sort()).toEqual(
      [LATEST_YML_URL, MAC_LATEST_YML_URL].sort(),
    );
  });

  it('reuses an answer for five minutes and a failure for one', async () => {
    feeds('version: 1.7.25\n', 500);
    expect(await latestDesktopVersions(0)).toEqual({ windows: '1.7.25', mac: null });
    feeds('version: 1.7.26\n', 'version: 1.8.22\n');
    expect(await latestDesktopVersions(FAILED_TTL_MS - 1)).toEqual({
      windows: '1.7.25',
      mac: null,
    });
    expect(await latestDesktopVersions(FAILED_TTL_MS)).toEqual({
      windows: '1.7.25',
      mac: '1.8.22',
    });
    expect(await latestDesktopVersions(LATEST_TTL_MS)).toEqual({
      windows: '1.7.26',
      mac: '1.8.22',
    });
  });

  it('answers null for a feed that cannot be reached (offline, timeout), never throwing', async () => {
    feeds(new DOMException('timed out', 'TimeoutError'), new TypeError('fetch failed'));
    expect(await latestDesktopVersions(0)).toEqual({ windows: null, mac: null });
  });
});

describe('GET /api/desktop/latest', () => {
  it('answers both versions, never cached by the browser or CDN', async () => {
    feeds('version: 1.7.25\n', 404);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ windows: '1.7.25', mac: null });
  });
});
