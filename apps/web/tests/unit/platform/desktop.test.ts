/**
 * Tests for apps/web/src/platform/desktop.ts:
 * createDesktopPlatform() reports the shell's version and OS from the bridge, skips the Choose
 * platform dialog (offersPlatformChoice false), and opens the
 * microphone like the browser does; getOtherSideStream() asks for audio + video, stops and
 * removes the video track at once, returns the audio as 'system-loopback', and turns the two
 * macOS failure modes into typed errors (no audio track → 'not-supported'; an audio track that
 * arrived already ended → 'permission-denied' with the privacy-settings path) and a refused
 * request into 'permission-denied'; onHotkey() listens for the in-page shortcuts with ⌘ on
 * macOS and Ctrl on Windows (Day 4) and, with a Day 4 shell, turns the global shortcuts on and
 * off, forwards each press once and reports shortcuts another app holds (acceleratorLabel);
 * captureScreenshot() returns the shell PNG and maps its failures; the compact view and share
 * protection go through the Day 5 bridge, and a shell from before Day 5 reports them unsupported.
 * v1.0.2 (ADR-0035): overlay placement, resizing and modes go through a 1.0.2 shell; an older
 * shell reports no placement and its modes fall back to collapsing. 1.8.0 (ADR-0111): the macOS permission
 * host exists only in a 1.8.0 shell on a Mac; ADR-0110: the Mac keys are labelled with ⌃, ⌥ and ⌘. ADR-0186: the
 * updater host exists only in a shell with all four update methods, and passes each call through.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  acceleratorLabel,
  createDesktopPlatform,
  desktopMacPermissions,
  desktopUpdates,
  DESKTOP_DISPLAY_OPTIONS,
  screenOf,
  TAKEN_RECHECK_MS,
} from '@/platform/desktop';
import { CaptureError } from '@/platform/errors';
import { domError, fakeStream, fakeTrack, stubDisplayMedia } from './fakeMedia';

/** Desktop platforms built from fake bridges, as the shell's preload script would expose them. */
const mac = createDesktopPlatform({ version: '1.2.3', os: 'mac' });
const windows = createDesktopPlatform({ version: '1.2.3', os: 'windows' });

describe('createDesktopPlatform', () => {
  it('reports kind, version and os from the bridge, and opens sessions directly', () => {
    expect(mac.kind).toBe('desktop');
    expect(mac.offersPlatformChoice).toBe(false);
    expect(mac.version).toBe('1.2.3');
    expect(mac.os).toBe('mac');
  });

  it('getMicStream opens the microphone with getUserMedia', async () => {
    const fakeMic = { id: 'mic' } as unknown as MediaStream;
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(fakeMic) },
    });
    await expect(mac.getMicStream()).resolves.toBe(fakeMic);
  });

  it('compact view and protection go through the Day 5 bridge; an older shell is unsupported', async () => {
    const openCompactView = vi.fn(async () => undefined);
    const closeCompactView = vi.fn(async () => undefined);
    const setShareProtection = vi.fn(async (on: boolean) => ({ on, supported: true }));
    const getShareProtection = vi.fn(async () => ({ on: true, supported: true }));
    const platform = createDesktopPlatform({
      version: '1',
      os: 'windows',
      openCompactView,
      closeCompactView,
      setShareProtection,
      getShareProtection,
    });
    await platform.openCompactView('s1');
    await platform.closeCompactView();
    expect(openCompactView).toHaveBeenCalledWith('s1');
    expect(closeCompactView).toHaveBeenCalled();
    expect(await platform.setShareProtection(false)).toEqual({ on: false, supported: true });
    expect(await platform.getShareProtection()).toEqual({ on: true, supported: true });
    // A desktop app from before Day 5.
    const error = (await mac.openCompactView('s1').catch((e: unknown) => e)) as CaptureError;
    expect(error.code).toBe('not-supported');
    await expect(mac.closeCompactView()).resolves.toBeUndefined();
    expect(await mac.getShareProtection()).toEqual({ on: false, supported: false });
  });

  it('onHotkey listens for the in-page shortcuts with Ctrl, and Command (⌘) on a Mac (ADR-0139)', () => {
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    const onMac = vi.fn();
    const onWindows = vi.fn();
    const stops = [mac.onHotkey(onMac), windows.onHotkey(onWindows)];
    /**
     * A keydown of Ctrl+Alt+Left (the previous answer) with one modifier.
     *
     * @param meta True for ⌘ (the Windows key), false for Ctrl.
     * @returns The event.
     */
    const left = (meta: boolean) =>
      Object.assign(new Event('keydown'), {
        key: 'ArrowLeft',
        code: 'ArrowLeft',
        ctrlKey: !meta,
        metaKey: meta,
        shiftKey: false,
        altKey: true,
        repeat: false,
      });
    // With Ctrl on Windows; ⌃ is no shortcut on a Mac (Mac 1.8.1 and 1.8.2 used it).
    target.dispatchEvent(left(false));
    expect(onWindows).toHaveBeenCalledWith('prev', 'page');
    expect(onMac).not.toHaveBeenCalled();
    // With ⌘ on a Mac; with the Windows key on Windows it is no shortcut.
    target.dispatchEvent(left(true));
    expect(onMac).toHaveBeenCalledWith('prev', 'page');
    expect(onMac).toHaveBeenCalledTimes(1);
    expect(onWindows).toHaveBeenCalledTimes(1);
    for (const stop of stops) stop();
  });
});

