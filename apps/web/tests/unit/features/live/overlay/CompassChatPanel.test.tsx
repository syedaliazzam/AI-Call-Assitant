/**
 * Tests apps/web/src/features/live/overlay/CompassChatPanel.tsx (ADR-0180 fixes of 8 Dec 2026): each failure has its
 * own sentence and short code, with Retry only where asking again can help; fast typing keeps every character and
 * the call window gets the draft after a pause, at once when the panel closes or swaps; Enter sends and empties the
 * box (the sent text never becomes the call window's draft); every line of a reply is shown, numbered lines as a
 * list in place, and a cut reply says so. ADR-0182: Shift+Enter keeps writing, Esc closes after copying the draft,
 * chips send their question, the no-transcript banner follows the state, and the a11y roles (C-20) are there.
 * ADR-0196: the input bar's model selector (shown only with a model callback) lists the three Claude models, starts
 * on Opus or the state's model, shows a pick at once and sends it, and is off while Compass is off.
 * Rendered in happy-dom. Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassChatFailure, CompassChatState } from '@kite/shared';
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
 * @returns The callbacks' spies.
 */
function render(state: CompassChatState) {
  const spies = {
    onMessage: vi.fn<(question: string) => void>(),
    onDraft: vi.fn<(draft: string) => void>(),
    onClear: vi.fn(),
    onClose: vi.fn(),
    onRetry: vi.fn(),
  };
  act(() => root.render(<CompassChatPanel state={state} {...spies} />));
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

describe('keys and chips', () => {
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

  it('a chip sends its question and leaves the typed draft alone; chips wait while a reply streams', () => {
    const spies = render(BASE);
    type('my own words');
    const chip = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Next question',
    )!;
    act(() => chip.click());
    expect(spies.onMessage).toHaveBeenCalledWith('What should I ask next?');
    expect(host.querySelector('textarea')!.value).toBe('my own words');
    render({ ...BASE, status: 'streaming' });
    const busy = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Goals')!;
    expect(busy.disabled).toBe(true);
  });

  it('shows the no-transcript banner only while there is no transcript', () => {
    render({ ...BASE, noTranscript: true });
    expect(host.textContent).toContain('No transcript yet.');
    render({ ...BASE, noTranscript: false });
    expect(host.textContent).not.toContain('No transcript yet.');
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
   * The selector.
   *
   * @returns The selector, or null when it is not shown.
   */
  const selector = () =>
    host.querySelector<HTMLSelectElement>('select[aria-label="Compass model"]');

  it('is not shown without a model callback (an older call window)', () => {
    render(BASE);
    expect(selector()).toBeNull();
  });

  it('lists Opus, Sonnet and Haiku 5.5, Opus by default, the state model when it has one', () => {
    renderWithModel(BASE);
    expect([...selector()!.options].map((option) => option.textContent)).toEqual([
      'Opus 5.5',
      'Sonnet 5.5',
      'Haiku 5.5',
    ]);
    expect(selector()!.value).toBe('opus');
    renderWithModel({ ...BASE, model: 'sonnet' });
    expect(selector()!.value).toBe('sonnet');
  });

  it('shows a pick at once and sends it to the call window', () => {
    const onModel = renderWithModel(BASE);
    const box = selector()!;
    act(() => {
      box.value = 'haiku';
      box.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onModel).toHaveBeenCalledWith('haiku');
    expect(selector()!.value).toBe('haiku');
  });

  it('is off while Compass is off', () => {
    renderWithModel({ ...BASE, enabled: false });
    expect(selector()!.disabled).toBe(true);
  });
});
