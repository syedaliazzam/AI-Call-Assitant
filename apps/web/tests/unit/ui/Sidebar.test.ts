/**
 * Tests for apps/web/src/ui/Sidebar.tsx, runtimeLabel():
 * the footer says "Browser" without the desktop bridge and "Desktop app vX.Y.Z" inside the
 * desktop app (ADR-0186: the full shell version, so 1.7.21 and 1.7.25 can be told apart).
 */
import { describe, expect, it, vi } from 'vitest';
import { runtimeLabel } from '@/ui/Sidebar';

describe('runtimeLabel', () => {
  it('says "Browser" without the desktop bridge (and on the server)', () => {
    expect(runtimeLabel()).toBe('Browser');
    vi.stubGlobal('window', {});
    expect(runtimeLabel()).toBe('Browser');
  });

  it('says "Desktop app vX.Y.Z" inside the desktop app, with the full version', () => {
    vi.stubGlobal('window', { kiteDesktop: { version: '1.7.25', os: 'windows' } });
    expect(runtimeLabel()).toBe('Desktop app v1.7.25');
  });
});
