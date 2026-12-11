/**
 * Tests apps/web/src/core/updates/latest.ts (ADR-0186): the newest desktop versions are asked once per page from
 * /api/desktop/latest; only x.y.z versions are kept; any failure answers null for both systems.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetLatestDesktopVersions, latestDesktopVersions } from '@/core/updates/latest';

afterEach(() => forgetLatestDesktopVersions());

describe('latestDesktopVersions (browser side)', () => {
  it('asks once per page and keeps only plain versions', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ windows: '1.7.25', mac: '1.8.22<script>' }),
    ) as unknown as typeof fetch;
    expect(await latestDesktopVersions(fetchImpl)).toEqual({ windows: '1.7.25', mac: null });
    await latestDesktopVersions(fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('answers null for both after an error or a failed request', async () => {
    const failing = vi.fn(async () => new Response('', { status: 401 })) as unknown as typeof fetch;
    expect(await latestDesktopVersions(failing)).toEqual({ windows: null, mac: null });
    forgetLatestDesktopVersions();
    const offline = vi.fn(async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    expect(await latestDesktopVersions(offline)).toEqual({ windows: null, mac: null });
  });
});
