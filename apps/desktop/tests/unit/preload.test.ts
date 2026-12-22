/**
 * Tests for apps/desktop/src/preload.ts, with the `electron` module mocked:
 * the version is read from the --kite-version argument, platforms map to mac/windows/linux,
 * and exactly one frozen object { version, os, setHotkeysEnabled, onHotkey } is exposed as
 * `kiteDesktop`; setHotkeysEnabled sends only a boolean on its fixed channel; onHotkey passes
 * only valid actions to the page (never the IPC event) and stops when asked. v1.0.2 (ADR-0035):
 * the overlay's place, preset, resize and mode methods send only plain values on fixed channels.
 * 1.6.4 (ADR-0082): setVoiceCancelHotkey sends only a boolean on its own channel; ADR-0166: setTranscriptHotkey too.
 * ADR-0186: the update notice methods (getUpdateState, onUpdateState, checkForUpdates, restartToUpdate) pass only
 * well-formed states and results.
 */
import { describe, expect, it, vi } from 'vitest';

/** Spy standing in for contextBridge.exposeInMainWorld. */
const exposeInMainWorld = vi.fn();
/** Listeners added with ipcRenderer.on, by channel. */
const listeners = new Map<string, Set<(event: unknown, value: unknown) => void>>();
/** Messages sent with ipcRenderer.send, in order: [channel, value]. */
const sent: [string, unknown][] = [];

/** Stand-in for ipcRenderer. */
const ipcRenderer = {
  invoke: vi.fn(async () => []),
  /** Fire-and-forget messages (Day 6: setCallActive). */
  send: vi.fn((channel: string, value: unknown) => {
    sent.push([channel, value]);
  }),
  on: vi.fn((channel: string, listener: (event: unknown, value: unknown) => void) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)!.add(listener);
  }),
  removeListener: vi.fn((channel: string, listener: (event: unknown, value: unknown) => void) => {
    listeners.get(channel)?.delete(listener);
  }),
};

vi.mock('electron', () => ({ contextBridge: { exposeInMainWorld }, ipcRenderer }));

const { isHotkeyAction, readVersion, toDesktopOs } = await import('../../src/preload');
const { HOTKEY_CHANNEL, SET_HOTKEYS_CHANNEL } = await import('../../src/channels');

// The preload exposes the bridge once, at import time. Copy that call now, because the
// test runner clears mock history before each test (restoreMocks).
const exposeCalls = [...exposeInMainWorld.mock.calls];

describe('readVersion', () => {
  it('reads the version passed by the main process', () => {
    expect(readVersion(['electron', '--type=renderer', '--kite-version=0.1.0'])).toBe('0.1.0');
  });

  it('falls back to 0.0.0 when the argument is missing', () => {
    expect(readVersion(['electron'])).toBe('0.0.0');
  });
});

describe('toDesktopOs', () => {
  it('maps Node platform names to the bridge OS names', () => {
    expect(toDesktopOs('darwin')).toBe('mac');
    expect(toDesktopOs('win32')).toBe('windows');
    expect(toDesktopOs('linux')).toBe('linux');
  });
});

