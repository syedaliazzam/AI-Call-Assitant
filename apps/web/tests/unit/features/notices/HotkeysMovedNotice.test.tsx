/**
 * Tests for apps/web/src/features/notices/HotkeysMovedNotice.tsx (ADR-0161): the notice shows once, to people with a
 * session from before the keys moved: in the desktop app only once it holds the new keys, in a browser at once; new
 * people never see it. It names the new Answer key, lists the changes, and is marked as seen by Got it.
 *
 * @vitest-environment happy-dom
 */
import { hotkeyAccelerator, type HotkeyStatus } from '@kite/shared';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform', () => ({
  getPlatform: () => ({
    kind: 'browser',
    hotkeyModifier: () => 'Ctrl+',
    checkHotkeys: () => Promise.resolve(null),
  }),
  isMacComputer: () => false,
}));
const { HOTKEYS_MOVED_AT, HotkeysMovedNotice, hotkeysNoticeDue } =
  await import('@/features/notices/HotkeysMovedNotice');

/** A session from before the change, and one from after it. */
const OLD = { createdAt: HOTKEYS_MOVED_AT - 1 };
const NEW = { createdAt: HOTKEYS_MOVED_AT + 1 };

/**
 * A desktop app's report with one Answer key.
 *
 * @param accelerator The key.
 * @returns The report.
 */
const holding = (accelerator: string): HotkeyStatus[] => [
  { action: 'answer', accelerator, registered: true },
];

describe('hotkeysNoticeDue (ADR-0161)', () => {
  const base = { seen: false, sessions: [OLD], desktop: false, held: null, mac: false };

  it('is due once, for people who used the earlier keys', () => {
    expect(hotkeysNoticeDue(base)).toBe(true);
    expect(hotkeysNoticeDue({ ...base, seen: true })).toBe(false);
    expect(hotkeysNoticeDue({ ...base, sessions: [NEW] })).toBe(false);
    expect(hotkeysNoticeDue({ ...base, sessions: [] })).toBe(false);
    expect(hotkeysNoticeDue({ ...base, sessions: null })).toBe(false);
  });

  it('waits in a desktop app until it holds the new keys', () => {
    const desktop = { ...base, desktop: true };
    expect(hotkeysNoticeDue(desktop)).toBe(false);
    expect(hotkeysNoticeDue({ ...desktop, held: holding('CommandOrControl+Enter') })).toBe(false);
    expect(hotkeysNoticeDue({ ...desktop, held: holding(hotkeyAccelerator('answer')) })).toBe(true);
    const mac = { ...desktop, mac: true, held: holding(hotkeyAccelerator('answer', true)) };
    expect(hotkeysNoticeDue(mac)).toBe(true);
  });
});

describe('HotkeysMovedNotice', () => {
  beforeEach(() => {
    localStorage.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('says what changed, and Got it ends it for good', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<HotkeysMovedNotice sessions={[OLD]} />));
    expect(container.textContent).toContain('Some shortcuts changed.');
    expect(container.textContent).toContain("Answer is now Ctrl+'");
    const answer = container.querySelector('[data-moved-row="answer"]')!;
    expect(answer.textContent).toBe("Answer: Ctrl+↵ → Ctrl+'");
    await act(async () => container.querySelector('button')!.click());
    expect(container.textContent).toBe('');
    await act(async () => root.unmount());
    const again = createRoot(container);
    await act(async () => again.render(<HotkeysMovedNotice sessions={[OLD]} />));
    expect(container.textContent).toBe('');
    await act(async () => again.unmount());
  });
});
