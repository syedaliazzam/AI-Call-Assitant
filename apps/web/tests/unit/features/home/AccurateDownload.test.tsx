/**
 * Tests apps/web/src/features/home/AccurateDownload.tsx (ADR-0184): with cloud transcription the 661 MB
 * card never shows (its status is not even asked for); without it the card shows with copy that does
 * not promise cloud transcription; Hide is remembered on this computer, so the card stays away on the
 * next load; the transcription setting Off hides it too. Rendered in happy-dom.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The fake engine's status calls. */
const status = vi.fn(async () => ({
  state: 'not-downloaded' as const,
  receivedBytes: 0,
  totalBytes: 661_000_000,
}));

vi.mock('@/platform', () => {
  // One object, as the real getPlatform() returns: the card's effect depends on the engine.
  const platform = {
    accurate: { status, download: vi.fn(), cancel: vi.fn(), remove: vi.fn() },
    shellLog: vi.fn(),
  };
  return { getPlatform: () => platform };
});

const { AccurateDownload } = await import('@/features/home/AccurateDownload');

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  status.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/**
 * Renders the card and lets its status request finish.
 *
 * @param cloudStt Whether calls use cloud transcription.
 */
async function show(cloudStt: boolean): Promise<void> {
  await act(async () => {
    root.render(<AccurateDownload cloudStt={cloudStt} />);
  });
}

describe('AccurateDownload (ADR-0184)', () => {
  it('never shows with cloud transcription, and does not ask for the status', async () => {
    await show(true);
    expect(host.textContent).toBe('');
    expect(status).not.toHaveBeenCalled();
  });

  it('shows without cloud transcription, without promising cloud transcription', async () => {
    await show(false);
    expect(host.textContent).toContain('Optional Accurate transcription (661 MB)');
    expect(host.textContent).toContain('Download Accurate transcription (661 MB)');
    expect(host.textContent).not.toContain('Cloud transcription works immediately');
  });

  it('remembers Hide: the card is gone and stays gone on the next load', async () => {
    await show(false);
    const hide = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Hide')!;
    act(() => hide.click());
    expect(host.textContent).toBe('');
    expect(localStorage.getItem('kite.hint.accurateDownload')).toBe('seen');

    // The next load (a new mount).
    act(() => root.unmount());
    root = createRoot(host);
    status.mockClear();
    await show(false);
    expect(host.textContent).toBe('');
    expect(status).not.toHaveBeenCalled();
  });

  it('stays away when the transcription setting is Off', async () => {
    localStorage.setItem('kite.accurateTranscription', 'off');
    await show(false);
    expect(host.textContent).toBe('');
  });
});