describe('the exposed bridge', () => {
  it('exposes only kiteDesktop with exactly the bridge methods, frozen', () => {
    expect(exposeCalls).toHaveLength(1);
    const [name, api] = exposeCalls[0]!;
    expect(name).toBe('kiteDesktop');
    expect(Object.keys(api).sort()).toEqual([
      // v1.0.1 (ADR-0034): accurate transcription.
      'accurateCancel',
      'accurateDownload',
      'accurateRemove',
      'accurateStatus',
      'accurateTranscribe',
      'captureScreenshot',
      'checkForUpdates',
      'checkHotkeys',
      'closeCompactView',
      // v1.3.0 (ADR-0052): the link's one-time sign-in code, given once.
      'consumeLinkCode',
      // 1.5.0 (ADR-0068): meeting recording, the player, displays and this computer's name.
      'deviceIdentity',
      // 1.6.2 (ADR-0074): a recording file's size (and uploads without a token).
      'driveFileSize',
      // 1.6.0 (ADR-0072): Google Drive uploads of recordings.
      'driveUpload',
      // v1.3.0 (ADR-0056): the six positions.
      'getOverlayPosition',
      'getOverlayPreset',
      'getShareProtection',
      'getUpdateState',
      'listDisplays',
      // 1.8.0 (ADR-0111): the macOS permissions.
      'macPermissions',
      'minimizeMainWindow',
      // v1.2.0 (spec S13): dragging the icon.
      'moveOverlay',
      // 1.6.0 (ADR-0072): the progress of this page's Drive uploads.
      // ADR-0201: Compass quick-question key presses.
      'onCompassQuick',
      'onDriveUploadProgress',
      'onHotkey',
      // ADR-0203: the overlay resized by its own border.
      'onOverlayEdgeDrag',
      'onOverlayPosition',
      'onSnapZone',
      'onUpdateState',
      // v1.3.0 (ADR-0055): the Connect card's call window.
      'openCallWindow',
      'openCompactView',
      'openMacPrivacySettings',
      'openPagesWindow',
      'os',
      'placeOverlay',
      // ADR-0160: the call window opened ahead of Connect.
      'prepareCallWindow',
      'recordingClose',
      'recordingDelete',
      'recordingList',
      'recordingOpen',
      'recordingPlay',
      'recordingSaveAs',
      'recordingShowInFolder',
      'recordingWrite',
      'relaunchApp',
      'releaseCallWindow',
      // v1.3.2: the keyboard back to the app behind the overlay.
      'releaseOverlayFocus',
      'renameDevice',
      // 1.7.2 (ADR-0106): the Drive queue report, for the background upload on exit.
      'reportDriveQueue',
      'requestMacPermission',
      'resizeOverlay',
      'restartToUpdate',
      'setCallActive',
      // v1.2.0 (spec S14): the chat bar's shortcut.
      'setChatHotkey',
      // Manual Compass is gated by the live session.
      'setCompassHotkey',
      // ADR-0201: the Compass quick-question keys while the panel is open.
      'setCompassQuickKeys',
      'setHotkeysEnabled',
      // v1.3.0 (ADR-0055): click-through over the overlay's gaps.
      'setOverlayClickThrough',
      'setOverlayCollapsed',
      'setOverlayLayout',
      'setOverlayMode',
      'setOverlayOpacity',
      'setOverlayPosition',
      'setRecordingDisplay',
      'setShareProtection',
      // ADR-0166: the Transcript key in a call with Compass.
      'setTranscriptHotkey',
      // 1.6.4 (ADR-0082): Escape while a voice question listens.
      'setVoiceCancelHotkey',
      'shellLog',
      'showCallWindow',
      // 1.6.0 (ADR-0072): the native "saved to Google Drive" notification.
      'showNotice',
      // v1.3.0 (ADR-0055): the launcher's window size.
      'sizePanel',
      'version',
      'windowControl',
    ]);
    expect(Object.isFrozen(api)).toBe(true);
  });

  it('setVoiceCancelHotkey sends only a boolean on its channel (1.6.4, ADR-0082)', async () => {
    const [, api] = exposeCalls[0]!;
    const { VOICE_CANCEL_HOTKEY_CHANNEL } = await import('../../src/channels');
    await api.setVoiceCancelHotkey(true);
    // Anything but true crosses as false.
    await api.setVoiceCancelHotkey('yes');
    await api.setVoiceCancelHotkey(false);
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [VOICE_CANCEL_HOTKEY_CHANNEL, true],
      [VOICE_CANCEL_HOTKEY_CHANNEL, false],
      [VOICE_CANCEL_HOTKEY_CHANNEL, false],
    ]);
  });

  it('setTranscriptHotkey sends only a boolean on its channel (ADR-0166)', async () => {
    const [, api] = exposeCalls[0]!;
    const { TRANSCRIPT_HOTKEY_CHANNEL } = await import('../../src/channels');
    ipcRenderer.invoke.mockClear();
    await api.setTranscriptHotkey(true);
    await api.setTranscriptHotkey('yes');
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [TRANSCRIPT_HOTKEY_CHANNEL, true],
      [TRANSCRIPT_HOTKEY_CHANNEL, false],
    ]);
  });

  it('setCompassHotkey sends only a boolean on its channel', async () => {
    const [, api] = exposeCalls[0]!;
    const { COMPASS_HOTKEY_CHANNEL } = await import('../../src/channels');
    ipcRenderer.invoke.mockClear();
    await api.setCompassHotkey(true);
    await api.setCompassHotkey('yes');
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [COMPASS_HOTKEY_CHANNEL, true],
      [COMPASS_HOTKEY_CHANNEL, false],
    ]);
  });

  it('captureScreenshot sends nothing, or only a display id string for "Wrong screen?" (Mac 1.8.1 / Windows 1.7.5)', async () => {
    const [, api] = exposeCalls[0]!;
    const { CAPTURE_SCREENSHOT_CHANNEL } = await import('../../src/channels');
    await api.captureScreenshot();
    await api.captureScreenshot({ notDisplayId: '2779098405', extra: 'dropped' });
    await api.captureScreenshot({ notDisplayId: 5 });
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [CAPTURE_SCREENSHOT_CHANNEL, undefined],
      [CAPTURE_SCREENSHOT_CHANNEL, { notDisplayId: '2779098405' }],
      [CAPTURE_SCREENSHOT_CHANNEL, undefined],
    ]);
  });

  it('setHotkeysEnabled sends only a boolean on its channel', async () => {
    const [, api] = exposeCalls[0]!;
    await api.setHotkeysEnabled(true);
    await api.setHotkeysEnabled('yes');
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [SET_HOTKEYS_CHANNEL, true],
      [SET_HOTKEYS_CHANNEL, false],
    ]);
  });

  it('onHotkey passes only valid actions, without the IPC event, until stopped', () => {
    const [, api] = exposeCalls[0]!;
    const handler = vi.fn();
    const stop = api.onHotkey(handler);
    const emit = (value: unknown) => {
      for (const listener of listeners.get(HOTKEY_CHANNEL) ?? []) listener({ sender: 'x' }, value);
    };
    emit('answer');
    emit('format-disk');
    emit({ action: 'answer' });
    expect(handler.mock.calls).toEqual([['answer']]);
    stop();
    emit('next');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('ADR-0201: setCompassQuickKeys sends only a boolean; onCompassQuick passes only 1 to 5, until stopped', async () => {
    const [, api] = exposeCalls[0]!;
    const { COMPASS_QUICK_CHANNEL, COMPASS_QUICK_KEYS_CHANNEL } =
      await import('../../src/channels');
    void api.setCompassQuickKeys(true);
    void api.setCompassQuickKeys('yes');
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [COMPASS_QUICK_KEYS_CHANNEL, true],
      [COMPASS_QUICK_KEYS_CHANNEL, false],
    ]);
    const handler = vi.fn();
    const stop = api.onCompassQuick(handler);
    const emit = (value: unknown) => {
      for (const listener of listeners.get(COMPASS_QUICK_CHANNEL) ?? []) {
        listener({ sender: 'x' }, value);
      }
    };
    for (const value of [1, 5, 0, 6, 2.5, '3', { number: 3 }]) emit(value);
    expect(handler.mock.calls).toEqual([[1], [5]]);
    stop();
    emit(2);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('ADR-0203: onOverlayEdgeDrag passes only checked top or bottom steps, until stopped', async () => {
    const [, api] = exposeCalls[0]!;
    const { OVERLAY_EDGE_DRAG_CHANNEL } = await import('../../src/channels');
    const handler = vi.fn();
    const stop = api.onOverlayEdgeDrag(handler);
    const emit = (value: unknown) => {
      for (const listener of listeners.get(OVERLAY_EDGE_DRAG_CHANNEL) ?? []) {
        listener({ sender: 'x' }, value);
      }
    };
    emit({ phase: 'move', edge: 's', dx: 0, dy: 12, extra: 'dropped' });
    emit({ phase: 'end', edge: 'n', dx: 0, dy: -4 });
    for (const value of [
      null,
      'move',
      { phase: 'jump', edge: 's', dx: 0, dy: 1 },
      { phase: 'move', edge: 'e', dx: 1, dy: 0 },
      { phase: 'move', edge: 's', dx: 0, dy: Number.NaN },
      { phase: 'move', edge: 's', dx: 0, dy: '5' },
    ]) {
      emit(value);
    }
    expect(handler.mock.calls).toEqual([
      [{ phase: 'move', edge: 's', dx: 0, dy: 12 }],
      [{ phase: 'end', edge: 'n', dx: 0, dy: -4 }],
    ]);
    stop();
    emit({ phase: 'move', edge: 's', dx: 0, dy: 1 });
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('the overlay methods send only plain values on their channels (v1.0.2, ADR-0035)', async () => {
    const [, api] = exposeCalls[0]!;
    const {
      OVERLAY_MODE_CHANNEL,
      OVERLAY_PLACE_CHANNEL,
      OVERLAY_PRESET_CHANNEL,
      OVERLAY_RESIZE_CHANNEL,
    } = await import('../../src/channels');
    await api.placeOverlay('top-right');
    await api.getOverlayPreset();
    // An object with extra fields: only the four plain fields are copied across.
    await api.resizeOverlay({ phase: 'move', edge: 'se', dx: 12, dy: '7', extra: () => 1 });
    await api.setOverlayMode('script');
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [OVERLAY_PLACE_CHANNEL, 'top-right'],
      [OVERLAY_PRESET_CHANNEL],
      [OVERLAY_RESIZE_CHANNEL, { phase: 'move', edge: 'se', dx: 12, dy: 7 }],
      [OVERLAY_MODE_CHANNEL, 'script'],
    ]);
  });

  it('onHotkey passes the script bar shortcut (v1.0.2)', () => {
    const [, api] = exposeCalls[0]!;
    const handler = vi.fn();
    const stop = api.onHotkey(handler);
    for (const listener of listeners.get(HOTKEY_CHANNEL) ?? []) listener({}, 'script-bar');
    expect(handler.mock.calls).toEqual([['script-bar']]);
    stop();
  });
});

