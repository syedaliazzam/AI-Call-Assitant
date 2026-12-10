/**
 * Tests for apps/desktop/src/hotkeys.ts, with Electron's globalShortcut and ipcMain faked:
 * createHotkeys() registers the §7.3 defaults, forwards a press to the page as its action,
 * reports a shortcut another app holds as not registered, releases only what it registered,
 * and re-enabling does not register twice; isKiteSender() accepts only the Kite page's main
 * frame; installHotkeys() turns the shortcuts on and off over IPC for the Kite page, refuses
 * any other sender, and logs only the taken accelerators; overlay shortcuts go to the shell,
 * and check() finds conflicts without keeping anything. 1.6.4 (ADR-0082): the screenshot and voice
 * question, Clear answers, Clear transcript, previous / next answer and the zoom keys are held during a
 * call and released at End; setChatSend() only reports Ctrl+Alt+Enter; Escape is held only while a voice
 * question listens during a call (setVoiceCancel and its IPC channel). ADR-0139 (Mac 1.8.3): with the Mac keys,
 * installHotkeys() holds ⌘ keys only, and on a Mac nothing at all outside a call (Ask AI joins the call's keys):
 * registered when the call starts, every key released when it ends or the app quits; Windows is unchanged. ADR-0166:
 * the Transcript key is held only during a call while the page asks (Compass), retried when taken, and reported as
 * held by check().
 */
import {
  ASK_KITE_HOTKEY,
  askKiteHeldOutsideCalls,
  DEFAULT_GLOBAL_HOTKEYS,
  FOCUSED_HOTKEYS,
  LEGACY_CONFLICT_HOTKEYS,
  globalHotkeys,
  SCREENSHOT_SEND_HOTKEY,
  TRANSCRIPT_HOTKEY,
  VOICE_CANCEL_HOTKEY,
  hotkeyAccelerator,
  type HotkeyStatus,
} from '@kite/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_HOTKEYS_CHANNEL,
  COMPASS_HOTKEY_CHANNEL,
  HOTKEY_CHANNEL,
  SET_HOTKEYS_CHANNEL,
  TRANSCRIPT_HOTKEY_CHANNEL,
  VOICE_CANCEL_HOTKEY_CHANNEL,
} from '../../src/channels';
import { createHotkeys, installHotkeys, isKiteSender } from '../../src/hotkeys';

/** The Kite origin used in these tests. */
const ORIGIN = 'https://kite-call-assistant.vercel.app';

/** Silent migration accelerators registered beside the visible defaults. */
const LEGACY_COUNT = Object.values(LEGACY_CONFLICT_HOTKEYS).flat().length;
/** Call shortcuts registered at call start; Compass is enabled separately by the web session gate. */
const CALL_HOTKEY_VALUES = Object.entries(DEFAULT_GLOBAL_HOTKEYS)
  .filter(([action]) => action !== 'compass')
  .map(([, accelerator]) => accelerator);
const CALL_HOTKEY_COUNT = CALL_HOTKEY_VALUES.length;

/**
 * A fake globalShortcut: records registrations and lets the test press a shortcut.
 *
 * @param taken Accelerators another app already holds (register returns false).
 * @returns The fake, the registered callbacks and press().
 */
function fakeGlobalShortcut(taken: string[] = []) {
  const callbacks = new Map<string, () => void>();
  const globalShortcut = {
    register: vi.fn((accelerator: string, callback: () => void) => {
      if (taken.includes(accelerator)) return false;
      callbacks.set(accelerator, callback);
      return true;
    }),
    unregister: vi.fn((accelerator: string) => {
      callbacks.delete(accelerator);
    }),
  };
  const press = (accelerator: string) => callbacks.get(accelerator)?.();
  return { globalShortcut, callbacks, press };
}

/**
 * An IPC event from a frame.
 *
 * @param url    The frame's URL.
 * @param parent True for a sub-frame.
 * @returns The event.
 */
function eventFrom(url: string, parent = false) {
  return { senderFrame: { url, parent: parent ? {} : null } } as never;
}

