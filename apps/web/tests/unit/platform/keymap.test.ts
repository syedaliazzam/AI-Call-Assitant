/**
 * Tests for apps/web/src/platform/keymap.ts: the shared table's keys (ADR-0161) map to their actions with
 * ⌘ on macOS and Ctrl elsewhere; the other platform's modifier, held-down repeats and keys typed in a text box are
 * not shortcuts; listenForHotkeys() calls the handler, prevents the browser's default and stops listening.
 * The overlay's Transcript key, Ctrl+Alt+T (v1.3.0, ADR-0056), only outside text boxes and never for AltGr letters.
 * ADR-0139 (Mac 1.8.3): on a Mac the keys are the Windows keys with Command (⌘); with Option held a letter or a
 * punctuation mark is read by the key's place; ⌃ keys (Mac 1.8.1 and 1.8.2) are not shortcuts in the page any more.
 */
import { describe, expect, it, vi } from 'vitest';
import { hotkeyFor, isTranscriptKey, listenForHotkeys, type KeyPress } from '@/platform/keymap';

/**
 * A key press with nothing held.
 *
 * @param key    The key.
 * @param fields Modifiers or target to set.
 * @returns The key press.
 */
function press(key: string, fields: Partial<KeyPress> = {}): KeyPress {
  return {
    key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    target: null,
    ...fields,
  };
}

/** A punctuation key with its place, as a US keyboard sends it. */
const QUOTE = { code: 'Quote' };

