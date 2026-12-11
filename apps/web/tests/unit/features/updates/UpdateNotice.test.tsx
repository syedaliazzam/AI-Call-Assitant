/**
 * Tests apps/web/src/features/updates/UpdateNotice.tsx and useDesktopUpdate.ts (ADR-0186), rendered in happy-dom
 * with a fake desktop bridge: a new app's ready update offers Restart to update, which is disabled with "Finish
 * your call first" while the app says a call is live and enabled again when it ends (the app pushes the change);
 * the ⋮ menu's Check for updates shows "You're up to date"; an older app that is behind gets the steps and a
 * download link; nothing shows in the browser.
 *
 * @vitest-environment happy-dom
 */
import type { DesktopUpdateState, KiteDesktopApi } from '@kite/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetLatestDesktopVersions } from '@/core/updates/latest';
import { UpdateNotice } from '@/features/updates/UpdateNotice';
import { requestUpdateCheck } from '@/features/updates/useDesktopUpdate';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  forgetLatestDesktopVersions();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (window as { kiteDesktop?: KiteDesktopApi }).kiteDesktop;
  vi.unstubAllGlobals();
});

/**
 * A new app's bridge with a fake updater.
 *
 * @param first The state it reports first.
 * @returns The bridge's spies and a way to push a new state.
 */
function newApp(first: DesktopUpdateState) {
  let listener: ((state: DesktopUpdateState) => void) | null = null;
  const bridge = {
    version: first.running,
    os: 'windows' as const,
    getUpdateState: vi.fn(async () => first),
    onUpdateState: vi.fn((handler: (state: DesktopUpdateState) => void) => {
      listener = handler;
      return () => {
        listener = null;
      };
    }),
    checkForUpdates: vi.fn(async () => ({ ...first, phase: 'up-to-date' as const })),
    restartToUpdate: vi.fn(async () => 'installing' as const),
  };
  (window as { kiteDesktop?: unknown }).kiteDesktop = bridge;
  return { bridge, push: (state: DesktopUpdateState) => act(() => listener?.(state)) };
}

/** Renders the notice and lets its first effects and promises run. */
async function render() {
  await act(async () => {
    root.render(<UpdateNotice />);
  });
  await act(async () => undefined);
}

/**
 * The Restart to update button.
 *
 * @returns The button, or undefined.
 */
const restartButton = () =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === 'Restart to update');

const ready: DesktopUpdateState = {
  phase: 'ready',
  running: '1.7.25',
  version: '1.7.26',
  percent: null,
  error: null,
  busy: 'call',
};

describe('UpdateNotice: a new desktop app', () => {
  it('disables Restart to update during a call, enables it when the call ends, and restarts', async () => {
    const { bridge, push } = newApp(ready);
    await render();
    expect(host.textContent).toContain('Update ready (version 1.7.26).');
    expect(host.textContent).toContain('Finish your call first');
    expect(restartButton()!.disabled).toBe(true);
    push({ ...ready, busy: null });
    expect(restartButton()!.disabled).toBe(false);
    await act(async () => restartButton()!.click());
    expect(bridge.restartToUpdate).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Restarting…');
  });

  it('shows the download progress', async () => {
    newApp({ ...ready, phase: 'downloading', percent: 42, busy: null });
    await render();
    expect(host.textContent).toContain('Downloading update 1.7.26 · 42%');
    expect(host.querySelector('[role="progressbar"]')!.getAttribute('aria-valuenow')).toBe('42');
  });

  it('Check for updates (the ⋮ menu) shows "You’re up to date" with the version', async () => {
    const { bridge } = newApp({ ...ready, phase: 'idle', version: null, busy: null });
    await render();
    expect(host.textContent).toBe('');
    await act(async () => requestUpdateCheck());
    expect(bridge.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('You’re up to date (version 1.7.25).');
  });
});

describe('UpdateNotice: an older desktop app and the browser', () => {
  it('an older Windows app that is behind gets the tray steps and the download link', async () => {
    (window as { kiteDesktop?: unknown }).kiteDesktop = { version: '1.7.21', os: 'windows' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ windows: '1.7.25', mac: '1.8.22' })),
    );
    await render();
    expect(host.textContent).toContain('Paramount AI 1.7.25 is available');
    expect(host.textContent).toContain('(you have 1.7.21)');
    expect(host.textContent).toContain('choose Quit Paramount AI');
    expect(host.querySelector('a')!.getAttribute('href')).toMatch(/\/download\/windows$/);
    // Later hides it for this window.
    const later = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Later')!;
    await act(async () => later.click());
    expect(host.textContent).toBe('');
  });

  it('shows nothing in the browser (no bridge) and asks no server', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await render();
    expect(host.textContent).toBe('');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
