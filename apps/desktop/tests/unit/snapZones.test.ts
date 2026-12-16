/**
 * Tests for apps/desktop/src/snapZones.ts (v1.1.0, ADR-0041; v1.3.0, ADR-0056), with Electron faked: six
 * zones in a 2 × 3 grid, 16 DIPs from the work area's edges; which one the pointer is on (zoneAt); a
 * see-through window that takes no clicks and never takes focus; a drag shows the zones and highlights
 * the position a drop would take; ADR-0197: that is the zone under the pointer, or between the zones the position
 * nearest to the overlay; a press that moves nothing is no drop; the overlay keeps the size the drag started with;
 * the zones follow the overlay onto another display; a Mac drag ends when the mouse button comes up, however long the
 * mouse rests (a quiet moment only where the button cannot be read); ADR-0120: on macOS the zones join every Space, full-screen
 * ones too (once, when the window is made), and on Windows nothing changes.
 */
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SNAP_ZONE_CHANNEL } from '../../src/channels';
import {
  createSnapZones,
  droppedOn,
  snapWindowOptions,
  snapZones,
  zoneAt,
} from '../../src/snapZones';

/** A display's work area. */
const AREA = { x: 0, y: 0, width: 1920, height: 1040 };

/** A second display's work area, to the right of the first. */
const SECOND = { x: 1920, y: 0, width: 1280, height: 984 };

/** The overlay's size in these tests. */
const SIZE = { width: 680, height: 660 };

/** A fake window. */
class FakeWindow {
  destroyed = false;
  isDestroyed = () => this.destroyed;
  loadURL = vi.fn(async (_url: string) => undefined);
  showInactive = vi.fn();
  hide = vi.fn();
  setIgnoreMouseEvents = vi.fn();
  setAlwaysOnTop = vi.fn();
  setVisibleOnAllWorkspaces = vi.fn();
  setBounds = vi.fn();
  close = vi.fn(() => {
    this.destroyed = true;
  });
  webContents = { send: vi.fn() };
}

/**
 * The zones with faked parts. The overlay's bounds and the pointer can be changed to drag it.
 *
 * @param platform process.platform.
 * @param watched  True when the mouse button can be watched (ADR-0197, a Mac).
 * @returns The zones and what they were given.
 */
function setup(platform: NodeJS.Platform = 'win32', watched = false) {
  vi.useFakeTimers();
  const windows: FakeWindow[] = [];
  const options: BrowserWindowConstructorOptions[] = [];
  const bounds = { x: 620, y: 16, width: 680, height: 660 };
  // On no zone until a test moves it.
  const pointer = { x: 960, y: 520 };
  const snapTo = vi.fn();
  /** Says the mouse button came up (true), or that nobody can tell (false); null when it is not watched. */
  let release: ((released: boolean) => void) | null = null;
  const stopWatch = vi.fn();
  const zones = createSnapZones({
    createWindow: (next) => {
      options.push(next);
      const window = new FakeWindow();
      windows.push(window);
      return window as unknown as BrowserWindow;
    },
    screen: {
      getDisplayMatching: (rect: { x: number }) => ({
        workArea: rect.x >= SECOND.x ? SECOND : AREA,
      }),
      getCursorScreenPoint: () => ({ ...pointer }),
    } as never,
    kiteUrl: 'https://kite.example/',
    preloadPath: '/preload.js',
    appVersion: '1.3.0',
    platform,
    snapTo,
    ...(watched
      ? {
          watchRelease: (onEnd: (released: boolean) => void) => {
            release = onEnd;
            return stopWatch;
          },
        }
      : {}),
  });
  const overlay = {
    getBounds: () => ({ ...bounds }),
    moveTop: vi.fn(),
    isDestroyed: () => false,
  } as unknown as BrowserWindow;
  return {
    zones,
    windows,
    options,
    bounds,
    pointer,
    snapTo,
    overlay,
    stopWatch,
    release: (released: boolean) => release?.(released),
  };
}

afterEach(() => vi.useRealTimers());

