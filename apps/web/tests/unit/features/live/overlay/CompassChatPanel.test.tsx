/**
 * Tests apps/web/src/features/live/overlay/CompassChatPanel.tsx (ADR-0180 fixes of 8 Dec 2026): each failure has its
 * own sentence and short code, with Retry only where asking again can help; fast typing keeps every character and
 * the call window gets the draft after a pause, at once when the panel closes or swaps; Enter sends and empties the
 * box (the sent text never becomes the call window's draft); every line of a reply is shown, numbered lines as a list in place, and a cut reply says so. Rendered in
 * happy-dom. Invented content only.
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
