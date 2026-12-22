/**
 * Tests apps/web/src/features/live/overlay/CompassChatPanel.tsx (ADR-0180 fixes of 8 Dec 2026): each failure has its
 * own sentence and short code, with Retry only where asking again can help; fast typing keeps every character and
 * the call window gets the draft after a pause, at once when the panel closes or swaps; Enter sends and empties the
 * box (the sent text never becomes the call window's draft); every line of a reply is shown, numbered lines as a
 * list in place, and a cut reply says so. ADR-0182: Shift+Enter keeps writing, Esc closes after copying the draft,
 * the no-transcript banner follows the state, and the a11y roles (C-20) are there.
 * ADR-0196: the input bar's model picker (CompassModelPicker.tsx, shown only with a model callback) is an icon
 * button named after the model (Opus, or the state's), whose menu lists the three Claude models with the current one
 * checked, works with the keyboard, shows a pick at once and sends it, and is off while Compass is off. The choice
 * being saved per account is covered in tests/unit/features/live/useCompassChat.test.tsx and compassPrefs.test.ts.
 * ADR-0199: the header, the messages, the five quick questions and the input bar in that order; each button sends its
 * exact question, names its key and is off while a reply streams; Ctrl+1 to Ctrl+5 (⌘1 to ⌘5 on a Mac) ask them only
 * for presses inside the panel; the compact forms are container classes (a real browser measured them, ADR-0199); the
 * messages follow the newest reply, keep a long reply's first line in view and stop following once scrolled up.
 * Rendered in happy-dom. Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassChatFailure, CompassChatState } from '@kite/shared';
import { COMPASS_QUICK_QUESTIONS } from '@/core/compass/quickQuestions';
import {
  CompassChatPanel,
  DRAFT_SYNC_MS,
  FAILURE_TEXT,
} from '@/features/live/overlay/CompassChatPanel';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  // happy-dom has no popover API; the model button's tooltip uses it on focus.
  HTMLElement.prototype.showPopover ??= () => undefined;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

/** A chat with one question. */
const BASE: CompassChatState = {
  enabled: true,
  status: 'idle',
  messages: [{ role: 'user', text: 'What next?' }],
  draft: '',
};

/**
 * Renders the panel.
 *
 * @param state The chat state.
 * @param mac   True for a Mac's keys.
 * @returns The callbacks' spies.
 */
function render(state: CompassChatState, mac = false) {
  const spies = {
    onMessage: vi.fn<(question: string) => void>(),
    onDraft: vi.fn<(draft: string) => void>(),
    onClear: vi.fn(),
    onClose: vi.fn(),
    onRetry: vi.fn(),
  };
  act(() => root.render(<CompassChatPanel state={state} mac={mac} {...spies} />));
  return spies;
}

/**
 * Types text into the box one character at a time, as fast as events arrive.
 *
 * @param text The text.
 */