describe('createHotkeys', () => {
  it('registers the defaults and forwards a press as its action', () => {
    const { globalShortcut, callbacks, press } = fakeGlobalShortcut();
    const send = vi.fn();
    const hotkeys = createHotkeys(globalShortcut, send);
    const statuses = hotkeys.enable();
    expect(statuses.every((status) => status.registered)).toBe(true);
    expect([...callbacks.keys()].sort()).toEqual(
      [...CALL_HOTKEY_VALUES, ...Object.values(LEGACY_CONFLICT_HOTKEYS).flat()].sort(),
    );
    press('CommandOrControl+Enter');
    // ADR-0174: Ctrl+Shift+Left jumps a spot and Ctrl+Alt+Left is the previous answer; the nudge is Ctrl+Alt+Shift+Left.
    press('CommandOrControl+Shift+Left');
    press('CommandOrControl+Alt+Left');
    press('CommandOrControl+Alt+Shift+Left');
    expect(send.mock.calls).toEqual([
      ['answer'],
      ['overlay-spot-left'],
      ['prev'],
      ['overlay-left'],
    ]);
    expect(hotkeys.enabled()).toBe(true);
  });

  it('reports a shortcut another app holds, and never releases it', () => {
    const { globalShortcut } = fakeGlobalShortcut(['CommandOrControl+Alt+Y']);
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    const statuses = hotkeys.enable();
    expect(statuses.find((status) => status.action === 'overlay-toggle')).toEqual({
      action: 'overlay-toggle',
      accelerator: 'CommandOrControl+Alt+Y',
      registered: false,
    });
    hotkeys.disable();
    expect(globalShortcut.unregister).not.toHaveBeenCalledWith('CommandOrControl+Alt+Y');
    expect(globalShortcut.unregister).toHaveBeenCalledTimes(CALL_HOTKEY_COUNT - 1 + LEGACY_COUNT);
  });

  it('counts an accelerator the OS refuses outright as not registered', () => {
    const globalShortcut = {
      register: vi.fn(() => {
        throw new Error('bad accelerator');
      }),
      unregister: vi.fn(),
    };
    const statuses = createHotkeys(globalShortcut, vi.fn()).enable();
    expect(statuses.some((status) => status.registered)).toBe(false);
  });

  it('releases everything on disable, and re-enabling does not register twice', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enable();
    hotkeys.enable();
    expect(callbacks.size).toBe(CALL_HOTKEY_COUNT + LEGACY_COUNT);
    hotkeys.disable();
    expect(callbacks.size).toBe(0);
    expect(hotkeys.enabled()).toBe(false);
  });

  it('releases editing/navigation keys while hidden or icon-only and restores both primary and backup', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enable();
    expect(callbacks.has(DEFAULT_GLOBAL_HOTKEYS.prev)).toBe(true);
    expect(callbacks.has('CommandOrControl+Alt+Left')).toBe(true);
    expect(callbacks.has(DEFAULT_GLOBAL_HOTKEYS['overlay-toggle'])).toBe(true);

    hotkeys.setConflictKeysActive(false);
    for (const action of ['prev', 'next', 'clear', 'clear-transcript'] as const) {
      expect(callbacks.has(DEFAULT_GLOBAL_HOTKEYS[action]), action).toBe(false);
      for (const backup of LEGACY_CONFLICT_HOTKEYS[action] ?? []) {
        expect(callbacks.has(backup), backup).toBe(false);
      }
    }
    expect(callbacks.has(DEFAULT_GLOBAL_HOTKEYS['overlay-toggle'])).toBe(true);

    hotkeys.setConflictKeysActive(true);
    expect(callbacks.has(DEFAULT_GLOBAL_HOTKEYS.next)).toBe(true);
    expect(callbacks.has('CommandOrControl+Alt+Right')).toBe(true);
  });
});

describe('isKiteSender', () => {
  it('accepts only the Kite page’s main frame', () => {
    expect(isKiteSender(eventFrom(`${ORIGIN}/live/s1`), ORIGIN)).toBe(true);
    expect(isKiteSender(eventFrom(`${ORIGIN}/live/s1`, true), ORIGIN)).toBe(false);
    expect(isKiteSender(eventFrom('https://example.com/'), ORIGIN)).toBe(false);
    expect(isKiteSender(eventFrom('not a url'), ORIGIN)).toBe(false);
    expect(isKiteSender({ senderFrame: null } as never, ORIGIN)).toBe(false);
  });
});

describe('installHotkeys', () => {
  it('turns the shortcuts on and off over IPC for the Kite page only', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { globalShortcut, callbacks, press } = fakeGlobalShortcut(['CommandOrControl+Alt+Y']);
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const ipcMain = { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) };
    const sendToPage = vi.fn();
    installHotkeys({ globalShortcut, ipcMain, sendToPage, allowedOrigin: ORIGIN });
    const setHotkeys = handlers.get(SET_HOTKEYS_CHANNEL)!;

    const statuses = (await setHotkeys(eventFrom(`${ORIGIN}/live/s1`), true)) as {
      registered: boolean;
    }[];
    expect(statuses.filter((status) => !status.registered)).toHaveLength(1);
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).toContain(
      '"taken":["CommandOrControl+Alt+Y"]',
    );
    press('CommandOrControl+Enter');
    expect(sendToPage).toHaveBeenCalledWith(HOTKEY_CHANNEL, 'answer');

    expect(() => setHotkeys(eventFrom('https://example.com/'), false)).toThrow(/Kite page/);
    // Every call shortcut but the taken one, and Ask Kite, which is held for as long as the app runs.
    expect(callbacks.size).toBe(CALL_HOTKEY_COUNT + LEGACY_COUNT);
    expect(await setHotkeys(eventFrom(`${ORIGIN}/`), false)).toEqual([]);
    expect([...callbacks.keys()]).toEqual([ASK_KITE_HOTKEY]);
    // Anything but true turns them off.
    await setHotkeys(eventFrom(`${ORIGIN}/`), 'yes');
    expect([...callbacks.keys()]).toEqual([ASK_KITE_HOTKEY]);
  });

  it('ADR-0055 (amended 26 Nov 2026): tells the shell when a call starts and ends (the tray item)', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { globalShortcut } = fakeGlobalShortcut();
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const ipcMain = { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) };
    const onCallChange = vi.fn();
    installHotkeys({
      globalShortcut,
      ipcMain,
      sendToPage: vi.fn(),
      allowedOrigin: ORIGIN,
      onCallChange,
    });
    const setHotkeys = handlers.get(SET_HOTKEYS_CHANNEL)!;
    await setHotkeys(eventFrom(`${ORIGIN}/live/s1`), true);
    expect(onCallChange).toHaveBeenLastCalledWith(true);
    await setHotkeys(eventFrom(`${ORIGIN}/live/s1`), false);
    expect(onCallChange).toHaveBeenLastCalledWith(false);
    // Another page cannot start or end it.
    expect(() => setHotkeys(eventFrom('https://example.com/'), true)).toThrow(/Kite page/);
    expect(onCallChange).toHaveBeenCalledTimes(2);
  });
});