describe('createDesktopPlatform: the full call window (v1.0.4, ADR-0040)', () => {
  it('asks the shell, which brings it forward and hides the overlay', async () => {
    const showCallWindow = vi.fn(async () => undefined);
    const closeCompactView = vi.fn(async () => undefined);
    const platform = createDesktopPlatform({
      version: '1.0.4',
      os: 'windows',
      showCallWindow,
      closeCompactView,
    });
    await platform.showCallWindow();
    expect(showCallWindow).toHaveBeenCalledOnce();
    expect(closeCompactView).not.toHaveBeenCalled();
  });

  it('on an older shell, closes the overlay: that brings the main window back', async () => {
    const closeCompactView = vi.fn(async () => undefined);
    const platform = createDesktopPlatform({ version: '1.0.3', os: 'windows', closeCompactView });
    await platform.showCallWindow();
    expect(closeCompactView).toHaveBeenCalledOnce();
  });

  it('on a shell with neither, does nothing', async () => {
    const platform = createDesktopPlatform({ version: '0.1.0', os: 'windows' });
    await expect(platform.showCallWindow()).resolves.toBeUndefined();
  });
});

describe('desktop getOtherSideStream', () => {
  it('asks for audio + video, stops the video track at once, and returns system audio', async () => {
    const video = fakeTrack('video');
    const audio = fakeTrack('audio');
    const getDisplayMedia = stubDisplayMedia(async () => fakeStream([video, audio]));
    const result = await windows.getOtherSideStream();
    expect(getDisplayMedia).toHaveBeenCalledWith(DESKTOP_DISPLAY_OPTIONS);
    // v1.4 (ADR-0062): the other side's sound is not processed like a microphone.
    expect(DESKTOP_DISPLAY_OPTIONS.audio).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
    expect(video.stop).toHaveBeenCalled();
    expect(result.source).toBe('system-loopback');
    expect(result.stream.getVideoTracks()).toHaveLength(0);
    expect(result.stream.getAudioTracks()).toEqual([audio]);
    expect(audio.stop).not.toHaveBeenCalled();
  });

  it('reports no audio track (macOS before 14.2, ADR-0111) as not-supported, pointing to the browser path', async () => {
    stubDisplayMedia(async () => fakeStream([fakeTrack('video')]));
    const error = await mac.getOtherSideStream().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CaptureError);
    expect(error).toMatchObject({ code: 'not-supported' });
    expect((error as Error).message).toMatch(/macOS 14\.2 or later.*Chrome/);
  });

  it('reports an audio track that arrived ended (macOS permission) as permission-denied', async () => {
    const audio = fakeTrack('audio', 'ended');
    stubDisplayMedia(async () => fakeStream([fakeTrack('video'), audio]));
    const error = await mac.getOtherSideStream().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'permission-denied' });
    expect((error as Error).message).toMatch(/Screen & System Audio Recording/);
  });

  it('reports a refused request (the shell said no) as permission-denied', async () => {
    stubDisplayMedia(async () => {
      throw domError('AbortError');
    });
    await expect(windows.getOtherSideStream()).rejects.toMatchObject({ code: 'permission-denied' });
    stubDisplayMedia(async () => {
      throw domError('NotAllowedError', 'Permission denied');
    });
    await expect(windows.getOtherSideStream()).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('desktop onHotkey with the Day 4 shell', () => {
  it('turns the global shortcuts on, forwards them once, reports taken ones, and releases them', async () => {
    vi.stubGlobal('window', new EventTarget());
    let forward: ((action: 'answer' | 'next') => void) | null = null;
    const stopBridge = vi.fn();
    const setHotkeysEnabled = vi.fn(async (on: boolean) =>
      on
        ? [
            { action: 'answer' as const, accelerator: 'CommandOrControl+Enter', registered: true },
            {
              action: 'overlay-left' as const,
              accelerator: 'CommandOrControl+Alt+Left',
              registered: false,
            },
            // ADR-0110 (amended 25 Nov 2026): one the page handles too, which then still works in front.
            {
              action: 'next' as const,
              accelerator: 'CommandOrControl+Right',
              registered: false,
            },
          ]
        : [],
    );
    const platform = createDesktopPlatform({
      version: '1.2.3',
      os: 'windows',
      setHotkeysEnabled,
      onHotkey: (handler) => {
        forward = handler;
        return stopBridge;
      },
    });
    const handler = vi.fn();
    const onTaken = vi.fn();
    const stop = platform.onHotkey(handler, onTaken);
    expect(setHotkeysEnabled).toHaveBeenCalledWith(true);
    // ADR-0110 (amended 25 Nov 2026): taken ones the page handles (they still work in front) first, then the
    // ones with no page fallback (the overlay's moves), which do not work at all. ADR-0055 (amended 26 Nov
    // 2026): then every taken one by its action.
    await vi.waitFor(() =>
      expect(onTaken).toHaveBeenCalledWith(
        ['Ctrl+→'],
        null,
        ['Ctrl+Alt+←'],
        ['overlay-left', 'next'],
        // ADR-0149: no key apps reported (a Windows shell never reports them).
        [],
      ),
    );
    forward!('answer');
    // The same key press also reaching the page counts once.
    (window as unknown as EventTarget).dispatchEvent(
      Object.assign(new Event('keydown'), {
        key: 'Enter',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        repeat: false,
      }),
    );
    forward!('next');
    // ADR-0145: each with where it came from (the in-page copy of the same press is dropped).
    expect(handler.mock.calls).toEqual([
      ['answer', 'global'],
      ['next', 'global'],
    ]);
    stop();
    expect(stopBridge).toHaveBeenCalled();
    expect(setHotkeysEnabled).toHaveBeenLastCalledWith(false);
  });

  it('labels accelerators the way each OS shows them', () => {
    expect(acceleratorLabel('CommandOrControl+Enter', 'windows')).toBe('Ctrl+Enter');
    expect(acceleratorLabel('CommandOrControl+Shift+Enter', 'mac')).toBe('⌘⇧Enter');
    expect(acceleratorLabel('CommandOrControl+Right', 'mac')).toBe('⌘→');
    // ADR-0110: the Mac keys name ⌃, ⌥ and ⌘ themselves.
    expect(acceleratorLabel('Control+Alt+Left', 'mac')).toBe('⌃⌥←');
    expect(acceleratorLabel('Control+Command+Right', 'mac')).toBe('⌃⌘→');
    expect(acceleratorLabel('CommandOrControl+Alt+K', 'windows')).toBe('Ctrl+Alt+K');
  });
});

describe('desktop captureScreenshot', () => {
  it('returns the shell PNG as a Blob; an older shell (1.7.4 / 1.8.0) names no screen', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const capture = vi.fn(async () => ({ ok: true as const, png, width: 4, height: 1, ms: 5 }));
    const platform = createDesktopPlatform({
      version: '1.7.4',
      os: 'windows',
      captureScreenshot: capture,
    });
    const { image, screen } = await platform.captureScreenshot();
    expect(image.type).toBe('image/png');
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(png);
    expect(screen).toBeNull();
    // Called exactly as before (no argument) when the page asks for no other screen.
    expect(capture).toHaveBeenCalledWith();
  });

  it('Mac 1.8.1 / Windows 1.7.5: returns the screen, and asks for the next one for "Wrong screen?"', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const screen = { id: '2779098405', number: 2, count: 2, picked: 'pointer' as const };
    const capture = vi.fn(async (_request?: { notDisplayId?: string }) => ({
      ok: true as const,
      png,
      width: 4,
      height: 1,
      ms: 5,
      screen,
    }));
    const platform = createDesktopPlatform({
      version: '1.7.5',
      os: 'windows',
      captureScreenshot: capture,
    });
    expect((await platform.captureScreenshot()).screen).toEqual(screen);
    await platform.captureScreenshot({ notDisplayId: '2779098405' });
    expect(capture).toHaveBeenLastCalledWith({ notDisplayId: '2779098405' });
  });

  it('screenOf() keeps only a well-formed screen', () => {
    const good = { id: '1', number: 1, count: 2, picked: 'other' };
    expect(screenOf(good)).toEqual(good);
    expect(screenOf(undefined)).toBeNull();
    expect(screenOf({ ...good, number: 3 })).toBeNull();
    expect(screenOf({ ...good, number: 0 })).toBeNull();
    expect(screenOf({ ...good, picked: 'guess' })).toBeNull();
    expect(screenOf({ ...good, id: 1 })).toBeNull();
    expect(screenOf({ ...good, id: 'x'.repeat(21) })).toBeNull();
  });

  it('maps the shell failures and an old shell to typed errors', async () => {
    const codes = async (bridge: Parameters<typeof createDesktopPlatform>[0]) =>
      (
        (await createDesktopPlatform(bridge)
          .captureScreenshot()
          .catch((e: unknown) => e)) as CaptureError
      ).code;
    expect(await codes({ version: '1', os: 'mac' })).toBe('not-supported');
    expect(
      await codes({
        version: '1',
        os: 'mac',
        captureScreenshot: async () => ({ ok: false, code: 'permission-denied' }),
      }),
    ).toBe('permission-denied');
    expect(
      await codes({
        version: '1',
        os: 'windows',
        captureScreenshot: async () => ({ ok: false, code: 'no-screen' }),
      }),
    ).toBe('failed');
  });
});