function type(text: string) {
  const box = host.querySelector('textarea')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  for (const character of text) {
    act(() => {
      setValue.call(box, box.value + character);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
}

/**
 * The Retry button, if shown.
 *
 * @returns The button, or undefined.
 */
const retryButton = () =>
  [...host.querySelectorAll('button')].find((button) => button.textContent === 'Retry');

describe('failures', () => {
  it.each(Object.keys(FAILURE_TEXT) as CompassChatFailure[])(
    '%s has its own sentence and code; Retry only when it can help',
    (code) => {
      const spies = render({ ...BASE, status: 'error', error: code });
      const line = host.querySelector('[data-compass-error]')!;
      expect(line.textContent).toContain(FAILURE_TEXT[code].text);
      expect(line.textContent).toContain(`(${code})`);
      expect(Boolean(retryButton())).toBe(FAILURE_TEXT[code].retry);
      if (FAILURE_TEXT[code].retry) {
        act(() => retryButton()!.click());
        expect(spies.onRetry).toHaveBeenCalledTimes(1);
      }
    },
  );

  it('offers Retry for busy, network, timeout and empty, never for disabled, limit, sign-in or a bad request', () => {
    const retryable = (Object.keys(FAILURE_TEXT) as CompassChatFailure[]).filter(
      (code) => FAILURE_TEXT[code].retry,
    );
    expect(retryable.sort()).toEqual(['empty', 'internal', 'network', 'retry_later', 'timeout']);
    expect(new Set(Object.values(FAILURE_TEXT).map((one) => one.text)).size).toBe(9);
  });
});

describe('typing', () => {
  it('keeps every character of fast typing, and copies the draft once after a pause', () => {
    const spies = render(BASE);
    const text = 'so what is the next question i should ask them about the budget';
    type(text);
    expect(host.querySelector('textarea')!.value).toBe(text);
    expect(spies.onDraft).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(DRAFT_SYNC_MS));
    expect(spies.onDraft).toHaveBeenCalledTimes(1);
    expect(spies.onDraft).toHaveBeenLastCalledWith(text);
  });

  it('copies the draft at once when the panel swaps away, and shows it again on the way back', () => {
    const spies = render(BASE);
    type('half a question');
    act(() => root.render(<div />));
    expect(spies.onDraft).toHaveBeenLastCalledWith('half a question');
    render({ ...BASE, draft: 'half a question' });
    expect(host.querySelector('textarea')!.value).toBe('half a question');
  });

  it('Enter sends the whole text and empties the box and the copy', () => {
    const spies = render(BASE);
    type('Is the budget agreed?');
    act(() => {
      host
        .querySelector('textarea')!
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(spies.onMessage).toHaveBeenCalledWith('Is the budget agreed?');
    expect(host.querySelector('textarea')!.value).toBe('');
    // The sent text never becomes the call window's draft, even after the pause.
    act(() => vi.advanceTimersByTime(DRAFT_SYNC_MS));
    expect(spies.onDraft).not.toHaveBeenCalledWith('Is the budget agreed?');
  });
});

/**
 * Presses a key in the box.
 *
 * @param key      The key.
 * @param shiftKey Whether Shift is held.
 * @returns Whether the default action was kept (false: the panel prevented it).
 */
function press(key: string, shiftKey = false): boolean {
  let kept = true;
  act(() => {
    kept = host
      .querySelector('textarea')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }),
      );
  });
  return kept;
}

/**
 * The quick question buttons.
 *
 * @returns The buttons, in order.
 */
const quickButtons = () => [...host.querySelectorAll<HTMLButtonElement>('[data-quick]')];

/**
 * Presses a digit on an element.
 *
 * @param target The element.
 * @param digit  The digit's key.
 * @param init   The modifiers (and repeat).
 * @returns Whether the default action was kept (false: the panel took the press).
 */
function pressDigit(target: Element, digit: string, init: KeyboardEventInit = {}): boolean {
  let kept = true;
  act(() => {
    kept = target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: digit,
        code: `Digit${digit}`,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
  return kept;
}

describe('keys', () => {
  it('Shift+Enter keeps writing (a new line), Enter sends', () => {
    const spies = render(BASE);
    type('First line');
    expect(press('Enter', true)).toBe(true);
    expect(spies.onMessage).not.toHaveBeenCalled();
    expect(press('Enter')).toBe(false);
    expect(spies.onMessage).toHaveBeenCalledWith('First line');
  });

  it('Esc closes the panel and copies the unsent draft first', () => {
    const spies = render(BASE);
    type('half');
    press('Escape');
    expect(spies.onDraft).toHaveBeenLastCalledWith('half');
    expect(spies.onClose).toHaveBeenCalledTimes(1);
    expect(spies.onDraft.mock.invocationCallOrder[0]!).toBeLessThan(
      spies.onClose.mock.invocationCallOrder[0]!,
    );
  });

  it('shows the no-transcript banner only while there is no transcript', () => {
    render({ ...BASE, noTranscript: true });
    expect(host.textContent).toContain('No transcript yet.');
    render({ ...BASE, noTranscript: false });
    expect(host.textContent).not.toContain('No transcript yet.');
  });
});

describe('quick questions (ADR-0199)', () => {
  it('shows the five buttons in order, named after their key, and none of the old ones', () => {
    render(BASE);
    expect(quickButtons().map((button) => button.getAttribute('aria-label'))).toEqual([
      'Answer (Ctrl+1)',
      'Advise (Ctrl+2)',
      'Goal check (Ctrl+3)',
      'Rescue (Ctrl+4)',
      'Ask next (Ctrl+5)',
    ]);
    const words = [...host.querySelectorAll('button')].map((button) => button.textContent);
    for (const old of ['Goals', 'Progress', "What's left", 'Next question']) {
      expect(words).not.toContain(old);
    }
    render(BASE, true);
    expect(quickButtons()[2]!.getAttribute('aria-label')).toBe('Goal check (⌘ 3)');
    expect(quickButtons()[2]!.getAttribute('aria-keyshortcuts')).toBe('Meta+3');
  });

  it.each([
    [
      0,
      "Help me answer what they just asked, or respond to the point they just made if there was no question. Start with the exact words I should say, no lead-in, ready to say out loud. Don't state any price, product or personal fact that isn't in my notes or the call; use a [placeholder] if I need to fill one in.",
    ],
    [1, 'What should I do right now in this call? Give me the best next move and why.'],
    [
      2,
      "Check this call against my objective and goals. What's covered, what's still missing, and exactly what should I say now to cover it? Don't state any price, product or personal fact that isn't in my notes or the call, and don't show line numbers or timestamps.",
    ],
    [
      3,
      "I'm stuck or on the spot (a hard question, pushback, a blank, or I got something wrong). Start with one safe, honest line I can say right now, then one follow-up that gets me back on track. If it needs a fact I haven't given you, use a [placeholder] instead of making one up.",
    ],
    [
      4,
      "What's the best question to ask now to move this call forward? Your first words must be the question itself, with nothing before it. If we're wrapping up, give me the closing line and the next steps to confirm.",
    ],
  ])(
    'button and key %i send the exact question and leave the typed draft alone',
    (at, question) => {
      const spies = render(BASE);
      type('my own words');
      act(() => quickButtons()[at]!.click());
      expect(spies.onMessage).toHaveBeenCalledExactlyOnceWith(question);
      expect(pressDigit(host.querySelector('textarea')!, String(at + 1), { ctrlKey: true })).toBe(
        false,
      );
      expect(spies.onMessage).toHaveBeenCalledTimes(2);
      expect(spies.onMessage).toHaveBeenLastCalledWith(question);
      expect(host.querySelector('textarea')!.value).toBe('my own words');
    },
  );

  it('shows the label and the key in a tooltip', () => {
    render(BASE);
    act(() => quickButtons()[3]!.focus());
    expect(host.querySelector('[role="tooltip"]')!.textContent).toBe('Rescue (Ctrl+4)');
  });

  it('are off while a reply streams, keys too, and the question box keeps the focus', () => {
    render(BASE);
    const spies = render({ ...BASE, status: 'streaming' });
    expect(quickButtons().every((button) => button.disabled)).toBe(true);
    const box = host.querySelector('textarea')!;
    expect(box.disabled).toBe(false);
    expect(box.readOnly).toBe(true);
    expect(document.activeElement).toBe(box);
    // Still kept from the browser, whose Ctrl+1 changes tabs.
    expect(pressDigit(box, '1', { ctrlKey: true })).toBe(false);
    expect(spies.onMessage).not.toHaveBeenCalled();
  });

  it('the keys work only for presses inside the panel, with exactly Ctrl, once per press', () => {
    const spies = render(BASE);
    const box = host.querySelector('textarea')!;
    // Elsewhere in the window: nothing.
    expect(pressDigit(document.body, '1', { ctrlKey: true })).toBe(true);
    // Typing a digit, and other combinations: nothing.
    expect(pressDigit(box, '1')).toBe(true);
    expect(pressDigit(box, '1', { ctrlKey: true, shiftKey: true })).toBe(true);
    expect(pressDigit(box, '1', { ctrlKey: true, altKey: true })).toBe(true);
    expect(pressDigit(box, '1', { metaKey: true })).toBe(true);
    expect(pressDigit(box, '6', { ctrlKey: true })).toBe(true);
    expect(pressDigit(box, '1', { ctrlKey: true, repeat: true })).toBe(false);
    expect(spies.onMessage).not.toHaveBeenCalled();
    // Anywhere in the panel, not only the box.
    pressDigit(host.querySelector('[role="log"]')!, '5', { ctrlKey: true });
    expect(spies.onMessage).toHaveBeenCalledExactlyOnceWith(COMPASS_QUICK_QUESTIONS[4]!.question);
  });

  it('a Mac uses Command, not Control', () => {
    const spies = render(BASE, true);
    const box = host.querySelector('textarea')!;
    pressDigit(box, '2', { ctrlKey: true });
    expect(spies.onMessage).not.toHaveBeenCalled();
    pressDigit(box, '2', { metaKey: true });
    expect(spies.onMessage).toHaveBeenCalledExactlyOnceWith(COMPASS_QUICK_QUESTIONS[1]!.question);
  });
});

describe('layout (ADR-0199)', () => {
  it('is the header, the messages, the quick questions, then the input bar with the model and Ask', () => {
    act(() =>
      root.render(
        <CompassChatPanel
          state={BASE}
          onMessage={vi.fn()}
          onDraft={vi.fn()}
          onClear={vi.fn()}
          onClose={vi.fn()}
          onRetry={vi.fn()}
          onModel={vi.fn()}
        />,
      ),
    );
    const parts = [
      ...host.querySelectorAll(
        'header, [role="log"], [data-compass-quick], form, textarea, [data-compass-model], [type="submit"]',
      ),
    ];
    expect(
      parts.map((part) => part.getAttribute('role') ?? part.getAttribute('type') ?? part.tagName),
    ).toEqual(['HEADER', 'log', 'group', 'FORM', 'TEXTAREA', 'button', 'submit']);
    expect(host.querySelector('form')!.contains(host.querySelector('[data-compass-model]'))).toBe(
      true,
    );
  });

  it('the messages take the room and keep a least height; the buttons wrap and show keys only when wide', () => {
    render(BASE);
    expect(host.querySelector('[role="log"]')!.className).toMatch(/\bmin-h-16 flex-1\b/);
    expect(host.querySelector('[data-compass-quick]')!.className).toContain('flex-wrap');
    const hint = quickButtons()[0]!.querySelector('[aria-hidden="true"]')!;
    expect(hint.textContent).toBe('Ctrl+1');
    expect(hint.className).toContain('hidden');
    expect(hint.className).toContain('@min-[500px]/compass:inline');
    expect(host.querySelector('textarea')!.getAttribute('rows')).toBe('1');
  });

  /**
   * Gives the messages' scroll area and the newest reply a size (happy-dom lays nothing out).
   *
   * @param height   The content's height; the area shows 200 of it.
   * @param replyTop Where the newest reply starts in the content.
   * @returns The scroll area.
   */
  function size(height: number, replyTop: number): HTMLElement {
    const box = host.querySelector<HTMLElement>('[role="log"]')!;
    Object.defineProperty(box, 'clientHeight', { configurable: true, value: 200 });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: height });
    box.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    const replies = box.querySelectorAll<HTMLElement>('.text-ui-you');
    for (const reply of replies) {
      reply.getBoundingClientRect = () => ({ top: replyTop - box.scrollTop }) as DOMRect;
    }
    return box;
  }

  /**
   * A chat whose reply is streaming.
   *
   * @param text The reply so far.
   * @returns The state.
   */
  const streaming = (text: string): CompassChatState => ({
    ...BASE,
    status: 'streaming',
    messages: [...BASE.messages, { role: 'assistant', text }],
  });

  it('follows a growing reply to its end, but never scrolls its first line away', () => {
    render(streaming('One'));
    const box = size(260, 100);
    render(streaming('One two'));
    expect(box.scrollTop).toBe(60);
    size(900, 100);
    render(streaming('One two three'));
    // The reply is taller than the area: its top (less the 12 px of air) stays at the top.
    expect(box.scrollTop).toBe(88);
  });

  it('stops following once the user scrolls up, until Jump to latest or a new question', () => {
    render(streaming('One'));
    const box = size(900, 400);
    render(streaming('One two'));
    expect(box.scrollTop).toBe(388);
    act(() => {
      box.scrollTop = 50;
      box.dispatchEvent(new Event('scroll'));
    });
    render(streaming('One two three'));
    expect(box.scrollTop).toBe(50);
    const jump = [...host.querySelectorAll('button')].find(
      (button) => button.textContent === 'Jump to latest',
    )!;
    act(() => jump.click());
    expect(box.scrollTop).toBe(388);
  });
});

describe('accessibility (ADR-0182, C-20)', () => {
  it('has a polite message log, an alert for failures, a labelled box and a named close button', () => {
    render({ ...BASE, status: 'error', error: 'network' });
    const log = host.querySelector('[role="log"]')!;
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(log.textContent).toContain('What next?');
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(FAILURE_TEXT.network.text);
    const box = host.querySelector('textarea')!;
    const label = host.querySelector(`label[for="${box.id}"]`)!;
    expect(box.id).not.toBe('');
    expect(label.textContent).toBe('Ask Compass privately');
    expect(host.querySelector('button[aria-label="Close Compass"]')).not.toBeNull();
  });

  it('marks the log busy while a reply streams, and gives every button a visible focus ring', () => {
    render({ ...BASE, status: 'streaming' });
    expect(host.querySelector('[role="log"]')!.getAttribute('aria-busy')).toBe('true');
    for (const button of host.querySelectorAll('button')) {
      expect(button.className).toContain('focus-visible:');
    }
    expect(host.querySelector('textarea')!.className).toContain('focus-visible:');
  });
});

describe('replies', () => {
  it('shows every line, numbered lines as a list in place, and says when a reply was cut', () => {
    render({
      ...BASE,
      messages: [
        { role: 'user', text: 'What next?' },
        {
          role: 'assistant',
          text: 'Lead: budget is Unclear.\n1. Ask the range.\n2. Ask the range.\nEvidence: no figure yet.',
          cut: true,
        },
      ],
    });
    const text = host.textContent!;
    expect(text).toContain('Lead: budget is Unclear.');
    expect(text).toContain('Evidence: no figure yet.');
    expect(host.querySelectorAll('li')).toHaveLength(2);
    expect(text).toContain('cut short');
  });
});

describe('the model selector (ADR-0196)', () => {
  /**
   * Renders the panel with a model callback.
   *
   * @param state The chat state.
   * @returns The model callback's spy.
   */
  function renderWithModel(state: CompassChatState) {
    const onModel = vi.fn();
    act(() =>
      root.render(
        <CompassChatPanel
          state={state}
          onMessage={vi.fn()}
          onDraft={vi.fn()}
          onClear={vi.fn()}
          onClose={vi.fn()}
          onRetry={vi.fn()}
          onModel={onModel}
        />,
      ),
    );
    return onModel;
  }

  /**
   * The picker's button.
   *
   * @returns The button, or null when it is not shown.
   */
  const picker = () => host.querySelector<HTMLButtonElement>('button[data-compass-model]');

  /**
   * The open menu's rows.
   *
   * @returns The rows, none while it is closed.
   */
  const rows = () => [
    ...host.querySelectorAll<HTMLButtonElement>('[data-menu="compass-model"] [role="radio"]'),
  ];

  /**
   * Presses a key on the element with the focus.
   *
   * @param key The key.
   * @returns Nothing.
   */
  const pressKey = (key: string) =>
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    });

  it('is not shown without a model callback (an older call window)', () => {
    render(BASE);
    expect(picker()).toBeNull();
  });

  it('is an icon button named after the model in use: Opus by default, else the state model', () => {
    renderWithModel(BASE);
    expect(picker()!.textContent).toBe('');
    expect(picker()!.getAttribute('aria-label')).toBe('Compass model: Opus 5.6');
    expect(picker()!.getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toHaveLength(0);
    renderWithModel({ ...BASE, model: 'sonnet' });
    expect(picker()!.getAttribute('aria-label')).toBe('Compass model: Sonnet 5.5');
  });

  it('opens the models, newest Opus first, with the current one checked and focused', () => {
    renderWithModel({ ...BASE, model: 'sonnet' });
    act(() => picker()!.click());
    expect(picker()!.getAttribute('aria-expanded')).toBe('true');
    // ADR-0200: Opus newest first, then Sonnet newest first, then Haiku.
    expect(rows().map((row) => row.textContent)).toEqual([
      'Opus 5.6',
      'Opus 5.5',
      'Sonnet 5.6',
      'Sonnet 5.5',
      'Haiku 5.5',
    ]);
    expect(rows().map((row) => row.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'true',
      'false',
    ]);
    // The check mark is drawn on the current one only.
    expect(rows().map((row) => row.querySelector('svg') !== null)).toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
    expect(document.activeElement).toBe(rows()[3]);
  });

  it('shows a pick at once, sends it to the call window, closes and goes back to the question box', () => {
    const onModel = renderWithModel(BASE);
    act(() => picker()!.click());
    act(() => rows()[4]!.click());
    expect(onModel).toHaveBeenCalledExactlyOnceWith('haiku');
    expect(picker()!.getAttribute('aria-label')).toBe('Compass model: Haiku 5.5');
    expect(rows()).toHaveLength(0);
    expect(document.activeElement).toBe(host.querySelector('textarea'));
  });

  it('picking the current model sends nothing', () => {
    const onModel = renderWithModel(BASE);
    act(() => picker()!.click());
    act(() => rows()[0]!.click());
    expect(onModel).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);
  });

  it('moves with the arrow keys, Home and End; Esc closes the menu, not the panel', () => {
    renderWithModel(BASE);
    act(() => picker()!.click());
    pressKey('ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    pressKey('End');
    expect(document.activeElement).toBe(rows()[4]);
    pressKey('ArrowDown');
    expect(document.activeElement).toBe(rows()[0]);
    pressKey('ArrowUp');
    expect(document.activeElement).toBe(rows()[4]);
    pressKey('Home');
    expect(document.activeElement).toBe(rows()[0]);
    pressKey('Escape');
    expect(rows()).toHaveLength(0);
    expect(document.activeElement).toBe(picker());
    expect(host.querySelector('[aria-label="Compass private coach"]')).not.toBeNull();
  });

  it('closes on a press outside it', () => {
    renderWithModel(BASE);
    act(() => picker()!.click());
    act(() => {
      host.querySelector('header')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(rows()).toHaveLength(0);
  });

  it('keeps the keyboard in the overlay, so the menu is not closed by the window losing focus', () => {
    renderWithModel(BASE);
    expect(picker()!.closest('[data-keeps-focus]')).not.toBeNull();
  });

  it('is off while Compass is off', () => {
    renderWithModel({ ...BASE, enabled: false });
    expect(picker()!.disabled).toBe(true);
  });
});
