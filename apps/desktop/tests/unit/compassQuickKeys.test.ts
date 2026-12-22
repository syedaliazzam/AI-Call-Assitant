/**
 * Tests for the Compass quick-question keys in apps/desktop/src/hotkeys.ts (ADR-0201), with Electron's globalShortcut
 * and ipcMain faked: Ctrl+1 to Ctrl+5 (⌘1 to ⌘5) are held only while the overlay's page asks, a call's keys are on
 * and the overlay is shown; they are released when the panel gives them up, the overlay hides, the call ends and the
 * app quits, and the page's request never outlives the call; each key sends its own number; check() never takes
 * them; the IPC channel answers only the Kite page and logs counts only.
 */
import { COMPASS_QUICK_HOTKEYS, DEFAULT_GLOBAL_HOTKEYS } from '@kite/shared';
import { describe, expect, it, vi } from 'vitest';
import { COMPASS_QUICK_KEYS_CHANNEL, SET_HOTKEYS_CHANNEL } from '../../src/channels';
import { createHotkeys, installHotkeys } from '../../src/hotkeys';

/** The Kite origin used in these tests. */
const ORIGIN = 'https://kite-call-assistant.vercel.app';

/**
 * A fake globalShortcut: records what is held and lets the test press a key.
 *
 * @param taken Accelerators another app already holds (register returns false).
 * @returns The fake, what is held now, and press().
 */
function fakeGlobalShortcut(taken: string[] = []) {
  const held = new Map<string, () => void>();
  const globalShortcut = {
    register: vi.fn((accelerator: string, callback: () => void) => {
      if (taken.includes(accelerator)) return false;
      held.set(accelerator, callback);
      return true;
    }),
    unregister: vi.fn((accelerator: string) => {
      held.delete(accelerator);
    }),
  };
  return { globalShortcut, held, press: (accelerator: string) => held.get(accelerator)?.() };
}

/**
 * Which of the five quick keys are held now.
 *
 * @param held What the fake holds.
 * @returns The quick keys among them, in order.
 */
const quickKeysIn = (held: Map<string, () => void>) =>
  COMPASS_QUICK_HOTKEYS.filter((accelerator) => held.has(accelerator));

/**
 * A controller with a recorder for quick-question presses.
 *
 * @param taken Accelerators another app already holds.
 * @returns The controller, the fake and the recorder.
 */
function setup(taken: string[] = []) {
  const fake = fakeGlobalShortcut(taken);
  const quick = vi.fn();
  const hotkeys = createHotkeys(fake.globalShortcut, vi.fn(), undefined, undefined, false, quick);
  return { ...fake, quick, hotkeys };
}