describe('overlay shortcuts and the conflict check (ADR-0029)', () => {
  it('sends the page its actions and the shell the overlay actions', async () => {
    const { globalShortcut, press } = fakeGlobalShortcut();
    const sendToPage = vi.fn();
    const overlayAction = vi.fn();
    const controller = installHotkeys({
      globalShortcut,
      ipcMain: { handle: vi.fn() } as never,
      sendToPage,
      overlayAction,
      allowedOrigin: ORIGIN,
    });
    controller.enable();
    press('CommandOrControl+Enter');
    press('CommandOrControl+Alt+Y');
    press('CommandOrControl+Alt+Shift+Up');
    press('CommandOrControl+Shift+Down');
    // v1.0.2 (ADR-0035): the script bar goes to the page, which decides what the overlay shows.
    press('CommandOrControl+Alt+S');
    // v1.3.2: Click-through goes to the page too: the live page holds the switch.
    press('CommandOrControl+Alt+X');
    expect(sendToPage.mock.calls).toEqual([
      [HOTKEY_CHANNEL, 'answer'],
      [HOTKEY_CHANNEL, 'script-bar'],
      [HOTKEY_CHANNEL, 'click-through'],
    ]);
    expect(overlayAction.mock.calls).toEqual([
      ['overlay-toggle'],
      ['overlay-up'],
      ['overlay-row-bottom'],
    ]);
  });

  it('registers the script bar only during a call, and reports it when taken (v1.0.2)', () => {
    const { globalShortcut } = fakeGlobalShortcut();
    const controller = createHotkeys(globalShortcut, vi.fn());
    expect(controller.check().find((s) => s.action === 'script-bar')).toMatchObject({
      accelerator: 'CommandOrControl+Alt+S',
    });
    const statuses = controller.enable();
    expect(statuses.find((s) => s.action === 'script-bar')?.registered).toBe(true);
    controller.disable();
    expect(globalShortcut.unregister).toHaveBeenCalledWith('CommandOrControl+Alt+S');
  });

  it('v1.3.2: Click-through is Ctrl+Alt+X, clashing with no other Kite shortcut', () => {
    const { globalShortcut } = fakeGlobalShortcut();
    const controller = createHotkeys(globalShortcut, vi.fn());
    const statuses = controller.enable();
    expect(statuses.find((s) => s.action === 'click-through')).toMatchObject({
      accelerator: 'CommandOrControl+Alt+X',
      registered: true,
    });
    const all = statuses.map((s) => s.accelerator);
    expect(new Set(all).size).toBe(all.length);
    expect(controller.check().map((s) => s.accelerator)).not.toContain(undefined);
  });

  it('1.6.4 (ADR-0082): the focused keys are held during a call too, with the same keys', () => {
    // Until 1.6.3 these keys were never global; the developer chose to hold them during a call
    // (ParakeetAI parity). The page still handles them itself while Kite has focus.
    const accelerators = CALL_HOTKEY_VALUES;
    for (const text of Object.values(FOCUSED_HOTKEYS)) expect(accelerators).toContain(text);
  });

  it('check() finds conflicts outside a call and releases everything again', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut(['CommandOrControl+Alt+Y']);
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    const statuses = hotkeys.check();
    expect(statuses.filter((status) => !status.registered).map((s) => s.action)).toEqual([
      'overlay-toggle',
    ]);
    expect(hotkeys.enabled()).toBe(false);
    expect(globalShortcut.unregister).toHaveBeenCalledTimes(statuses.length - 1 + LEGACY_COUNT);
    void callbacks;
  });

  it('holds the jump keys only during a call, and releases them at End (ADR-0174)', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    const jumps = ['Left', 'Right', 'Up', 'Down'].map((key) => `CommandOrControl+Shift+${key}`);
    for (const key of jumps) expect(callbacks.has(key)).toBe(false);
    hotkeys.enable();
    for (const key of jumps) expect(callbacks.has(key)).toBe(true);
    // ADR-0162's keys are other apps' again.
    expect(callbacks.has('CommandOrControl+Alt+Home')).toBe(false);
    hotkeys.disable();
    for (const key of jumps) expect(callbacks.has(key)).toBe(false);
  });

  it('check() also tries Transcript (Ctrl+Alt+T) for a moment, and reports another app holding it', () => {
    const free = fakeGlobalShortcut();
    const freeStatus = createHotkeys(free.globalShortcut, vi.fn())
      .check()
      .find((status) => status.action === 'transcript');
    expect(freeStatus).toEqual({
      action: 'transcript',
      accelerator: 'CommandOrControl+Alt+T',
      registered: true,
    });
    expect(free.globalShortcut.unregister).toHaveBeenCalledWith('CommandOrControl+Alt+T');
    const taken = fakeGlobalShortcut(['CommandOrControl+Alt+T']);
    expect(
      createHotkeys(taken.globalShortcut, vi.fn())
        .check()
        .find((status) => status.action === 'transcript')?.registered,
    ).toBe(false);
  });

  it('check() during a call reports the current state and leaves the shortcuts on', () => {
    const { globalShortcut } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    const statuses = hotkeys.enable();
    expect(hotkeys.check().slice(0, statuses.length)).toEqual(statuses);
    expect(hotkeys.enabled()).toBe(true);
    // Only the moment's try (Transcript's keys) was released; the call's shortcuts stay, Ctrl+Alt+Enter
    // among them (1.6.4, ADR-0082).
    expect(globalShortcut.unregister.mock.calls).toEqual([['CommandOrControl+Alt+T']]);
  });
});