describe('createDesktopPlatform: accurate transcription (v1.0.1, ADR-0034)', () => {
  it('has no accurate engine in a desktop app without the four methods', () => {
    expect(windows.accurate).toBeNull();
  });

  it('passes calls to the shell, and turns a failed transcription into "engine"', async () => {
    const status = { state: 'ready' as const, receivedBytes: 1, totalBytes: 1 };
    const platform = createDesktopPlatform({
      version: '1.0.1',
      os: 'windows',
      accurateStatus: vi.fn(async () => status),
      accurateDownload: vi.fn(async () => status),
      accurateRemove: vi.fn(async () => status),
      accurateTranscribe: vi.fn(async () => {
        throw new Error('ipc closed');
      }),
    });
    expect(await platform.accurate?.status()).toEqual(status);
    expect(await platform.accurate?.transcribe(new Float32Array(16_000))).toEqual({
      ok: false,
      code: 'engine',
    });
  });
});

describe('createDesktopPlatform: overlay placement, resizing and modes (v1.0.2, ADR-0035)', () => {
  it('a shell without the methods: no placement, no preset, and modes fall back to collapse', async () => {
    const setOverlayCollapsed = vi.fn(async () => undefined);
    const platform = createDesktopPlatform({
      version: '1.0.1',
      os: 'windows',
      setOverlayCollapsed,
    });
    expect(platform.overlayPlacement()).toBe(false);
    expect(await platform.getOverlayPreset()).toBeNull();
    platform.placeOverlay('top-right');
    platform.resizeOverlay({ phase: 'start', edge: 'e', dx: 0, dy: 0 });
    platform.setOverlayMode('collapsed');
    platform.setOverlayMode('script');
    platform.setOverlayMode('full');
    expect(setOverlayCollapsed.mock.calls).toEqual([[true], [false]]);
  });

  it('a 1.0.2 shell: passes each call through, and a failed one stays quiet', async () => {
    const bridge = {
      version: '1.0.2',
      os: 'windows' as const,
      placeOverlay: vi.fn(async () => undefined),
      getOverlayPreset: vi.fn(async () => 'bottom-center' as const),
      resizeOverlay: vi.fn(async () => {
        throw new Error('ipc closed');
      }),
      setOverlayMode: vi.fn(async () => undefined),
      setOverlayCollapsed: vi.fn(async () => undefined),
    };
    const platform = createDesktopPlatform(bridge);
    expect(platform.overlayPlacement()).toBe(true);
    platform.placeOverlay('top-right');
    expect(await platform.getOverlayPreset()).toBe('bottom-center');
    platform.resizeOverlay({ phase: 'move', edge: 'se', dx: 3, dy: 4 });
    platform.setOverlayMode('script-input');
    await Promise.resolve();
    expect(bridge.placeOverlay).toHaveBeenCalledWith('top-right');
    expect(bridge.resizeOverlay).toHaveBeenCalledWith({ phase: 'move', edge: 'se', dx: 3, dy: 4 });
    expect(bridge.setOverlayMode).toHaveBeenCalledWith('script-input');
    expect(bridge.setOverlayCollapsed).not.toHaveBeenCalled();
  });
});