describe('snapZones', () => {
  it('gives the top row then the bottom row, left to right, 16 from the edges, at most 320 tall', () => {
    expect(snapZones(AREA, 680, 660)).toEqual([
      { preset: 'top-left', rect: { x: 16, y: 16, width: 618, height: 320 } },
      { preset: 'top-center', rect: { x: 651, y: 16, width: 618, height: 320 } },
      { preset: 'top-right', rect: { x: 1286, y: 16, width: 618, height: 320 } },
      { preset: 'bottom-left', rect: { x: 16, y: 704, width: 618, height: 320 } },
      { preset: 'bottom-center', rect: { x: 651, y: 704, width: 618, height: 320 } },
      { preset: 'bottom-right', rect: { x: 1286, y: 704, width: 618, height: 320 } },
    ]);
  });

  it('keeps a shorter overlay at its own height', () => {
    expect(snapZones(AREA, 680, 108)[0]?.rect.height).toBe(108);
  });

  it('keeps the rows apart on a short screen', () => {
    const zones = snapZones({ x: 0, y: 0, width: 1280, height: 600 }, 680, 600);
    const top = zones[0]!.rect;
    const bottom = zones[3]!.rect;
    expect(top.y + top.height).toBeLessThan(bottom.y);
  });
});

describe('zoneAt', () => {
  const zones = snapZones(AREA, 680, 108);

  it('finds the zone under the pointer, or none', () => {
    expect(zoneAt(zones, { x: 30, y: 30 })).toBe('top-left');
    expect(zoneAt(zones, { x: 960, y: 100 })).toBe('top-center');
    expect(zoneAt(zones, { x: 1800, y: 30 })).toBe('top-right');
    expect(zoneAt(zones, { x: 1800, y: 1000 })).toBe('bottom-right');
    expect(zoneAt(zones, { x: 960, y: 500 })).toBeNull();
  });

  it('keeps the ghosts apart however wide the overlay is', () => {
    const [left, centre, right] = snapZones({ x: 0, y: 0, width: 1280, height: 720 }, 680, 108);
    expect(left!.rect.x + left!.rect.width).toBeLessThan(centre!.rect.x);
    expect(centre!.rect.x + centre!.rect.width).toBeLessThan(right!.rect.x);
  });

  it('gives the nearest centre if zones ever overlap', () => {
    const overlapping = [
      { preset: 'top-left' as const, rect: { x: 0, y: 0, width: 700, height: 100 } },
      { preset: 'top-center' as const, rect: { x: 600, y: 0, width: 700, height: 100 } },
    ];
    expect(zoneAt(overlapping, { x: 620, y: 30 })).toBe('top-left');
    expect(zoneAt(overlapping, { x: 680, y: 30 })).toBe('top-center');
  });
});

describe('droppedOn (ADR-0197)', () => {
  /** A wide overlay (the owner's report) on a small display: 876 of 1280 DIPs. */
  const area = { x: 0, y: 0, width: 1280, height: 720 };
  const size = { width: 876, height: 136 };
  const start = { x: 202, y: 16, ...size };
  const zones = snapZones(area, size.width, size.height);

  /**
   * The middle of a zone.
   *
   * @param preset The zone.
   * @returns The point.
   */
  const middle = (preset: string) => {
    const { rect } = zones.find((zone) => zone.preset === preset)!;
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  };

  /**
   * Drops the overlay with the pointer at a point, held where it was grabbed.
   *
   * @param grab    The pointer when the drag started.
   * @param pointer The pointer at the drop.
   * @returns The position it takes.
   */
  const drop = (grab: { x: number; y: number }, pointer: { x: number; y: number }) =>
    droppedOn({
      zones,
      area,
      start,
      startZone: zoneAt(zones, grab),
      bounds: { ...start, x: start.x + pointer.x - grab.x, y: start.y + pointer.y - grab.y },
      pointer,
    });

  it.each([
    ['its left end', { x: 293, y: 40 }],
    ['its middle', { x: 640, y: 40 }],
    ['the move icon', { x: 807, y: 40 }],
    ['its right end', { x: 985, y: 40 }],
  ])('held by %s, goes to every zone the pointer is dropped on', (_name, grab) => {
    for (const { preset } of zones) {
      if (preset === 'top-center') continue;
      expect(drop(grab, middle(preset))).toBe(preset);
    }
  });

  it('a wide overlay held by one end does not jump to the zone the pointer happens to start on', () => {
    // The pointer is on the top-left zone from the start.
    const grab = { x: 293, y: 40 };
    expect(zoneAt(zones, grab)).toBe('top-left');
    expect(drop(grab, { x: 290, y: 60 })).toBe('top-center');
    expect(drop(grab, { x: 293, y: 120 })).toBe('top-center');
  });

  it('between the zones, takes the position nearest to the overlay', () => {
    expect(drop({ x: 640, y: 40 }, { x: 640, y: 300 })).toBe('top-center');
    expect(drop({ x: 640, y: 40 }, { x: 640, y: 420 })).toBe('bottom-center');
  });
});