describe('isHotkeyAction', () => {
  it('accepts the known actions only', () => {
    for (const action of ['answer', 'screenshot', 'clear', 'prev', 'next', 'transcript']) {
      expect(isHotkeyAction(action)).toBe(true);
    }
    expect(isHotkeyAction('ANSWER')).toBe(false);
    expect(isHotkeyAction(1)).toBe(false);
  });

  it('setCallActive sends only a boolean on its channel (Day 6)', () => {
    const [, api] = exposeCalls[0]!;
    (api as { setCallActive: (active: unknown) => void }).setCallActive('yes');
    expect(sent.at(-1)).toEqual(['kite:call-active', false]);
    (api as { setCallActive: (active: unknown) => void }).setCallActive(true);
    expect(sent.at(-1)).toEqual(['kite:call-active', true]);
  });
});

describe('ADR-0186: the update notice bridge', () => {
  it('toUpdateState keeps only a well-formed state with plain values', async () => {
    const { toUpdateState } = await import('../../src/preload');
    const state = {
      phase: 'downloading',
      running: '1.7.25',
      version: '1.7.26',
      percent: 42,
      error: null,
      busy: 'call',
      extra: 'dropped',
    };
    expect(toUpdateState(state)).toEqual({
      phase: 'downloading',
      running: '1.7.25',
      version: '1.7.26',
      percent: 42,
      error: null,
      busy: 'call',
    });
    expect(toUpdateState({ ...state, phase: 'installing' })).toBeNull();
    expect(toUpdateState({ ...state, running: 1 })).toBeNull();
    expect(toUpdateState(null)).toBeNull();
    expect(toUpdateState({ ...state, busy: 'yes', percent: Number.NaN })).toMatchObject({
      busy: null,
      percent: null,
    });
  });

  it('onUpdateState passes only well-formed states, never the IPC event, and stops when asked', async () => {
    const { UPDATE_STATE_EVENT } = await import('../../src/channels');
    const [, api] = exposeCalls[0]!;
    const handler = vi.fn();
    const stop = (api as { onUpdateState: (h: (s: unknown) => void) => () => void }).onUpdateState(
      handler,
    );
    const ready = {
      phase: 'ready',
      running: '1.8.22',
      version: '1.8.23',
      percent: null,
      error: null,
      busy: null,
    };
    for (const listener of listeners.get(UPDATE_STATE_EVENT) ?? []) {
      listener({ sender: 'event' }, ready);
      listener({}, { phase: 'nonsense' });
    }
    expect(handler.mock.calls).toEqual([[ready]]);
    stop();
    expect(listeners.get(UPDATE_STATE_EVENT)?.size ?? 0).toBe(0);
  });

  it('restartToUpdate answers only installing, waiting or none', async () => {
    const [, api] = exposeCalls[0]!;
    const restart = (api as { restartToUpdate: () => Promise<string> }).restartToUpdate;
    ipcRenderer.invoke.mockResolvedValueOnce('installing' as never);
    expect(await restart()).toBe('installing');
    ipcRenderer.invoke.mockResolvedValueOnce('something else' as never);
    expect(await restart()).toBe('none');
  });
});