describe('createDesktopPlatform: the icon and the chat shortcut (spec S13, S14)', () => {
  it('a 1.1.0 shell has neither: compact collapses, and the calls do nothing', () => {
    const platform = createDesktopPlatform({ version: '1.1.0', os: 'windows' });
    expect(platform.overlayIconMode()).toBe(false);
    expect(() => platform.moveOverlay(1, 2)).not.toThrow();
    expect(() => platform.setChatHotkey(true)).not.toThrow();
    // ADR-0166: an older shell has no Transcript hold.
    expect(() => platform.setTranscriptHotkey(true)).not.toThrow();
  });

  it('a 1.2.0 shell gets both, and a failed call stays quiet', () => {
    const bridge = {
      version: '1.2.0',
      os: 'windows' as const,
      moveOverlay: vi.fn(async () => {
        throw new Error('ipc closed');
      }),
      setChatHotkey: vi.fn(async () => undefined),
      setTranscriptHotkey: vi.fn(async () => undefined),
    };
    const platform = createDesktopPlatform(bridge);
    expect(platform.overlayIconMode()).toBe(true);
    platform.moveOverlay(3, 4);
    expect(bridge.moveOverlay).toHaveBeenCalledWith(3, 4);
    platform.setChatHotkey(true);
    expect(bridge.setChatHotkey).toHaveBeenCalledWith(true);
    platform.setTranscriptHotkey(true);
    expect(bridge.setTranscriptHotkey).toHaveBeenCalledWith(true);
  });
});