describe('snapWindowOptions', () => {
  it('is see-through, always on top, never focused and fills the work area', () => {
    const options = snapWindowOptions(AREA, '/p.js', '1.1.0');
    expect(options).toMatchObject({
      ...AREA,
      frame: false,
      transparent: true,
      focusable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
    });
    expect(options.webPreferences).toMatchObject({ contextIsolation: true, sandbox: true });
  });
});

describe('a drag', () => {
  it('shows the six zones in a window that takes no clicks, with the overlay on top', () => {
    const { zones, windows, overlay } = setup();
    zones.moving(overlay);
    const window = windows[0]!;
    expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
    expect(window.showInactive).toHaveBeenCalled();
    const url = new URL(window.loadURL.mock.calls[0]![0]);
    expect(url.pathname).toBe('/overlay-zones');
    expect(url.searchParams.get('zones')?.split(';')).toEqual([
      'top-left,16,16,618,320',
      'top-center,651,16,618,320',
      'top-right,1286,16,618,320',
      'bottom-left,16,704,618,320',
      'bottom-center,651,704,618,320',
      'bottom-right,1286,704,618,320',
    ]);
    expect(overlay.moveTop).toHaveBeenCalled();
  });

  it('highlights the position nearest to the overlay, once per change', () => {
    const { zones, windows, bounds, overlay } = setup();
    zones.moving(overlay);
    const send = windows[0]!.webContents.send;
    vi.advanceTimersByTime(60);
    expect(send).toHaveBeenCalledExactlyOnceWith(SNAP_ZONE_CHANNEL, 'top-center');
    vi.advanceTimersByTime(200);
    expect(send).toHaveBeenCalledTimes(1);
    bounds.x = 1100;
    bounds.y = 300;
    vi.advanceTimersByTime(60);
    expect(send).toHaveBeenLastCalledWith(SNAP_ZONE_CHANNEL, 'bottom-right');
  });

  it('between the zones, snaps to the nearest position, and hides the zones', () => {
    const { zones, windows, bounds, snapTo, overlay } = setup();
    zones.moving(overlay);
    bounds.x = 40;
    bounds.y = 330;
    zones.moved();
    expect(snapTo).toHaveBeenCalledExactlyOnceWith('bottom-left', SIZE);
    expect(windows[0]!.hide).toHaveBeenCalled();
  });

  it('ignores a "moved" with no drag going on, as from a nudge or a jump', () => {
    const { zones, snapTo } = setup();
    zones.moved();
    expect(snapTo).not.toHaveBeenCalled();
  });

  it('follows the overlay onto another display and snaps there', () => {
    const { zones, windows, bounds, snapTo, overlay } = setup();
    zones.moving(overlay);
    bounds.x = 2230;
    bounds.y = 20;
    vi.advanceTimersByTime(60);
    expect(windows[0]!.setBounds).toHaveBeenLastCalledWith(SECOND);
    const url = new URL(windows[0]!.loadURL.mock.calls.at(-1)![0]);
    // Each zone is drawn relative to the second display's work area.
    expect(url.searchParams.get('zones')?.split(';')[0]).toBe('top-left,16,16,405,320');
    zones.moved();
    expect(snapTo).toHaveBeenCalledWith('top-center', SIZE);
  });

  it('reuses its window for the next drag', () => {
    const { zones, windows, overlay } = setup();
    zones.moving(overlay);
    zones.moved();
    zones.moving(overlay);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.setBounds).toHaveBeenCalledWith(AREA);
    expect(windows[0]!.loadURL).toHaveBeenCalledTimes(2);
  });

  it('ADR-0120: on macOS joins every Space, full-screen ones too, once; on Windows does not', () => {
    const mac = setup('darwin');
    mac.zones.moving(mac.overlay);
    mac.zones.moved();
    vi.advanceTimersByTime(400);
    mac.zones.moving(mac.overlay);
    expect(mac.windows).toHaveLength(1);
    expect(mac.windows[0]!.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(1);
    expect(mac.windows[0]!.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, {
      visibleOnFullScreen: true,
    });
    vi.useRealTimers();
    const windows = setup('win32');
    windows.zones.moving(windows.overlay);
    expect(windows.windows[0]!.setVisibleOnAllWorkspaces).not.toHaveBeenCalled();
  });

  it('on macOS, waits for a quiet moment, as "moved" fires all through a drag', () => {
    const { zones, bounds, snapTo, overlay } = setup('darwin');
    zones.moving(overlay);
    bounds.x = 10;
    bounds.y = 10;
    zones.moved();
    vi.advanceTimersByTime(100);
    zones.moved();
    vi.advanceTimersByTime(200);
    expect(snapTo).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(snapTo).toHaveBeenCalledWith('top-left', SIZE);
  });

  it('ADR-0197: highlights and takes the zone under the pointer, not the one nearest to the overlay', () => {
    const { zones, windows, bounds, pointer, snapTo, overlay } = setup();
    pointer.x = 700;
    pointer.y = 40;
    zones.moving(overlay);
    // Dropped on the bottom-left zone; the overlay's middle is still nearest to the bottom centre.
    pointer.x = 400;
    pointer.y = 800;
    bounds.x = 320;
    bounds.y = 776;
    vi.advanceTimersByTime(60);
    expect(windows[0]!.webContents.send).toHaveBeenLastCalledWith(SNAP_ZONE_CHANNEL, 'bottom-left');
    zones.moved();
    expect(snapTo).toHaveBeenCalledExactlyOnceWith('bottom-left', SIZE);
  });

  it('ADR-0197: a press that moves nothing is no drop', () => {
    const { zones, windows, snapTo, overlay } = setup();
    zones.moving(overlay);
    expect(zones.dragging()).toBe(true);
    zones.moved();
    expect(snapTo).not.toHaveBeenCalled();
    expect(zones.dragging()).toBe(false);
    expect(windows[0]!.hide).toHaveBeenCalled();
  });

  it('ADR-0197: keeps the size the drag started with, but not over a real change', () => {
    const { zones, bounds, snapTo, overlay } = setup();
    zones.moving(overlay);
    // What Windows reports at 150 %: a pixel more each way.
    Object.assign(bounds, { x: 40, y: 40, width: 681, height: 661 });
    zones.moved();
    expect(snapTo).toHaveBeenLastCalledWith('top-left', SIZE);
    Object.assign(bounds, SIZE);
    zones.moving(overlay);
    // An answer came in during the drag.
    Object.assign(bounds, { x: 1200, y: 20, height: 728 });
    zones.moved();
    expect(snapTo).toHaveBeenLastCalledWith('top-right', { width: 680, height: 728 });
  });

  it('ADR-0197: on macOS a rest during the drag does not end it; the mouse button coming up does', () => {
    const { zones, bounds, snapTo, overlay, release } = setup('darwin', true);
    zones.moving(overlay);
    bounds.x = 560;
    zones.moved();
    // The person holds the overlay still to line it up: it stays in the hand.
    vi.advanceTimersByTime(3_000);
    expect(snapTo).not.toHaveBeenCalled();
    expect(zones.dragging()).toBe(true);
    bounds.x = 60;
    zones.moved();
    release(true);
    vi.advanceTimersByTime(60);
    expect(snapTo).toHaveBeenCalledExactlyOnceWith('top-left', SIZE);
    expect(zones.dragging()).toBe(false);
  });

  it('ADR-0197: on macOS, when the button cannot be read, a quiet moment ends the drag as before', () => {
    const { zones, bounds, snapTo, overlay, release } = setup('darwin', true);
    zones.moving(overlay);
    bounds.x = 10;
    release(false);
    zones.moved();
    vi.advanceTimersByTime(200);
    expect(snapTo).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(snapTo).toHaveBeenCalledWith('top-left', SIZE);
  });

  it('ADR-0197: close() during a Mac drag stops watching the button', () => {
    const { zones, snapTo, overlay, stopWatch } = setup('darwin', true);
    zones.moving(overlay);
    zones.close();
    expect(stopWatch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(500);
    expect(snapTo).not.toHaveBeenCalled();
  });

  it('close() ends a drag and closes the window', () => {
    const { zones, windows, snapTo, overlay } = setup();
    zones.moving(overlay);
    zones.close();
    expect(windows[0]!.close).toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(snapTo).not.toHaveBeenCalled();
  });
});
