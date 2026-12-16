/**
 * Tests for apps/desktop/src/pageZoom.ts (ADR-0198): no window of the app zooms. The zoom keys (Ctrl or ⌘ with +, =,
 * −, _ or 0, the number pad's too) are stopped before the page and the menu in every window, the launch card
 * included; Ctrl with the wheel and pinching change nothing; a zoom level stored by an earlier version is put back to
 * 100 % when a window opens; and every other shortcut of the app passes untouched.
 */
import { EventEmitter } from 'node:events';
import type { App, Input } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  ASK_KITE_HOTKEY,
  DEFAULT_GLOBAL_HOTKEYS,
  LEGACY_CONFLICT_HOTKEYS,
  TRANSCRIPT_HOTKEY,
} from '@kite/shared';
import { isZoomKey, lockZoom, lockZoomEverywhere } from '../../src/pageZoom';

/** A fake window's web contents: its events, its zoom level and its pinch limits. */
class FakeContents extends EventEmitter {
  /** The zoom level (0 is 100 %). */
  level: number;
  /** Records the pinch limits. */
  setVisualZoomLevelLimits = vi.fn(async () => undefined);
  /** Whether the window is gone. */
  gone = false;

  /**
   * @param level The level Chromium stored for the site.
   */
  constructor(level = 0) {
    super();
    this.level = level;
  }

  /** @returns The zoom level now. */
  getZoomLevel() {
    return this.level;
  }

  /** @param level The new zoom level. */
  setZoomLevel(level: number) {
    this.level = level;
  }

  /** @returns True once the window is gone. */
  isDestroyed() {
    return this.gone;
  }

  /**
   * Presses a key in the window.
   *
   * @param input The key press.
   * @returns True when the press was stopped (it reaches neither the page nor the menu).
   */
  press(input: Partial<Input>): boolean {
    const event = { preventDefault: vi.fn() };
    this.emit('before-input-event', event, key(input));
    return event.preventDefault.mock.calls.length > 0;
  }
}

/**
 * A key press with nothing held, changed by what is given.
 *
 * @param input What differs.
 * @returns The press, as Electron gives it.
 */
function key(input: Partial<Input>): Input {
  return {
    type: 'keyDown',
    key: '',
    code: '',
    control: false,
    meta: false,
    alt: false,
    shift: false,
    isAutoRepeat: false,
    ...input,
  } as Input;
}

/** Every zoom key, as the main keys and the number pad give them. */
const ZOOM_KEYS: readonly Partial<Input>[] = [
  { key: '=', code: 'Equal' },
  { key: '+', code: 'Equal', shift: true },
  { key: '-', code: 'Minus' },
  { key: '_', code: 'Minus', shift: true },
  { key: '0', code: 'Digit0' },
  { key: '+', code: 'NumpadAdd' },
  { key: '-', code: 'NumpadSubtract' },
  { key: '0', code: 'Numpad0' },
  // Num Lock off.
  { key: 'Insert', code: 'Numpad0' },
  // A French keyboard's 0 key, and a German one's plus key.
  { key: 'à', code: 'Digit0' },
  { key: '+', code: 'BracketRight' },
];

/** The windows the app makes, by what they show. */
const WINDOWS = ['launch card', 'call window', 'overlay with Compass', 'Settings', 'sign-in'];

describe('lockZoomEverywhere', () => {
  it.each(WINDOWS)('%s: the zoom keys do nothing, with Ctrl or with ⌘', (name) => {
    const app = new EventEmitter();
    lockZoomEverywhere(app as unknown as App);
    const contents = new FakeContents();
    app.emit('web-contents-created', {}, contents);
    for (const pressed of ZOOM_KEYS) {
      expect(contents.press({ ...pressed, control: true }), `${name} Ctrl ${pressed.code}`).toBe(
        true,
      );
      expect(contents.press({ ...pressed, meta: true }), `${name} ⌘ ${pressed.code}`).toBe(true);
      // Typing the same characters still works.
      expect(contents.press(pressed), `${name} typing ${pressed.key}`).toBe(false);
    }
    expect(contents.level).toBe(0);
  });
});

describe('lockZoom', () => {
  it.each(['did-navigate', 'dom-ready', 'did-finish-load'])(
    'puts a stored zoom back to 100 %% (%s)',
    (event) => {
      const contents = new FakeContents(1.5);
      lockZoom(contents as never);
      contents.emit(event);
      expect(contents.level).toBe(0);
    },
  );

  it('Ctrl with the wheel changes nothing, and pinching is limited to 100 %', () => {
    const contents = new FakeContents();
    lockZoom(contents as never);
    contents.emit('dom-ready');
    expect(contents.setVisualZoomLevelLimits).toHaveBeenCalledWith(1, 1);
    contents.level = 0.5;
    contents.emit('zoom-changed', {}, 'in');
    expect(contents.level).toBe(0);
  });

  it('a page that closes meanwhile is left alone', async () => {
    const contents = new FakeContents(1);
    contents.setVisualZoomLevelLimits.mockRejectedValueOnce(new Error('gone'));
    lockZoom(contents as never);
    contents.emit('dom-ready');
    contents.gone = true;
    contents.level = 1;
    contents.emit('did-finish-load');
    expect(contents.level).toBe(1);
  });
});

describe('isZoomKey', () => {
  it('leaves Alt (and so AltGr) alone', () => {
    expect(isZoomKey(key({ key: '=', code: 'Equal', control: true, alt: true }))).toBe(false);
    expect(isZoomKey(key({ key: '0', code: 'Digit0', meta: true, alt: true }))).toBe(false);
  });

  it('is none of the app’s own shortcuts, on Windows or on a Mac', () => {
    const all = [
      ...Object.values(DEFAULT_GLOBAL_HOTKEYS),
      ...Object.values(LEGACY_CONFLICT_HOTKEYS).flat(),
      ASK_KITE_HOTKEY,
      TRANSCRIPT_HOTKEY,
    ];
    for (const accelerator of all) {
      const parts = accelerator.split('+');
      const last = parts.at(-1)!;
      const held = { alt: parts.includes('Alt'), shift: parts.includes('Shift'), key: last };
      const code = last.length === 1 ? `Key${last}` : last;
      expect(isZoomKey(key({ ...held, code, control: true })), accelerator).toBe(false);
      expect(isZoomKey(key({ ...held, code, meta: true })), accelerator).toBe(false);
    }
  });

  it('leaves copy, paste, undo and reload alone', () => {
    for (const letter of ['c', 'v', 'x', 'a', 'z', 'r', 'w']) {
      const code = `Key${letter.toUpperCase()}`;
      expect(isZoomKey(key({ key: letter, code, control: true })), letter).toBe(false);
    }
  });
});