// ADR-0180 (amended 8 Dec 2026): the Compass key is asked for after the call's keys are on, and its result returned.
describe('createDesktopPlatform: the Compass key', () => {
  it("waits for the call's keys, then reports whether the shell holds it", async () => {
    vi.stubGlobal('window', new EventTarget());
    const order: string[] = [];
    let finishEnable: (statuses: never[]) => void = () => undefined;
    const setHotkeysEnabled = vi.fn((on: boolean) => {
      order.push(`keys:${on}`);
      return on ? new Promise<never[]>((resolve) => (finishEnable = resolve)) : Promise.resolve([]);
    });
    const setCompassHotkey = vi.fn(async (on: boolean) => {
      order.push(`compass:${on}`);
      return on
        ? { action: 'compass' as const, accelerator: 'CommandOrControl+Alt+C', registered: false }
        : null;
    });
    const platform = createDesktopPlatform({
      version: '2.0.0',
      os: 'windows',
      setHotkeysEnabled,
      setCompassHotkey,
      onHotkey: () => () => undefined,
    });
    const stop = platform.onHotkey(vi.fn());
    const held = platform.setCompassHotkey(true);
    await Promise.resolve();
    expect(setCompassHotkey).not.toHaveBeenCalled();
    finishEnable([]);
    expect(await held).toBe(false);
    expect(order).toEqual(['keys:true', 'compass:true']);
    expect(await platform.setCompassHotkey(false)).toBeNull();
    stop();
    vi.unstubAllGlobals();
  });

  it('an older shell (no result) or none at all reads as unknown', async () => {
    const old = createDesktopPlatform({
      version: '1.9.0',
      os: 'mac',
      setCompassHotkey: vi.fn(async () => undefined),
    });
    expect(await old.setCompassHotkey(true)).toBeNull();
    expect(
      await createDesktopPlatform({ version: '1.0.0', os: 'mac' }).setCompassHotkey(true),
    ).toBeNull();
  });
});

