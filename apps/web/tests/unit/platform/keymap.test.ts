/**
 * Tests for apps/web/src/platform/keymap.ts: the §7.3 default hotkeys map to their actions with
 * ⌘ on macOS and Ctrl elsewhere (Answer, Screenshot, Clear, Previous, Next); the other
 * platform's modifier, Alt, held-down repeats and keys typed in a text box are not shortcuts;
 * listenForHotkeys() calls the handler, prevents the browser's default and stops listening.
 * The two Alt shortcuts: Ask Kite (ADR-0030) and the script bar (v1.0.2, ADR-0035); the overlay's
 * Transcript key, Ctrl+Alt+T (v1.3.0, ADR-0056), only outside text boxes and never for AltGr letters.
 * ADR-0139 (Mac 1.8.3): on a Mac the keys are the Windows keys with Command (⌘); with Option held a letter or
 * = - 0 is read by the key's place; ⌃ keys (Mac 1.8.1 and 1.8.2) are not shortcuts in the page any more.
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

describe('hotkeyFor', () => {
  it('maps the Windows defaults (Ctrl)', () => {
    const ctrl = { ctrlKey: true };
    expect(hotkeyFor(press('Enter', ctrl), false)).toBe('answer');
    expect(hotkeyFor(press('Enter', { ...ctrl, shiftKey: true }), false)).toBe('screenshot');
    expect(hotkeyFor(press('Backspace', ctrl), false)).toBe('clear');
    expect(hotkeyFor(press('ArrowLeft', ctrl), false)).toBe('prev');
    expect(hotkeyFor(press('ArrowRight', ctrl), false)).toBe('next');
  });

  it('Mac 1.8.3: maps the same keys with Command (⌘) and ignores ⌃ there', () => {
    const cmd = { metaKey: true };
    expect(hotkeyFor(press('Enter', cmd), true)).toBe('answer');
    expect(hotkeyFor(press('Enter', { ...cmd, shiftKey: true }), true)).toBe('screenshot');
    expect(hotkeyFor(press(' ', { ...cmd, shiftKey: true }), true)).toBe('chat');
    expect(hotkeyFor(press('Backspace', cmd), true)).toBe('clear');
    expect(hotkeyFor(press('Backspace', { ...cmd, shiftKey: true }), true)).toBe(
      'clear-transcript',
    );
    expect(hotkeyFor(press('ArrowLeft', cmd), true)).toBe('prev');
    expect(hotkeyFor(press('ArrowRight', cmd), true)).toBe('next');
    expect(hotkeyFor(press('=', cmd), true)).toBe('zoom-in');
    expect(hotkeyFor(press('-', cmd), true)).toBe('zoom-out');
    expect(hotkeyFor(press('0', cmd), true)).toBe('zoom-reset');
    // ⌃ keys (Mac 1.8.1 and 1.8.2) are not the page's any more: ⌃← / ⌃→ stay Mission Control's.
    for (const key of ['Enter', 'Backspace', 'ArrowLeft', 'ArrowRight', '=', '-', '0']) {
      expect(hotkeyFor(press(key, { ctrlKey: true }), true)).toBeNull();
    }
    expect(hotkeyFor(press('Enter', { ...cmd, ctrlKey: true }), true)).toBeNull();
  });

  it('Mac 1.8.3: ⌘⌥ keys work by the key’s place when Option changes the letter', () => {
    const cmdOpt = { metaKey: true, altKey: true };
    expect(hotkeyFor(press('˚', { ...cmdOpt, code: 'KeyK' }), true)).toBe('ask-kite');
    expect(hotkeyFor(press('ß', { ...cmdOpt, code: 'KeyS' }), true)).toBe('script-bar');
    expect(hotkeyFor(press('Enter', { ...cmdOpt, code: 'Enter' }), true)).toBe('screenshot-send');
    // ⌃⌥ (Mac 1.8.1 and 1.8.2's keys) no longer, and ⌘⌥ arrows (Chrome's tab keys) are not previous / next.
    expect(hotkeyFor(press('˚', { ctrlKey: true, altKey: true, code: 'KeyK' }), true)).toBeNull();
    expect(hotkeyFor(press('ArrowLeft', { ...cmdOpt, code: 'ArrowLeft' }), true)).toBeNull();
    // Never while typing.
    const input = { tagName: 'TEXTAREA' } as unknown as EventTarget;
    expect(hotkeyFor(press('ArrowLeft', { metaKey: true, target: input }), true)).toBeNull();
    expect(hotkeyFor(press('˚', { ...cmdOpt, code: 'KeyK', target: input }), true)).toBeNull();
  });

  it('maps Ask Kite, the one shortcut with Alt, but never while typing (ADR-0030)', () => {
    expect(hotkeyFor(press('k', { ctrlKey: true, altKey: true }), false)).toBe('ask-kite');
    expect(hotkeyFor(press('K', { ctrlKey: true, altKey: true }), false)).toBe('ask-kite');
    expect(hotkeyFor(press('k', { metaKey: true, altKey: true }), true)).toBe('ask-kite');
    expect(hotkeyFor(press('k', { altKey: true }), false)).toBeNull();
    expect(hotkeyFor(press('j', { ctrlKey: true, altKey: true }), false)).toBeNull();
    const input = { tagName: 'INPUT' } as unknown as EventTarget;
    expect(hotkeyFor(press('k', { ctrlKey: true, altKey: true, target: input }), false)).toBeNull();
  });

  it('maps the script bar (Ctrl+Alt+S, ⌃⌥S), not with Shift, not the AltGr letter (ADR-0035)', () => {
    expect(hotkeyFor(press('s', { ctrlKey: true, altKey: true }), false)).toBe('script-bar');
    expect(hotkeyFor(press('S', { ctrlKey: true, altKey: true }), false)).toBe('script-bar');
    expect(hotkeyFor(press('s', { metaKey: true, altKey: true }), true)).toBe('script-bar');
    expect(hotkeyFor(press('s', { ctrlKey: true, altKey: true }), true)).toBeNull();
    expect(
      hotkeyFor(press('s', { ctrlKey: true, altKey: true, shiftKey: true }), false),
    ).toBeNull();
    // A Polish layout: Ctrl+Alt is AltGr and types "ś"; that is typing, not the shortcut.
    expect(hotkeyFor(press('ś', { ctrlKey: true, altKey: true }), false)).toBeNull();
  });

  it('ignores other keys, Alt, repeats, both modifiers and typing in a text box', () => {
    expect(hotkeyFor(press('a', { ctrlKey: true }), false)).toBeNull();
    expect(hotkeyFor(press('Enter'), false)).toBeNull();
    expect(hotkeyFor(press('a', { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(hotkeyFor(press('Enter', { ctrlKey: true, repeat: true }), false)).toBeNull();
    expect(hotkeyFor(press('Enter', { ctrlKey: true, metaKey: true }), false)).toBeNull();
    const input = { tagName: 'INPUT' } as unknown as EventTarget;
    expect(hotkeyFor(press('Backspace', { ctrlKey: true, target: input }), false)).toBeNull();
    const editable = { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget;
    expect(hotkeyFor(press('Enter', { ctrlKey: true, target: editable }), false)).toBeNull();
    const button = { tagName: 'BUTTON' } as unknown as EventTarget;
    expect(hotkeyFor(press('Enter', { ctrlKey: true, target: button }), false)).toBe('answer');
  });
});

describe('hotkeyFor in the chat bar (spec S14)', () => {
  /** A press in a text box. */
  const input = { tagName: 'INPUT' } as unknown as EventTarget;

  it('Ctrl+Alt+Enter sends with a screenshot, in the box or anywhere else', () => {
    const keys = { ctrlKey: true, altKey: true };
    expect(hotkeyFor(press('Enter', keys), false)).toBe('screenshot-send');
    expect(hotkeyFor(press('Enter', { ...keys, target: input }), false)).toBe('screenshot-send');
    expect(hotkeyFor(press('Enter', { metaKey: true, altKey: true }), true)).toBe(
      'screenshot-send',
    );
    // Not with Shift, and on a Mac not with ⌃ (Mac 1.8.1 and 1.8.2's key).
    expect(hotkeyFor(press('Enter', { ...keys, shiftKey: true }), false)).toBeNull();
    expect(hotkeyFor(press('Enter', { ctrlKey: true, altKey: true }), true)).toBeNull();
  });

  it('Chat works from the box, so it can be pressed twice; no other key does', () => {
    const chat = { ctrlKey: true, shiftKey: true, target: input };
    expect(hotkeyFor(press(' ', chat), false)).toBe('chat');
    expect(hotkeyFor(press(' ', { ctrlKey: true, target: input }), false)).toBeNull();
    expect(hotkeyFor(press('k', { ctrlKey: true, altKey: true, target: input }), false)).toBeNull();
    expect(hotkeyFor(press('s', { ctrlKey: true, altKey: true, target: input }), false)).toBeNull();
    expect(hotkeyFor(press('ArrowLeft', { ctrlKey: true, target: input }), false)).toBeNull();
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
