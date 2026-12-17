/**
 * Tests for apps/web/src/platform/keymap.ts: the shared table's keys (ADR-0162, ADR-0174) map to their actions with
 * ⌘ on macOS and Ctrl elsewhere; the other platform's modifier, held-down repeats and keys typed in a text box are
 * not shortcuts; listenForHotkeys() calls the handler, prevents the browser's default and stops listening.
 * The overlay's Transcript key, Ctrl+Alt+T (v1.3.0, ADR-0056), only outside text boxes and never for AltGr letters.
 * ADR-0139 (Mac 1.8.3): on a Mac the keys are the Windows keys with Command (⌘); with Option held a letter or a
 * punctuation mark is read by the key's place; ⌃ keys (Mac 1.8.1 and 1.8.2) are not shortcuts in the page any more.
 * ADR-0199: the Compass panel's quick question keys, Ctrl+1 to Ctrl+5 (⌘ on a Mac), read by the key's place.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  compassQuickNumber,
  hotkeyFor,
  isCompassKey,
  isTranscriptKey,
  listenForHotkeys,
  type KeyPress,
} from '@/platform/keymap';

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
  });

  it('ADR-0198: no key zooms any more, on Windows or on a Mac', () => {
    for (const [key, code] of [
      ['=', 'Equal'],
      ['-', 'Minus'],
      ['0', 'Digit0'],
      [']', 'BracketRight'],
      ['[', 'BracketLeft'],
      [';', 'Semicolon'],
      ['+', 'NumpadAdd'],
      ['-', 'NumpadSubtract'],
      ['0', 'Numpad0'],
    ] as const) {
      for (const altKey of [false, true]) {
        expect(hotkeyFor(press(key, { ctrlKey: true, altKey, code }), false), code).toBeNull();
        expect(hotkeyFor(press(key, { metaKey: true, altKey, code }), true), code).toBeNull();
      }
    }
    expect(
      hotkeyFor(press('+', { ctrlKey: true, shiftKey: true, code: 'Equal' }), false),
    ).toBeNull();
  });

  it('uses the requested editing keys while focused', () => {
    expect(hotkeyFor(press('Backspace', { ctrlKey: true }), false)).toBe('clear');
    expect(hotkeyFor(press('ArrowLeft', { ctrlKey: true }), false)).toBe('prev');
    expect(hotkeyFor(press('ArrowRight', { ctrlKey: true }), false)).toBe('next');
    expect(hotkeyFor(press('Backspace', { metaKey: true }), true)).toBe('clear');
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

// ADR-0180 (amended 8 Dec 2026): the Compass key (Ctrl+Alt+C on Windows, ⌘⌥C on a Mac), matched by the key's place.
describe('isCompassKey / hotkeyFor compass', () => {
  const textarea = { tagName: 'TEXTAREA' } as unknown as EventTarget;
  const altGr = (on: boolean) => ({ getModifierState: (key: string) => key === 'AltGraph' && on });

  it('takes Ctrl+Alt+C on Windows, also from a text box (the Compass box, the answer box)', () => {
    const c = press('c', { ctrlKey: true, altKey: true, code: 'KeyC' });
    expect(isCompassKey(c, false)).toBe(true);
    expect(hotkeyFor(c, false)).toBe('compass');
    expect(hotkeyFor({ ...c, target: textarea }, false)).toBe('compass');
    // Without a code (an older event): by character.
    expect(hotkeyFor(press('C', { ctrlKey: true, altKey: true }), false)).toBe('compass');
  });

  it('takes ⌘⌥C on a Mac, where Option types "ç"', () => {
    const c = press('ç', { metaKey: true, altKey: true, code: 'KeyC' });
    expect(isCompassKey(c, true)).toBe(true);
    expect(hotkeyFor(c, true)).toBe('compass');
    expect(hotkeyFor({ ...c, target: textarea }, true)).toBe('compass');
    // Ctrl+Option+C (⌃⌥C) is not it, nor ⌘⌃⌥C.
    expect(isCompassKey(press('ç', { ctrlKey: true, altKey: true, code: 'KeyC' }), true)).toBe(
      false,
    );
    expect(
      isCompassKey(press('ç', { metaKey: true, ctrlKey: true, altKey: true, code: 'KeyC' }), true),
    ).toBe(false);
  });

  it('matches the C key by place where AltGr types another letter, except while typing it in a box', () => {
    // Polish layout: Ctrl+Alt (AltGr) + C types "ć".
    const polish = press('ć', { ctrlKey: true, altKey: true, code: 'KeyC', ...altGr(true) });
    expect(hotkeyFor(polish, false)).toBe('compass');
    expect(hotkeyFor({ ...polish, target: textarea }, false)).toBeNull();
    // A layout without AltGr (Russian: the key types "с"): the key's place decides, in a box too.
    const russian = press('с', { ctrlKey: true, altKey: true, code: 'KeyC', ...altGr(false) });
    expect(hotkeyFor({ ...russian, target: textarea }, false)).toBe('compass');
    // German AltGr + C types nothing: still Compass in a box.
    const german = press('c', { ctrlKey: true, altKey: true, code: 'KeyC', ...altGr(true) });
    expect(hotkeyFor({ ...german, target: textarea }, false)).toBe('compass');
  });

  it('ignores wrong modifiers, other keys and repeats', () => {
    const base = { ctrlKey: true, altKey: true, code: 'KeyC' };
    expect(isCompassKey(press('c', { ...base, shiftKey: true }), false)).toBe(false);
    expect(isCompassKey(press('c', { ...base, metaKey: true }), false)).toBe(false);
    expect(isCompassKey(press('c', { ctrlKey: true, code: 'KeyC' }), false)).toBe(false);
    expect(isCompassKey(press('c', { altKey: true, code: 'KeyC' }), false)).toBe(false);
    expect(isCompassKey(press('c', { ...base, repeat: true }), false)).toBe(false);
    // A layout where the C character sits on another key: the place decides.
    expect(isCompassKey(press('c', { ...base, code: 'KeyJ' }), false)).toBe(false);
    // ⌘C (copy) on a Mac and Ctrl+C on Windows are not it.
    expect(hotkeyFor(press('c', { metaKey: true, code: 'KeyC' }), true)).toBeNull();
    expect(hotkeyFor(press('c', { ctrlKey: true, code: 'KeyC' }), false)).toBeNull();
  });
});

describe('compassQuickNumber (ADR-0199)', () => {
  it('reads Ctrl+1 to Ctrl+5, and ⌘1 to ⌘5 on a Mac', () => {
    for (const digit of ['1', '2', '3', '4', '5']) {
      const code = `Digit${digit}`;
      expect(compassQuickNumber(press(digit, { ctrlKey: true, code }), false)).toBe(Number(digit));
      expect(compassQuickNumber(press(digit, { metaKey: true, code }), true)).toBe(Number(digit));
      // The other system's key, and a plain digit, are not it.
      expect(compassQuickNumber(press(digit, { metaKey: true, code }), false)).toBeNull();
      expect(compassQuickNumber(press(digit, { ctrlKey: true, code }), true)).toBeNull();
      expect(compassQuickNumber(press(digit, { code }), false)).toBeNull();
    }
  });

  it('reads the key by its place (AZERTY types "&" there), and the number pad', () => {
    expect(compassQuickNumber(press('&', { ctrlKey: true, code: 'Digit1' }), false)).toBe(1);
    expect(compassQuickNumber(press('3', { ctrlKey: true, code: 'Numpad3' }), false)).toBe(3);
  });

  it('leaves 0, 6 to 9 and presses with Shift or Alt alone', () => {
    for (const digit of ['0', '6', '9']) {
      const key = press(digit, { ctrlKey: true, code: `Digit${digit}` });
      expect(compassQuickNumber(key, false)).toBeNull();
    }
    const one = { ctrlKey: true, code: 'Digit1' };
    expect(compassQuickNumber(press('!', { ...one, shiftKey: true }), false)).toBeNull();
    expect(compassQuickNumber(press('1', { ...one, altKey: true }), false)).toBeNull();
    expect(compassQuickNumber(press('1', { ...one, metaKey: true }), false)).toBeNull();
  });
});