describe('hotkeyFor (ADR-0161)', () => {
  it('maps the Windows defaults (Ctrl)', () => {
    const ctrl = { ctrlKey: true };
    const ctrlAlt = { ctrlKey: true, altKey: true };
    expect(hotkeyFor(press("'", { ...ctrl, ...QUOTE }), false)).toBe('answer');
    expect(hotkeyFor(press('"', { ...ctrl, ...QUOTE, shiftKey: true }), false)).toBe('chat');
    expect(hotkeyFor(press("'", { ...ctrlAlt, ...QUOTE }), false)).toBe('screenshot-send');
    expect(hotkeyFor(press('g', ctrlAlt), false)).toBe('screenshot');
    expect(hotkeyFor(press('Backspace', ctrlAlt), false)).toBe('clear');
    expect(hotkeyFor(press('W', { ...ctrlAlt, shiftKey: true }), false)).toBe('clear-transcript');
    expect(hotkeyFor(press(',', { ...ctrlAlt, code: 'Comma' }), false)).toBe('prev');
    expect(hotkeyFor(press('.', { ...ctrlAlt, code: 'Period' }), false)).toBe('next');
    expect(hotkeyFor(press(']', { ...ctrlAlt, code: 'BracketRight' }), false)).toBe('zoom-in');
    expect(hotkeyFor(press('[', { ...ctrlAlt, code: 'BracketLeft' }), false)).toBe('zoom-out');
    expect(hotkeyFor(press(';', { ...ctrlAlt, code: 'Semicolon' }), false)).toBe('zoom-reset');
    expect(hotkeyFor(press('S', { ...ctrlAlt, shiftKey: true }), false)).toBe('script-bar');
    expect(hotkeyFor(press('K', { ...ctrlAlt, shiftKey: true }), false)).toBe('ask-kite');
  });

  it('leaves every earlier key to the page, the browser and the meeting', () => {
    const ctrl = { ctrlKey: true };
    for (const key of ['Enter', 'Backspace', 'ArrowLeft', 'ArrowRight', '=', '-', '0', ' ']) {
      expect(hotkeyFor(press(key, ctrl), false), key).toBeNull();
      expect(hotkeyFor(press(key, { ...ctrl, shiftKey: true }), false), key).toBeNull();
    }
    for (const key of ['k', 's', 'Enter']) {
      expect(hotkeyFor(press(key, { ...ctrl, altKey: true }), false), key).toBeNull();
    }
  });

  it('maps the same keys with Command (⌘) on a Mac, by the key’s place when Option changes it', () => {
    const cmd = { metaKey: true };
    const cmdOpt = { metaKey: true, altKey: true };
    expect(hotkeyFor(press("'", { ...cmd, ...QUOTE }), true)).toBe('answer');
    expect(hotkeyFor(press('"', { ...cmd, ...QUOTE, shiftKey: true }), true)).toBe('chat');
    expect(hotkeyFor(press('æ', { ...cmdOpt, ...QUOTE }), true)).toBe('screenshot-send');
    expect(hotkeyFor(press('©', { ...cmdOpt, code: 'KeyG' }), true)).toBe('screenshot');
    expect(hotkeyFor(press('≤', { ...cmdOpt, code: 'Comma' }), true)).toBe('prev');
    expect(hotkeyFor(press('≥', { ...cmdOpt, code: 'Period' }), true)).toBe('next');
    expect(hotkeyFor(press('Backspace', { ...cmdOpt, code: 'Backspace' }), true)).toBe('clear');
    const shift = { ...cmdOpt, shiftKey: true };
    expect(hotkeyFor(press('', { ...shift, code: 'KeyK' }), true)).toBe('ask-kite');
    expect(hotkeyFor(press('Í', { ...shift, code: 'KeyS' }), true)).toBe('script-bar');
    // ⌃ (Mac 1.8.1 and 1.8.2) is no shortcut, with or without ⌘.
    expect(hotkeyFor(press("'", { ctrlKey: true, ...QUOTE }), true)).toBeNull();
    expect(hotkeyFor(press("'", { ...cmd, ctrlKey: true, ...QUOTE }), true)).toBeNull();
  });

  it('ignores other keys, repeats, both modifiers, AltGr letters and typing in a text box', () => {
    expect(hotkeyFor(press('a', { ctrlKey: true }), false)).toBeNull();
    expect(hotkeyFor(press("'", QUOTE), false)).toBeNull();
    expect(hotkeyFor(press("'", { ctrlKey: true, repeat: true, ...QUOTE }), false)).toBeNull();
    expect(hotkeyFor(press("'", { ctrlKey: true, metaKey: true, ...QUOTE }), false)).toBeNull();
    // A Polish layout: Ctrl+Alt is AltGr and types "Ś"; that is typing, not the shortcut.
    expect(
      hotkeyFor(press('Ś', { ctrlKey: true, altKey: true, shiftKey: true }), false),
    ).toBeNull();
    const input = { tagName: 'INPUT' } as unknown as EventTarget;
    expect(
      hotkeyFor(press('Backspace', { ctrlKey: true, altKey: true, target: input }), false),
    ).toBeNull();
    const editable = { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget;
    expect(hotkeyFor(press("'", { ctrlKey: true, target: editable, ...QUOTE }), false)).toBeNull();
    const button = { tagName: 'BUTTON' } as unknown as EventTarget;
    expect(hotkeyFor(press("'", { ctrlKey: true, target: button, ...QUOTE }), false)).toBe(
      'answer',
    );
  });

  it('reads punctuation by its character where the place is unknown', () => {
    expect(hotkeyFor(press("'", { ctrlKey: true }), false)).toBe('answer');
    expect(hotkeyFor(press('"', { ctrlKey: true, shiftKey: true }), false)).toBe('chat');
  });
});

describe('hotkeyFor in the chat bar (spec S14)', () => {
  /** A press in a text box. */
  const input = { tagName: 'INPUT' } as unknown as EventTarget;

  it('the screenshot and voice question works in the box, unless its key types a character (AltGr)', () => {
    const keys = { ctrlKey: true, altKey: true, target: input, ...QUOTE };
    expect(hotkeyFor(press("'", keys), false)).toBe('screenshot-send');
    // A Spanish keyboard: AltGr and this key type "{".
    expect(hotkeyFor(press('{', keys), false)).toBeNull();
    expect(hotkeyFor(press('æ', { ...keys, ctrlKey: false, metaKey: true }), true)).toBe(
      'screenshot-send',
    );
  });

  it('"Answer your own question" works from the box; no other key does', () => {
    const chat = { ctrlKey: true, shiftKey: true, target: input, ...QUOTE };
    expect(hotkeyFor(press('"', chat), false)).toBe('chat');
    expect(hotkeyFor(press("'", { ctrlKey: true, target: input, ...QUOTE }), false)).toBeNull();
    const alt = { ctrlKey: true, altKey: true, target: input };
    expect(hotkeyFor(press('g', alt), false)).toBeNull();
    expect(hotkeyFor(press('K', { ...alt, shiftKey: true }), false)).toBeNull();
    expect(hotkeyFor(press(',', { ...alt, code: 'Comma' }), false)).toBeNull();
  });
});

describe('listenForHotkeys', () => {
  it('calls the handler, prevents the default, and stops when asked', () => {
    const target = new EventTarget();
    const handler = vi.fn();
    const stop = listenForHotkeys(target as unknown as Window, false, handler);
    /**
     * A keydown event (an Event's target is set by dispatchEvent, so it is not copied).
     *
     * @param key   The key.
     * @param ctrl  Ctrl held.
     * @returns The event.
     */
    const keydown = (key: string, ctrl: boolean) => {
      const { target: _target, ...fields } = press(key, { ctrlKey: ctrl });
      return Object.assign(new Event('keydown', { cancelable: true }), fields);
    };
    const event = keydown("'", true);
    target.dispatchEvent(event);
    expect(handler).toHaveBeenCalledWith('answer');
    expect(event.defaultPrevented).toBe(true);
    const other = keydown('x', true);
    target.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
    stop();
    target.dispatchEvent(keydown("'", true));
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('isTranscriptKey (v1.3.0, ADR-0056)', () => {
  it('is Ctrl+Alt+T on Windows and ⌘⌥T on macOS (Mac 1.8.3)', () => {
    expect(isTranscriptKey(press('t', { ctrlKey: true, altKey: true }), false)).toBe(true);
    expect(isTranscriptKey(press('T', { ctrlKey: true, altKey: true }), false)).toBe(true);
    // macOS: Option changes the letter, so the key's place counts.
    const mac = { ...press('†', { metaKey: true, altKey: true }), code: 'KeyT' } as KeyPress;
    expect(isTranscriptKey(mac, true)).toBe(true);
    const old = { ...press('†', { ctrlKey: true, altKey: true }), code: 'KeyT' } as KeyPress;
    expect(isTranscriptKey(old, true)).toBe(false);
  });

  it('is not Shift, the other modifier, a repeat, a text box or an AltGr letter', () => {
    expect(
      isTranscriptKey(press('t', { ctrlKey: true, altKey: true, shiftKey: true }), false),
    ).toBe(false);
    expect(isTranscriptKey(press('t', { metaKey: true, altKey: true }), false)).toBe(false);
    expect(isTranscriptKey(press('t', { ctrlKey: true }), false)).toBe(false);
    expect(isTranscriptKey(press('t', { ctrlKey: true, altKey: true, repeat: true }), false)).toBe(
      false,
    );
    const input = { tagName: 'INPUT' } as unknown as EventTarget;
    expect(isTranscriptKey(press('t', { ctrlKey: true, altKey: true, target: input }), false)).toBe(
      false,
    );
    // Where Ctrl+Alt is AltGr, the key is the letter it types.
    expect(isTranscriptKey(press('ţ', { ctrlKey: true, altKey: true }), false)).toBe(false);
  });
});