describe('the call keys added in 1.6.4 (ADR-0082)', () => {
  /** The shortcuts that became global during a call in 1.6.4, in the order the test presses them. */
  const ADDED = [
    SCREENSHOT_SEND_HOTKEY,
    'CommandOrControl+Alt+Backspace',
    'CommandOrControl+Shift+Backspace',
    'CommandOrControl+Alt+Left',
    'CommandOrControl+Alt+Right',
    'CommandOrControl+Alt+]',
    'CommandOrControl+Alt+[',
    'CommandOrControl+Alt+;',
  ];

  it('are registered during a call, reach the page, and are released at End', () => {
    const { globalShortcut, callbacks, press } = fakeGlobalShortcut();
    const send = vi.fn();
    const hotkeys = createHotkeys(globalShortcut, send);
    // Not before a call: they edit text in other apps.
    for (const keys of ADDED) expect(callbacks.has(keys)).toBe(false);
    hotkeys.enable();
    for (const keys of ADDED) expect(callbacks.has(keys)).toBe(true);
    for (const keys of ADDED) press(keys);
    expect(send.mock.calls).toEqual([
      ['screenshot-send'],
      ['clear'],
      ['clear-transcript'],
      ['prev'],
      ['next'],
      ['zoom-in'],
      ['zoom-out'],
      ['zoom-reset'],
    ]);
    hotkeys.disable();
    for (const keys of ADDED) {
      expect(callbacks.has(keys)).toBe(false);
      expect(globalShortcut.unregister).toHaveBeenCalledWith(keys);
    }
  });

  it('Settings can see a Ctrl+Alt+Enter clash before a call; the keys are not kept', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    const found = hotkeys.check().filter((status) => status.action === 'screenshot-send');
    // Reported once, with the other call shortcuts.
    expect(found).toEqual([
      { action: 'screenshot-send', accelerator: SCREENSHOT_SEND_HOTKEY, registered: true },
    ]);
    expect(globalShortcut.unregister).toHaveBeenCalledWith(SCREENSHOT_SEND_HOTKEY);
    expect(callbacks.has(SCREENSHOT_SEND_HOTKEY)).toBe(false);
  });
});

describe('setChatSend (spec S14; 1.6.4, ADR-0082: it only reports)', () => {
  it('reports the call’s Ctrl+Alt+Enter status without registering anything', () => {
    const { globalShortcut } = fakeGlobalShortcut([SCREENSHOT_SEND_HOTKEY]);
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    // Not during a call: nothing to report, nothing registered.
    expect(hotkeys.setChatSend(true)).toBeNull();
    expect(globalShortcut.register).not.toHaveBeenCalled();

    hotkeys.enable();
    const registerCalls = globalShortcut.register.mock.calls.length;
    // The status enable() found; here another app holds the keys.
    expect(hotkeys.setChatSend(true)).toEqual({
      action: 'screenshot-send',
      accelerator: SCREENSHOT_SEND_HOTKEY,
      registered: false,
    });
    expect(hotkeys.setChatSend(false)).toBeNull();
    expect(globalShortcut.register.mock.calls.length).toBe(registerCalls);
    expect(globalShortcut.unregister).not.toHaveBeenCalled();
  });

  it('turning it off keeps Ctrl+Alt+Enter held for the rest of the call', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enable();
    expect(hotkeys.setChatSend(true)?.registered).toBe(true);
    hotkeys.setChatSend(false);
    expect(callbacks.has(SCREENSHOT_SEND_HOTKEY)).toBe(true);
    hotkeys.disable();
    expect(callbacks.has(SCREENSHOT_SEND_HOTKEY)).toBe(false);
  });
});