// ADR-0201: the Compass quick-question keys from any app, for the overlay's panel.
describe('createDesktopPlatform: the Compass quick-question keys', () => {
  it('asks the shell at once (no wait for the call keys) and passes its answer and presses on', async () => {
    let listener: ((number: number) => void) | null = null;
    const stopShell = vi.fn();
    const setCompassQuickKeys = vi.fn(async (on: boolean) => (on ? true : null));
    const platform = createDesktopPlatform({
      version: '1.7.27',
      os: 'windows',
      setCompassQuickKeys,
      onCompassQuick: (handler) => {
        listener = handler;
        return stopShell;
      },
    });
    expect(await platform.setCompassQuickKeys(true)).toBe(true);
    expect(setCompassQuickKeys).toHaveBeenCalledExactlyOnceWith(true);
    expect(await platform.setCompassQuickKeys(false)).toBeNull();
    const handler = vi.fn();
    const stop = platform.onCompassQuick(handler);
    listener!(3);
    expect(handler).toHaveBeenCalledExactlyOnceWith(3);
    stop();
    expect(stopShell).toHaveBeenCalledOnce();
  });

  it('an older shell (no methods) or a failing one holds nothing and sends nothing', async () => {
    const old = createDesktopPlatform({ version: '1.7.26', os: 'windows' });
    expect(await old.setCompassQuickKeys(true)).toBeNull();
    expect(() => old.onCompassQuick(vi.fn())()).not.toThrow();
    const failing = createDesktopPlatform({
      version: '1.7.27',
      os: 'windows',
      setCompassQuickKeys: vi.fn(async () => {
        throw new Error('ipc');
      }),
    });
    expect(await failing.setCompassQuickKeys(true)).toBeNull();
  });
});