describe('the Compass quick-question keys (ADR-0201)', () => {
  it('are Ctrl+1 to Ctrl+5 (⌘ on a Mac), none of them one of the call keys', () => {
    expect(COMPASS_QUICK_HOTKEYS).toEqual([
      'CommandOrControl+1',
      'CommandOrControl+2',
      'CommandOrControl+3',
      'CommandOrControl+4',
      'CommandOrControl+5',
    ]);
    const callKeys = Object.values(DEFAULT_GLOBAL_HOTKEYS);
    for (const accelerator of COMPASS_QUICK_HOTKEYS) expect(callKeys).not.toContain(accelerator);
  });

  it('are held only while asked for, a call is on and the overlay is shown', () => {
    const { held, hotkeys } = setup();
    // Asked for, but no call and no overlay yet.
    expect(hotkeys.setCompassQuick(true)).toBeNull();
    expect(quickKeysIn(held)).toEqual([]);
    hotkeys.enable();
    // A call, but the overlay is not shown.
    expect(quickKeysIn(held)).toEqual([]);
    hotkeys.setOverlayShown(true);
    // All three: held. (The page asked before the call's keys were on; the request was kept.)
    expect(quickKeysIn(held)).toEqual([...COMPASS_QUICK_HOTKEYS]);
    expect(hotkeys.compassQuickHeld()).toEqual([...COMPASS_QUICK_HOTKEYS]);
  });

  it('never holds them in a call with the overlay shown when the panel has not asked', () => {
    const { held, hotkeys } = setup();
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    expect(quickKeysIn(held)).toEqual([]);
  });

  it('sends each key its own question number', () => {
    const { press, quick, hotkeys } = setup();
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    expect(hotkeys.setCompassQuick(true)).toBe(true);
    for (const accelerator of COMPASS_QUICK_HOTKEYS) press(accelerator);
    expect(quick.mock.calls).toEqual([[1], [2], [3], [4], [5]]);
  });

  it('releases them when the panel gives them up (closed, or Compass not usable)', () => {
    const { held, hotkeys, globalShortcut } = setup();
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    hotkeys.setCompassQuick(true);
    expect(hotkeys.setCompassQuick(false)).toBeNull();
    expect(quickKeysIn(held)).toEqual([]);
    for (const accelerator of COMPASS_QUICK_HOTKEYS) {
      expect(globalShortcut.unregister).toHaveBeenCalledWith(accelerator);
    }
    // The call's own keys are untouched.
    expect(held.has(DEFAULT_GLOBAL_HOTKEYS.answer)).toBe(true);
  });

  it('releases them when the overlay hides, and holds them again when it comes back', () => {
    const { held, hotkeys } = setup();
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    hotkeys.setCompassQuick(true);
    hotkeys.setOverlayShown(false);
    expect(quickKeysIn(held)).toEqual([]);
    hotkeys.setOverlayShown(true);
    expect(quickKeysIn(held)).toEqual([...COMPASS_QUICK_HOTKEYS]);
  });

  it('releases them when the overlay closes (main.ts: not shown, and the request withdrawn)', () => {
    const { held, hotkeys } = setup();
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    hotkeys.setCompassQuick(true);
    hotkeys.setOverlayShown(false);
    hotkeys.setCompassQuick(false);
    // A new overlay shown in the same call holds nothing until its panel asks.
    hotkeys.setOverlayShown(true);
    expect(quickKeysIn(held)).toEqual([]);
  });

  it('releases them when the call ends, and the next call holds nothing until the panel asks again', () => {
    const { held, hotkeys } = setup();
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    hotkeys.setCompassQuick(true);
    hotkeys.disable();
    expect(quickKeysIn(held)).toEqual([]);
    expect(hotkeys.compassQuickHeld()).toEqual([]);
    hotkeys.enable();
    expect(quickKeysIn(held)).toEqual([]);
    hotkeys.setCompassQuick(true);
    expect(quickKeysIn(held)).toEqual([...COMPASS_QUICK_HOTKEYS]);
  });

  it('releases them when the app quits', () => {
    const { held, hotkeys } = setup();
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    hotkeys.setCompassQuick(true);
    hotkeys.releaseAll();
    expect(held.size).toBe(0);
  });

  it('keeps them through a rebuild of the call keys (collapse and back), without holding them twice', () => {
    const { held, hotkeys, globalShortcut } = setup();
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    hotkeys.setCompassQuick(true);
    hotkeys.setConflictKeysActive(false);
    hotkeys.setConflictKeysActive(true);
    expect(quickKeysIn(held)).toEqual([...COMPASS_QUICK_HOTKEYS]);
    hotkeys.setCompassQuick(true);
    const registrations = globalShortcut.register.mock.calls.filter(([accelerator]) =>
      (COMPASS_QUICK_HOTKEYS as readonly string[]).includes(accelerator),
    );
    // Held at the start and again after each of the two rebuilds (each releases them first): never twice at a time.
    expect(registrations).toHaveLength(COMPASS_QUICK_HOTKEYS.length * 3);
    const quickReleases = globalShortcut.unregister.mock.calls.filter(([accelerator]) =>
      (COMPASS_QUICK_HOTKEYS as readonly string[]).includes(accelerator),
    );
    expect(quickReleases).toHaveLength(COMPASS_QUICK_HOTKEYS.length * 2);
  });

  it('says false when another app holds one of them, and holds the rest', () => {
    const { held, hotkeys } = setup(['CommandOrControl+3']);
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    expect(hotkeys.setCompassQuick(true)).toBe(false);
    expect(quickKeysIn(held)).toEqual([
      'CommandOrControl+1',
      'CommandOrControl+2',
      'CommandOrControl+4',
      'CommandOrControl+5',
    ]);
  });

  it('are never taken by check() outside a call, even when the panel asked', () => {
    const { hotkeys, globalShortcut } = setup();
    hotkeys.setOverlayShown(true);
    hotkeys.setCompassQuick(true);
    hotkeys.check();
    const quickRegistrations = globalShortcut.register.mock.calls.filter(([accelerator]) =>
      (COMPASS_QUICK_HOTKEYS as readonly string[]).includes(accelerator),
    );
    expect(quickRegistrations).toEqual([]);
  });

  it('are never held without a way to carry out a press', () => {
    const fake = fakeGlobalShortcut();
    const hotkeys = createHotkeys(fake.globalShortcut, vi.fn());
    hotkeys.enable();
    hotkeys.setOverlayShown(true);
    expect(hotkeys.setCompassQuick(true)).toBeNull();
    expect(quickKeysIn(fake.held)).toEqual([]);
  });
});