describe('Escape while a voice question listens (1.6.4, ADR-0082)', () => {
  it('is held only during a call, only while asked, and reaches the page', () => {
    const { globalShortcut, callbacks, press } = fakeGlobalShortcut();
    const send = vi.fn();
    const hotkeys = createHotkeys(globalShortcut, send);
    // Not during a call: a late message must not take Escape from other apps.
    expect(hotkeys.setVoiceCancel(true)).toBeNull();
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(false);
    // Not one of the call's shortcuts either.
    hotkeys.enable();
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(false);

    expect(hotkeys.setVoiceCancel(true)).toEqual({
      action: 'voice-cancel',
      accelerator: VOICE_CANCEL_HOTKEY,
      registered: true,
    });
    press(VOICE_CANCEL_HOTKEY);
    expect(send).toHaveBeenCalledWith('voice-cancel');
    expect(hotkeys.setVoiceCancel(false)).toBeNull();
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(false);
    // The call's shortcuts stay.
    expect(hotkeys.enabled()).toBe(true);
    expect(callbacks.has(DEFAULT_GLOBAL_HOTKEYS.answer)).toBe(true);
  });

  it('asking twice registers it once, and disable() releases it', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enable();
    hotkeys.setVoiceCancel(true);
    hotkeys.setVoiceCancel(true);
    const calls = globalShortcut.register.mock.calls.filter(
      ([keys]) => keys === VOICE_CANCEL_HOTKEY,
    );
    expect(calls).toHaveLength(1);
    hotkeys.disable();
    expect(globalShortcut.unregister).toHaveBeenCalledWith(VOICE_CANCEL_HOTKEY);
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(false);
  });

  it('reports Escape held by another app, and never releases it', () => {
    const { globalShortcut } = fakeGlobalShortcut([VOICE_CANCEL_HOTKEY]);
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enable();
    expect(hotkeys.setVoiceCancel(true)?.registered).toBe(false);
    hotkeys.setVoiceCancel(false);
    hotkeys.disable();
    expect(globalShortcut.unregister).not.toHaveBeenCalledWith(VOICE_CANCEL_HOTKEY);
  });

  it('is turned on and off over IPC by the Kite page only', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const ipcMain = { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) };
    installHotkeys({ globalShortcut, ipcMain, sendToPage: vi.fn(), allowedOrigin: ORIGIN });
    await handlers.get(SET_HOTKEYS_CHANNEL)!(eventFrom(`${ORIGIN}/live/s1`), true);
    const setVoiceCancel = handlers.get(VOICE_CANCEL_HOTKEY_CHANNEL)!;

    expect(() => setVoiceCancel(eventFrom('https://example.com/'), true)).toThrow(/Kite page/);
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(false);
    // Anything but true counts as off.
    await setVoiceCancel(eventFrom(`${ORIGIN}/live/s1`), 'yes');
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(false);
    await setVoiceCancel(eventFrom(`${ORIGIN}/live/s1`), true);
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(true);
    await setVoiceCancel(eventFrom(`${ORIGIN}/live/s1`), false);
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(false);
  });
});

describe('the Transcript key in a call with Compass (ADR-0166)', () => {
  it('is held only during a call, only while asked, and reaches the page', () => {
    const { globalShortcut, callbacks, press } = fakeGlobalShortcut();
    const send = vi.fn();
    const hotkeys = createHotkeys(globalShortcut, send);
    expect(hotkeys.setTranscript(true)).toBeNull();
    hotkeys.enable();
    // A call without Compass holds nothing new.
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(false);
    hotkeys.setTranscript(true);
    hotkeys.setTranscript(true);
    expect(
      globalShortcut.register.mock.calls.filter(([keys]) => keys === TRANSCRIPT_HOTKEY),
    ).toHaveLength(1);
    press(TRANSCRIPT_HOTKEY);
    expect(send).toHaveBeenCalledWith('transcript');
    hotkeys.setTranscript(false);
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(false);
    expect(callbacks.has(DEFAULT_GLOBAL_HOTKEYS.answer)).toBe(true);
  });

  it('is released at the call end and on quit', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enable();
    hotkeys.setTranscript(true);
    hotkeys.disable();
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(false);
    // The next call starts without it.
    hotkeys.enable();
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(false);
    hotkeys.setTranscript(true);
    hotkeys.releaseAll();
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(false);
  });

  it('check() reports it as held by this app and keeps holding it', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enable();
    hotkeys.setTranscript(true);
    const found = hotkeys.check().filter((status) => status.action === 'transcript');
    expect(found).toEqual([
      { action: 'transcript', accelerator: TRANSCRIPT_HOTKEY, registered: true },
    ]);
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(true);
  });

  it('is tried again when another app held it, never released before that', () => {
    const taken = [TRANSCRIPT_HOTKEY];
    const { globalShortcut, callbacks } = fakeGlobalShortcut(taken);
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enable();
    expect(hotkeys.setTranscript(true)?.registered).toBe(false);
    expect(hotkeys.retryTaken()).toEqual([]);
    taken.length = 0;
    expect(hotkeys.retryTaken().map((status) => status.action)).toEqual(['transcript']);
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(true);
    hotkeys.disable();
    expect(
      globalShortcut.unregister.mock.calls.filter(([k]) => k === TRANSCRIPT_HOTKEY),
    ).toHaveLength(1);
  });

  it('is turned on and off over IPC by the Kite page only, and sent to the page', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { globalShortcut, callbacks, press } = fakeGlobalShortcut();
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const ipcMain = { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) };
    const sendToPage = vi.fn();
    installHotkeys({ globalShortcut, ipcMain, sendToPage, allowedOrigin: ORIGIN });
    await handlers.get(SET_HOTKEYS_CHANNEL)!(eventFrom(`${ORIGIN}/live/s1`), true);
    const setTranscript = handlers.get(TRANSCRIPT_HOTKEY_CHANNEL)!;
    expect(() => setTranscript(eventFrom('https://example.com/'), true)).toThrow(/Kite page/);
    await setTranscript(eventFrom(`${ORIGIN}/live/s1`), 'yes');
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(false);
    await setTranscript(eventFrom(`${ORIGIN}/live/s1`), true);
    press(TRANSCRIPT_HOTKEY);
    expect(sendToPage).toHaveBeenCalledWith(HOTKEY_CHANNEL, 'transcript');
    await setTranscript(eventFrom(`${ORIGIN}/live/s1`), false);
    expect(callbacks.has(TRANSCRIPT_HOTKEY)).toBe(false);
  });
});