describe("createDesktopPlatform: the link's one-time code (ADR-0052)", () => {
  it('passes a well-formed code from a 1.3.0 shell, and nothing else', async () => {
    const code = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
    const consumeLinkCode = vi.fn(async (): Promise<string | null> => code);
    const platform = createDesktopPlatform({ version: '1.3.0', os: 'windows', consumeLinkCode });
    expect(await platform.consumeLinkCode()).toBe(code);
    consumeLinkCode.mockResolvedValueOnce('not a code');
    expect(await platform.consumeLinkCode()).toBeNull();
    consumeLinkCode.mockRejectedValueOnce(new Error('ipc closed'));
    expect(await platform.consumeLinkCode()).toBeNull();
  });

  it('an older shell has none', async () => {
    const platform = createDesktopPlatform({ version: '1.2.0', os: 'windows' });
    expect(await platform.consumeLinkCode()).toBeNull();
  });
});

describe('createDesktopPlatform: home panel and stacked overlay (v1.1.0, ADR-0041)', () => {
  it('a shell before 1.1.0: no home panel, no panels, and every call does nothing', () => {
    const platform = createDesktopPlatform({ version: '1.0.4', os: 'windows' });
    expect(platform.hasHomePanel()).toBe(false);
    expect(platform.overlayFitsPanels()).toBe(false);
    // In this window, as an older shell expects: it has no other window to use.
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    platform.openPagesWindow('/settings');
    expect(assign).toHaveBeenCalledWith('/settings');
    vi.unstubAllGlobals();
    expect(() => platform.windowControl('close')).not.toThrow();
    expect(() =>
      platform.setOverlayLayout({ transcript: true, answer: false, popupHeight: 0 }),
    ).not.toThrow();
    expect(() => platform.onSnapZone(() => undefined)()).not.toThrow();
  });

  it('a 1.1.0 shell: passes each call through, and a failed one stays quiet', async () => {
    const bridge = {
      version: '1.1.0',
      os: 'windows' as const,
      openPagesWindow: vi.fn(async () => undefined),
      windowControl: vi.fn(async () => {
        throw new Error('ipc closed');
      }),
      setOverlayLayout: vi.fn(async () => undefined),
      onSnapZone: vi.fn(() => () => undefined),
    };
    const platform = createDesktopPlatform(bridge);
    expect(platform.hasHomePanel()).toBe(true);
    expect(platform.overlayFitsPanels()).toBe(true);
    platform.openPagesWindow('/settings');
    expect(bridge.openPagesWindow).toHaveBeenCalledWith('/settings');
    platform.windowControl('minimize');
    expect(bridge.windowControl).toHaveBeenCalledWith('minimize');
    const layout = { transcript: true, answer: true, popupHeight: 200, scale: 1.1 };
    platform.setOverlayLayout(layout);
    expect(bridge.setOverlayLayout).toHaveBeenCalledWith(layout);
    const handler = () => undefined;
    platform.onSnapZone(handler);
    expect(bridge.onSnapZone).toHaveBeenCalledWith(handler);
    // The rejected call above must not surface as an unhandled rejection.
    await new Promise((resolve) => setTimeout(resolve));
  });
});

describe('desktopMacPermissions (ADR-0111)', () => {
  /** The four permission methods a 1.8.0 shell has. */
  const methods = {
    macPermissions: vi.fn(async () => ({
      microphone: 'granted' as const,
      screen: 'denied' as const,
    })),
    requestMacPermission: vi.fn(async () => null),
    openMacPrivacySettings: vi.fn(async () => undefined),
    relaunchApp: vi.fn(async () => undefined),
  };

  it('is there in a 1.8.0 shell on a Mac, and passes each call through', async () => {
    const host = desktopMacPermissions({ version: '1.8.0', os: 'mac', ...methods })!;
    await expect(host.read()).resolves.toEqual({ microphone: 'granted', screen: 'denied' });
    await host.request('screen');
    expect(methods.requestMacPermission).toHaveBeenCalledWith('screen');
    await host.openSettings('microphone');
    expect(methods.openMacPrivacySettings).toHaveBeenCalledWith('microphone');
    await host.relaunch();
    expect(methods.relaunchApp).toHaveBeenCalled();
  });

  it('is null on Windows and in an older shell', () => {
    expect(desktopMacPermissions({ version: '1.8.0', os: 'windows', ...methods })).toBeNull();
    expect(desktopMacPermissions({ version: '1.7.3', os: 'mac' })).toBeNull();
    expect(createDesktopPlatform({ version: '1.7.3', os: 'mac' }).macPermissions).toBeNull();
  });
});