describe('installHotkeys: the Compass quick-question keys channel (ADR-0201)', () => {
  /**
   * Installs the hotkeys with faked Electron objects.
   *
   * @returns The handlers by channel, the fake, the press recorder, the log and the controller.
   */
  function install() {
    const fake = fakeGlobalShortcut();
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const ipcMain = { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) };
    const sendCompassQuick = vi.fn();
    const log = vi.fn();
    const controller = installHotkeys({
      globalShortcut: fake.globalShortcut,
      ipcMain,
      sendToPage: vi.fn(),
      allowedOrigin: ORIGIN,
      sendCompassQuick,
      log,
    });
    return { handlers, ...fake, sendCompassQuick, log, controller };
  }
  const page = { senderFrame: { url: `${ORIGIN}/compact/s1`, parent: null } };

  it('holds the keys for the overlay page during a call, sends presses on, logs counts only', () => {
    const { handlers, held, press, sendCompassQuick, log, controller } = install();
    controller.setOverlayShown(true);
    handlers.get(SET_HOTKEYS_CHANNEL)!(page, true);
    expect(handlers.get(COMPASS_QUICK_KEYS_CHANNEL)!(page, true)).toBe(true);
    expect(quickKeysIn(held)).toEqual([...COMPASS_QUICK_HOTKEYS]);
    press('CommandOrControl+4');
    expect(sendCompassQuick).toHaveBeenCalledExactlyOnceWith(4);
    expect(log).toHaveBeenCalledWith('compass-quick-keys', { asked: true, held: 5 });
    // End: the call page turns the call's keys off, and the quick keys go with them.
    handlers.get(SET_HOTKEYS_CHANNEL)!(page, false);
    expect(quickKeysIn(held)).toEqual([]);
  });

  it('releases the keys when the asking page reloads or ends (its clean-up never runs then)', () => {
    const { handlers, held, controller } = install();
    const listeners = new Map<string, (() => void)[]>();
    const sender = {
      on: vi.fn((name: string, listener: () => void) => {
        listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      }),
    };
    const asking = { ...page, sender };
    controller.setOverlayShown(true);
    handlers.get(SET_HOTKEYS_CHANNEL)!(page, true);
    handlers.get(COMPASS_QUICK_KEYS_CHANNEL)!(asking, true);
    expect(quickKeysIn(held)).toEqual([...COMPASS_QUICK_HOTKEYS]);
    // Asking again does not add more listeners.
    handlers.get(COMPASS_QUICK_KEYS_CHANNEL)!(asking, true);
    expect(sender.on).toHaveBeenCalledTimes(2);
    listeners.get('did-navigate')![0]!();
    expect(quickKeysIn(held)).toEqual([]);
    // The reloaded page shows the panel again and asks again.
    handlers.get(COMPASS_QUICK_KEYS_CHANNEL)!(asking, true);
    expect(quickKeysIn(held)).toEqual([...COMPASS_QUICK_HOTKEYS]);
    listeners.get('destroyed')![0]!();
    expect(quickKeysIn(held)).toEqual([]);
  });

  it('takes only a true as asking, and refuses any other page', () => {
    const { handlers, held, controller } = install();
    controller.setOverlayShown(true);
    handlers.get(SET_HOTKEYS_CHANNEL)!(page, true);
    expect(handlers.get(COMPASS_QUICK_KEYS_CHANNEL)!(page, 'yes')).toBeNull();
    expect(quickKeysIn(held)).toEqual([]);
    const other = { senderFrame: { url: 'https://evil.example/', parent: null } };
    expect(() => handlers.get(COMPASS_QUICK_KEYS_CHANNEL)!(other, true)).toThrow();
    expect(quickKeysIn(held)).toEqual([]);
  });
});