describe('the Ask Kite shortcut (ADR-0030)', () => {
  it('is held from the start, outside any call, and reaches the page in view', () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { globalShortcut, press } = fakeGlobalShortcut();
    const sendToPage = vi.fn();
    const showForAskKite = vi.fn();
    const hotkeys = installHotkeys({
      globalShortcut,
      ipcMain: { handle: vi.fn() },
      sendToPage,
      showForAskKite,
      allowedOrigin: ORIGIN,
    });
    expect(hotkeys.enabled()).toBe(false);
    press(ASK_KITE_HOTKEY);
    expect(showForAskKite).toHaveBeenCalledOnce();
    expect(sendToPage).toHaveBeenCalledWith(HOTKEY_CHANNEL, 'ask-kite');
  });

  it('survives the end of a call, and goes when the app quits', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    hotkeys.enableAskKite();
    hotkeys.enable();
    hotkeys.disable();
    expect([...callbacks.keys()]).toEqual([ASK_KITE_HOTKEY]);
    hotkeys.releaseAll();
    expect(callbacks.size).toBe(0);
  });

  it('reports a clash in the conflict check, without giving up the key', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut([ASK_KITE_HOTKEY]);
    const hotkeys = createHotkeys(globalShortcut, vi.fn());
    expect(hotkeys.enableAskKite().registered).toBe(false);
    const found = hotkeys.check().find((status) => status.action === 'ask-kite');
    expect(found?.registered).toBe(false);

    const free = fakeGlobalShortcut();
    const other = createHotkeys(free.globalShortcut, vi.fn());
    other.enableAskKite();
    expect(other.check().find((status) => status.action === 'ask-kite')?.registered).toBe(true);
    expect(free.callbacks.has(ASK_KITE_HOTKEY)).toBe(true);
    expect(callbacks.has(ASK_KITE_HOTKEY)).toBe(false);
  });
});