describe('desktop onHotkey: a taken key that comes free, and the Mac key apps (ADR-0149)', () => {
  it('asks the shell again while a key is taken, and clears the warning once it is held', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', new EventTarget());
    let held = false;
    const statuses = () => [
      { action: 'answer' as const, accelerator: 'CommandOrControl+Enter', registered: held },
    ];
    const platform = createDesktopPlatform({
      version: '1.7.7',
      os: 'windows',
      setHotkeysEnabled: vi.fn(async (on: boolean) => (on ? statuses() : [])),
      checkHotkeys: vi.fn(async () => statuses()),
      onHotkey: () => () => undefined,
    });
    const onTaken = vi.fn();
    const stop = platform.onHotkey(vi.fn(), onTaken);
    await vi.waitFor(() => expect(onTaken).toHaveBeenCalledTimes(1));
    expect(onTaken.mock.calls[0]![1]).toBe('Ctrl+Enter');
    // The shell took the key back (its own retry): the next check clears the warning.
    held = true;
    await vi.advanceTimersByTimeAsync(TAKEN_RECHECK_MS);
    expect(onTaken).toHaveBeenLastCalledWith([], null, [], [], []);
    stop();
    vi.useRealTimers();
  });

  it('passes the key apps a Mac shell names on the Answer key', async () => {
    vi.stubGlobal('window', new EventTarget());
    const platform = createDesktopPlatform({
      version: '1.8.4',
      os: 'mac',
      setHotkeysEnabled: vi.fn(async (on: boolean) =>
        on
          ? [
              {
                action: 'answer' as const,
                accelerator: 'Command+Enter',
                registered: true,
                sharedWith: ['ParakeetAI'],
              },
            ]
          : [],
      ),
      onHotkey: () => () => undefined,
    });
    const onTaken = vi.fn();
    platform.onHotkey(vi.fn(), onTaken);
    await vi.waitFor(() => expect(onTaken).toHaveBeenCalledWith([], null, [], [], ['ParakeetAI']));
  });
});

describe('desktopUpdates (ADR-0186)', () => {
  const state = {
    phase: 'ready' as const,
    running: '1.7.25',
    version: '1.7.26',
    percent: null,
    error: null,
    busy: null,
  };
  /** The four update methods a Windows 1.7.25 / Mac 1.8.22 shell has. */
  const methods = {
    getUpdateState: vi.fn(async () => state),
    onUpdateState: vi.fn(() => () => undefined),
    checkForUpdates: vi.fn(async () => state),
    restartToUpdate: vi.fn(async () => 'waiting' as const),
  };

  it('passes each call through in a shell that has the four methods', async () => {
    const host = desktopUpdates({ version: '1.7.25', os: 'windows', ...methods })!;
    await expect(host.get()).resolves.toEqual(state);
    const handler = vi.fn();
    host.subscribe(handler);
    expect(methods.onUpdateState).toHaveBeenCalledWith(handler);
    await expect(host.check()).resolves.toEqual(state);
    await expect(host.restart()).resolves.toBe('waiting');
  });

  it('is null in an older shell (the notice then compares versions with the feeds)', () => {
    expect(desktopUpdates({ version: '1.7.24', os: 'windows' })).toBeNull();
    expect(
      desktopUpdates({ version: '1.8.21', os: 'mac', getUpdateState: methods.getUpdateState }),
    ).toBeNull();
    expect(createDesktopPlatform({ version: '1.7.24', os: 'windows' }).updates).toBeNull();
  });
});
