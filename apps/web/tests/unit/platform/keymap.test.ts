/**
 * Tests for apps/web/src/platform/keymap.ts: the shared table's keys (ADR-0162, ADR-0174) map to their actions with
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

describe('hotkeyFor (ADR-0162)', () => {
  it('maps the Windows defaults (Ctrl)', () => {
    const ctrl = { ctrlKey: true };
    const ctrlShift = { ctrlKey: true, shiftKey: true };
    const ctrlAlt = { ctrlKey: true, altKey: true };
    expect(hotkeyFor(press('Enter', ctrl), false)).toBe('answer');
    expect(hotkeyFor(press('Enter', ctrlShift), false)).toBe('screenshot');
    expect(hotkeyFor(press(' ', ctrlShift), false)).toBe('chat');
    expect(hotkeyFor(press('Enter', ctrlAlt), false)).toBe('screenshot-send');
    expect(hotkeyFor(press('Backspace', ctrlShift), false)).toBe('clear-transcript');
    expect(hotkeyFor(press('k', ctrlAlt), false)).toBe('ask-kite');
    expect(hotkeyFor(press('S', ctrlAlt), false)).toBe('script-bar');
    // The moved groups (ADR-0174: previous / next).
    expect(hotkeyFor(press('Backspace', ctrlAlt), false)).toBe('clear');
    expect(hotkeyFor(press('ArrowLeft', { ...ctrlAlt, code: 'ArrowLeft' }), false)).toBe('prev');
    expect(hotkeyFor(press('ArrowRight', { ...ctrlAlt, code: 'ArrowRight' }), false)).toBe('next');
    // ADR-0174: Ctrl+Alt+Up / Down and the nudge keys are not the page's.
    expect(hotkeyFor(press('ArrowUp', ctrlAlt), false)).toBeNull();
    expect(hotkeyFor(press('ArrowLeft', { ...ctrlAlt, shiftKey: true }), false)).toBeNull();
    expect(hotkeyFor(press('=', { ctrlKey: true, code: 'Equal' }), false)).toBe('zoom-in');
    expect(hotkeyFor(press('-', { ctrlKey: true, code: 'Minus' }), false)).toBe('zoom-out');
    expect(hotkeyFor(press('0', { ctrlKey: true, code: 'Digit0' }), false)).toBe('zoom-reset');
  });

  it('uses the requested editing keys while focused and leaves the old zoom keys alone', () => {
    expect(hotkeyFor(press('Backspace', { ctrlKey: true }), false)).toBe('clear');
    expect(hotkeyFor(press('ArrowLeft', { ctrlKey: true }), false)).toBe('prev');
    expect(hotkeyFor(press('ArrowRight', { ctrlKey: true }), false)).toBe('next');
    expect(hotkeyFor(press('Backspace', { metaKey: true }), true)).toBe('clear');
    expect(hotkeyFor(press('=', { ctrlKey: true, code: 'Equal' }), false)).toBe('zoom-in');
    expect(hotkeyFor(press('+', { ctrlKey: true, shiftKey: true, code: 'Equal' }), false)).toBe(
      'zoom-in',
    );
    expect(hotkeyFor(press('-', { ctrlKey: true, code: 'Minus' }), false)).toBe('zoom-out');
    expect(hotkeyFor(press('0', { ctrlKey: true, code: 'Digit0' }), false)).toBe('zoom-reset');
    expect(hotkeyFor(press('=', { metaKey: true, code: 'Equal' }), true)).toBe('zoom-in');
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      expect(hotkeyFor(press(key, { ctrlKey: true, shiftKey: true }), false), key).toBeNull();
    }
  });

  it('no longer reads ADR-0161’s keys, nor ADR-0162’s previous / next', () => {
    const ctrlAlt = { ctrlKey: true, altKey: true };
    expect(hotkeyFor(press(',', { ...ctrlAlt, code: 'Comma' }), false)).toBeNull();
    expect(hotkeyFor(press('.', { ...ctrlAlt, code: 'Period' }), false)).toBeNull();
    expect(hotkeyFor(press("'", { ctrlKey: true, code: 'Quote' }), false)).toBeNull();
    expect(hotkeyFor(press('g', { ctrlKey: true, altKey: true }), false)).toBeNull();
    const shift = { ctrlKey: true, altKey: true, shiftKey: true };
    expect(hotkeyFor(press('K', shift), false)).toBeNull();
    expect(hotkeyFor(press('W', shift), false)).toBeNull();
  });

  it('maps the same keys with Command (⌘) on a Mac, by the key’s place when Option changes it', () => {
    const cmd = { metaKey: true };
    const cmdOpt = { metaKey: true, altKey: true };
    expect(hotkeyFor(press('Enter', cmd), true)).toBe('answer');
    expect(hotkeyFor(press(' ', { ...cmd, shiftKey: true }), true)).toBe('chat');
    expect(hotkeyFor(press('Enter', { ...cmdOpt, code: 'Enter' }), true)).toBe('screenshot-send');
    expect(hotkeyFor(press('˚', { ...cmdOpt, code: 'KeyK' }), true)).toBe('ask-kite');
    expect(hotkeyFor(press('ß', { ...cmdOpt, code: 'KeyS' }), true)).toBe('script-bar');
    expect(hotkeyFor(press('ArrowLeft', { ...cmdOpt, code: 'ArrowLeft' }), true)).toBe('prev');
    expect(hotkeyFor(press('ArrowRight', { ...cmdOpt, code: 'ArrowRight' }), true)).toBe('next');
    expect(hotkeyFor(press('=', { metaKey: true, code: 'Equal' }), true)).toBe('zoom-in');
    expect(hotkeyFor(press('Backspace', { ...cmdOpt, code: 'Backspace' }), true)).toBe('clear');
    // ⌃ (Mac 1.8.1 and 1.8.2) is no shortcut, with or without ⌘.
    expect(hotkeyFor(press('Enter', { ctrlKey: true }), true)).toBeNull();
    expect(hotkeyFor(press('Enter', { ...cmd, ctrlKey: true }), true)).toBeNull();
  });

  it('ignores other keys, repeats, both modifiers, AltGr letters and typing in a text box', () => {
    expect(hotkeyFor(press('a', { ctrlKey: true }), false)).toBeNull();
    expect(hotkeyFor(press('Enter'), false)).toBeNull();
    expect(hotkeyFor(press('Enter', { ctrlKey: true, repeat: true }), false)).toBeNull();
    expect(hotkeyFor(press('Enter', { ctrlKey: true, metaKey: true }), false)).toBeNull();
    // A Polish layout: Ctrl+Alt is AltGr and types "ś"; that is typing, not the shortcut.
    expect(hotkeyFor(press('ś', { ctrlKey: true, altKey: true }), false)).toBeNull();
    const input = { tagName: 'INPUT' } as unknown as EventTarget;
    expect(
      hotkeyFor(press('Backspace', { ctrlKey: true, altKey: true, target: input }), false),
    ).toBeNull();
    const editable = { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget;
    expect(hotkeyFor(press('Enter', { ctrlKey: true, target: editable }), false)).toBeNull();
    const button = { tagName: 'BUTTON' } as unknown as EventTarget;
    expect(hotkeyFor(press('Enter', { ctrlKey: true, target: button }), false)).toBe('answer');
  });

  it('reads punctuation by its character where the place is unknown', () => {
    expect(hotkeyFor(press('=', { ctrlKey: true }), false)).toBe('zoom-in');
  });
});

describe('hotkeyFor in the chat bar (spec S14)', () => {
  /** A press in a text box. */
  const input = { tagName: 'INPUT' } as unknown as EventTarget;

  it('the screenshot and voice question works in the box or anywhere else', () => {
    const keys = { ctrlKey: true, altKey: true };
    expect(hotkeyFor(press('Enter', keys), false)).toBe('screenshot-send');
    expect(hotkeyFor(press('Enter', { ...keys, target: input }), false)).toBe('screenshot-send');
    expect(hotkeyFor(press('Enter', { ...keys, shiftKey: true }), false)).toBeNull();
  });

  it('"Answer your own question" works from the box; no other key does', () => {
    const chat = { ctrlKey: true, shiftKey: true, target: input };
    expect(hotkeyFor(press(' ', chat), false)).toBe('chat');
    expect(hotkeyFor(press('Enter', { ctrlKey: true, target: input }), false)).toBeNull();
    const alt = { ctrlKey: true, altKey: true, target: input };
    expect(hotkeyFor(press('k', alt), false)).toBeNull();
    expect(hotkeyFor(press('ArrowLeft', { ...alt, code: 'ArrowLeft' }), false)).toBeNull();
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
    const event = keydown('Enter', true);
    target.dispatchEvent(event);
    expect(handler).toHaveBeenCalledWith('answer');
    expect(event.defaultPrevented).toBe(true);
    const other = keydown('x', true);
    target.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
    stop();
    target.dispatchEvent(keydown('Enter', true));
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