describe('the Mac keys (ADR-0139, Mac 1.8.3)', () => {
  /**
   * The shortcuts installed as main.ts installs them on macOS (Mac 1.8.3).
   *
   * @param globalShortcut The fake globalShortcut.
   * @returns The controller, the IPC handlers and the fakes that receive presses and call changes.
   */
  const macInstall = (globalShortcut: ReturnType<typeof fakeGlobalShortcut>['globalShortcut']) => {
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const sendToPage = vi.fn();
    const overlayAction = vi.fn();
    const onCallChange = vi.fn();
    const controller = installHotkeys({
      globalShortcut,
      ipcMain: { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) } as never,
      sendToPage,
      overlayAction,
      onCallChange,
      allowedOrigin: ORIGIN,
      accelerators: globalHotkeys(true),
      ownKeys: {
        askKite: hotkeyAccelerator('ask-kite', true),
        transcript: hotkeyAccelerator('transcript', true),
      },
      askKiteDuringCallOnly: !askKiteHeldOutsideCalls(true),
    });
    return { controller, handlers, sendToPage, overlayAction, onCallChange };
  };

  it('holds the Windows keys with Command (⌘), never ⌃, and forwards each press as its action', () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { globalShortcut, callbacks, press } = fakeGlobalShortcut();
    const { controller, sendToPage, overlayAction } = macInstall(globalShortcut);
    controller.enable();
    expect([...callbacks.keys()].sort()).toEqual(
      [
        ...Object.entries(globalHotkeys(true))
          .filter(([action]) => action !== 'compass')
          .map(([, accelerator]) => accelerator),
        ...Object.values(LEGACY_CONFLICT_HOTKEYS)
          .flat()
          .map((key) => key.replace('CommandOrControl', 'Command')),
        'Command+Alt+K',
      ].sort(),
    );
    for (const key of callbacks.keys()) expect(key, key).toMatch(/^Command\+/);
    for (const key of callbacks.keys()) expect(key, key).not.toMatch(/Control/);
    press('Command+Alt+Left');
    press('Command+Alt+Backspace');
    press('Command+Alt+]');
    press('Command+Enter');
    press('Command+Alt+K');
    expect(sendToPage.mock.calls.map((call) => call[1])).toEqual([
      'prev',
      'clear',
      'zoom-in',
      'answer',
      'ask-kite',
    ]);
    press('Command+Alt+Y');
    press('Command+Shift+Up');
    expect(overlayAction.mock.calls.map((call) => call[0])).toEqual([
      'overlay-toggle',
      'overlay-row-top',
    ]);
    const statuses = controller.check();
    expect(statuses.find((status) => status.action === 'prev')?.accelerator).toBe('Command+Left');
    expect(statuses.find((status) => status.action === 'transcript')?.accelerator).toBe(
      'Command+Alt+T',
    );
    // Ask AI once, not twice.
    expect(statuses.filter((status) => status.action === 'ask-kite')).toEqual([
      { action: 'ask-kite', accelerator: 'Command+Alt+K', registered: true },
    ]);
  });

  it('registration: nothing outside a call, every key on call start, every key released at call end', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const { handlers, onCallChange } = macInstall(globalShortcut);
    const setHotkeys = handlers.get(SET_HOTKEYS_CHANNEL)!;
    // App started, no call: no key at all, so ⌘← / ⌘→, ⌘= / - / 0, ⌘↵ and ⌘⌥K are the other apps'.
    expect(callbacks.size).toBe(0);
    // The call starts (the live page turns the keys on).
    const statuses = (await setHotkeys(eventFrom(`${ORIGIN}/live/s1`), true)) as HotkeyStatus[];
    expect(onCallChange).toHaveBeenLastCalledWith(true);
    expect(callbacks.size).toBe(CALL_HOTKEY_COUNT + LEGACY_COUNT + 1);
    expect(callbacks.has('Command+Alt+K')).toBe(true);
    expect(statuses.map((status) => status.action)).toContain('ask-kite');
    // Escape joins while a voice question listens.
    await handlers.get(VOICE_CANCEL_HOTKEY_CHANNEL)!(eventFrom(`${ORIGIN}/live/s1`), true);
    expect(callbacks.has(VOICE_CANCEL_HOTKEY)).toBe(true);
    // The call ends: every key, Ask AI's and Escape too, goes back.
    await setHotkeys(eventFrom(`${ORIGIN}/live/s1`), false);
    expect(onCallChange).toHaveBeenLastCalledWith(false);
    expect(callbacks.size).toBe(0);
    // Settings' check outside a call tries each key for a moment and keeps none.
    const checked = (await handlers.get(CHECK_HOTKEYS_CHANNEL)!(
      eventFrom(`${ORIGIN}/settings`),
      undefined,
    )) as HotkeyStatus[];
    expect(checked.find((status) => status.action === 'ask-kite')?.registered).toBe(true);
    expect(checked.filter((status) => status.action === 'ask-kite')).toHaveLength(1);
    expect(callbacks.size).toBe(0);
    // A second call holds them again; quitting releases them.
    await setHotkeys(eventFrom(`${ORIGIN}/live/s2`), true);
    expect(callbacks.size).toBe(CALL_HOTKEY_COUNT + LEGACY_COUNT + 1);
  });

  it('releases every key when the app quits mid-call, and never releases a key another app holds', () => {
    const { globalShortcut, callbacks } = fakeGlobalShortcut(['Command+Alt+K']);
    const { controller } = macInstall(globalShortcut);
    const statuses = controller.enable();
    expect(statuses.find((status) => status.action === 'ask-kite')?.registered).toBe(false);
    controller.releaseAll();
    expect(callbacks.size).toBe(0);
    expect(globalShortcut.unregister).not.toHaveBeenCalledWith('Command+Alt+K');
  });

  it('leaves Windows as before: Ctrl keys, Ask AI held from the start and after a call (ADR-0030)', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    expect(globalHotkeys(false)).toBe(DEFAULT_GLOBAL_HOTKEYS);
    expect(askKiteHeldOutsideCalls(false)).toBe(true);
    const { globalShortcut, callbacks } = fakeGlobalShortcut();
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    installHotkeys({
      globalShortcut,
      ipcMain: { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) } as never,
      sendToPage: vi.fn(),
      allowedOrigin: ORIGIN,
      askKiteDuringCallOnly: !askKiteHeldOutsideCalls(false),
    });
    expect([...callbacks.keys()]).toEqual([ASK_KITE_HOTKEY]);
    await handlers.get(SET_HOTKEYS_CHANNEL)!(eventFrom(`${ORIGIN}/live/s1`), true);
    for (const key of CALL_HOTKEY_VALUES) expect(callbacks.has(key), key).toBe(true);
    for (const key of callbacks.keys()) expect(key, key).toMatch(/^CommandOrControl\+/);
    expect(callbacks.has('CommandOrControl+Alt+H')).toBe(false);
    await handlers.get(SET_HOTKEYS_CHANNEL)!(eventFrom(`${ORIGIN}/live/s1`), false);
    expect([...callbacks.keys()]).toEqual([ASK_KITE_HOTKEY]);
  });
});

