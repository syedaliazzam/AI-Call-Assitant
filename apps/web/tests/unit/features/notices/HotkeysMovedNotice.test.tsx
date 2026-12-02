/**
 * Tests for apps/web/src/features/notices/HotkeysMovedNotice.tsx (ADR-0174): the notice shows once (again for those who
 * saw ADR-0161's or ADR-0162's), to people with a session from before the keys moved: in the desktop app only once it
 * holds the new keys, in a browser at once; new people never see it. It lists only the two changes against ADR-0162's
 * keys, links to Settings → Hotkeys, and is marked as seen by Got it.
 *
 * @vitest-environment happy-dom
 */
import {
  hotkeyAccelerator,
  HOTKEYS_0161,
  HOTKEYS_0162,
  HOTKEYS_BEFORE_0161,
  type HotkeyStatus,
} from '@kite/shared';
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
 * A desktop app's report of its previous-answer and jump keys.
 *
 * @param prev The previous-answer key.
 * @param jump The jump-left key.
 * @returns The report.
 */
const holding = (prev: string, jump: string): HotkeyStatus[] => [
  { action: 'prev', accelerator: prev, registered: true },
  { action: 'overlay-spot-left', accelerator: jump, registered: true },
];

describe('hotkeysNoticeDue (ADR-0174)', () => {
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
    // Before ADR-0161, ADR-0161's, ADR-0162's, and today's keys.
    for (const keys of [HOTKEYS_BEFORE_0161, HOTKEYS_0161, HOTKEYS_0162]) {
      expect(
        hotkeysNoticeDue({ ...desktop, held: holding(keys.prev, keys['overlay-spot-left']) }),
      ).toBe(false);
    }
    const final = (mac: boolean) =>
      holding(hotkeyAccelerator('prev', mac), hotkeyAccelerator('overlay-spot-left', mac));
    expect(hotkeysNoticeDue({ ...desktop, held: final(false) })).toBe(true);
    expect(hotkeysNoticeDue({ ...desktop, mac: true, held: final(true) })).toBe(true);
  });
});

describe('HotkeysMovedNotice', () => {
  beforeEach(() => {
    localStorage.clear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('says what changed, and Got it ends it for good', async () => {
    // Having closed the earlier notices does not hide this one.
    localStorage.setItem('kite.hint.hotkeysMoved', 'seen');
    localStorage.setItem('kite.hint.hotkeysFinal', 'seen');
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<HotkeysMovedNotice sessions={[OLD]} />));
    expect(container.textContent).toContain('Some shortcuts changed.');
    expect(container.textContent).toContain('Answer is Ctrl+↵.');
    const rows = [...container.querySelectorAll('[data-moved-row]')].map((row) => row.textContent);
    expect(rows).toEqual([
      'Previous or next answer: Ctrl+Alt+,, Ctrl+Alt+. → Ctrl+Alt+←, Ctrl+Alt+→',
      'Move the overlay: Ctrl+Alt+Home, Ctrl+Alt+End, Ctrl+Alt+PgUp, Ctrl+Alt+PgDn → Ctrl+Shift+Arrows',
    ]);
    // The link opens Settings at its Hotkeys section.
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const buttons = [...container.querySelectorAll('button')];
    await act(async () =>
      buttons.find((button) => button.textContent === 'See all shortcuts in Settings')!.click(),
    );
    expect(String(open.mock.calls[0]![0])).toMatch(/\/settings#hotkeys$/);
    await act(async () => buttons.find((button) => button.textContent === 'Got it')!.click());
    expect(container.textContent).toBe('');
    await act(async () => root.unmount());
    const again = createRoot(container);
    await act(async () => again.render(<HotkeysMovedNotice sessions={[OLD]} />));
    expect(container.textContent).toBe('');
    await act(async () => again.unmount());
  });
});