describe('taken keys tried again, the log and the Mac key apps (ADR-0149)', () => {
  it('takes back a key another app held at call start once it comes free, and only during a call', () => {
    const held = ['CommandOrControl+Enter'];
    const { globalShortcut, press } = fakeGlobalShortcut(held);
    const send = vi.fn();
    const hotkeys = createHotkeys(globalShortcut, send);
    expect(hotkeys.retryTaken()).toEqual([]);
    const statuses = hotkeys.enable();
    expect(statuses.find((status) => status.action === 'answer')?.registered).toBe(false);
    // Still held by the other app: nothing changes.
    expect(hotkeys.retryTaken()).toEqual([]);
    // The other app lets go: the next try takes it, and a press now answers.
    held.length = 0;
    expect(hotkeys.retryTaken().map((status) => status.action)).toEqual(['answer']);
    press('CommandOrControl+Enter');
    expect(send).toHaveBeenCalledWith('answer');
    // The check during the call reports it held, and End releases it with the rest.
    expect(hotkeys.check().find((status) => status.action === 'answer')?.registered).toBe(true);
    hotkeys.disable();
    expect(globalShortcut.unregister).toHaveBeenCalledWith('CommandOrControl+Enter');
  });

  it('retries on a timer during a call, and logs keys on, regained and off', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const held = ['CommandOrControl+Enter'];
    const { globalShortcut } = fakeGlobalShortcut(held);
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const ipcMain = { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) };
    const log = vi.fn();
    installHotkeys({
      globalShortcut,
      ipcMain,
      sendToPage: vi.fn(),
      allowedOrigin: ORIGIN,
      log,
      retryEveryMs: 1_000,
    });
    const setHotkeys = handlers.get(SET_HOTKEYS_CHANNEL)!;
    await setHotkeys(eventFrom(`${ORIGIN}/live/s1`), true);
    expect(log).toHaveBeenCalledWith('hotkeys-on', expect.objectContaining({ taken: 'answer' }));
    held.length = 0;
    vi.advanceTimersByTime(1_000);
    expect(log).toHaveBeenCalledWith('hotkeys-regained', { actions: 'answer' });
    await setHotkeys(eventFrom(`${ORIGIN}/live/s1`), false);
    expect(log).toHaveBeenCalledWith('hotkeys-off', {});
    vi.useRealTimers();
  });

  it('names the key apps running on the Answer key at call start (Mac)', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { globalShortcut } = fakeGlobalShortcut();
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const ipcMain = { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) };
    installHotkeys({
      globalShortcut,
      ipcMain,
      sendToPage: vi.fn(),
      allowedOrigin: ORIGIN,
      keyApps: async () => ['ParakeetAI'],
    });
    const statuses = (await handlers.get(SET_HOTKEYS_CHANNEL)!(
      eventFrom(`${ORIGIN}/live/s1`),
      true,
    )) as { action: string; sharedWith?: string[] }[];
    expect(statuses.find((status) => status.action === 'answer')?.sharedWith).toEqual([
      'ParakeetAI',
    ]);
    expect(statuses.filter((status) => status.sharedWith)).toHaveLength(1);
  });

  // ADR-0180 (amended 8 Dec 2026): the Compass key's result is never silent.
  it('returns and logs whether the Compass key is held, and says when another app holds it', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const held: string[] = [];
    const { globalShortcut } = fakeGlobalShortcut(held);
    const handlers = new Map<string, (event: unknown, on: unknown) => unknown>();
    const ipcMain = { handle: vi.fn((channel: string, fn) => handlers.set(channel, fn)) };
    const log = vi.fn();
    installHotkeys({ globalShortcut, ipcMain, sendToPage: vi.fn(), allowedOrigin: ORIGIN, log });
    const compass = handlers.get(COMPASS_HOTKEY_CHANNEL)!;
    const page = eventFrom(`${ORIGIN}/live/s1`);
    // Before the call's keys are on: nothing is held.
    expect(compass(page, true)).toBeNull();
    expect(log).toHaveBeenCalledWith('compass-hotkey', { held: null, reason: 'no-call' });
    await handlers.get(SET_HOTKEYS_CHANNEL)!(page, true);
    expect(compass(page, true)).toEqual(
      expect.objectContaining({ action: 'compass', registered: true }),
    );
    expect(log).toHaveBeenCalledWith('compass-hotkey', { held: true, reason: 'ok' });
    expect(compass(page, false)).toBeNull();
    held.push('CommandOrControl+Alt+C');
    expect(compass(page, true)).toEqual(expect.objectContaining({ registered: false }));
    expect(log).toHaveBeenCalledWith('compass-hotkey', { held: false, reason: 'taken' });
    expect(() => compass(eventFrom('https://evil.example/'), true)).toThrow();
  });
});
