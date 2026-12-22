/**
 * Tests apps/web/src/features/live/overlay/useCompassQuickKeys.ts through CompassChatPanel.tsx (ADR-0201): while the
 * panel is open and Compass is usable it asks the platform for the quick-question keys from any app, and gives them
 * up when Compass stops being usable and when the panel closes (unmounts); each key's press asks that button's exact
 * question through the panel's own send, nothing while a reply streams, nothing while Compass is off, and a second
 * press within QUICK_KEY_GAP_MS is dropped. The shared key list matches the buttons' keys. The platform is faked;
 * invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPASS_QUICK_HOTKEYS, type CompassChatState } from '@kite/shared';
import { COMPASS_QUICK_QUESTIONS } from '@/core/compass/quickQuestions';

/** The fake platform's record: what was asked, and the press listener while one is set. */
const platform = {
  asked: [] as boolean[],
  listener: null as ((number: number) => void) | null,
};
vi.mock('@/platform', () => ({
  getPlatform: () => ({
    setCompassQuickKeys: (on: boolean) => {
      platform.asked.push(on);
      return Promise.resolve(on ? true : null);
    },
    onCompassQuick: (handler: (number: number) => void) => {
      platform.listener = handler;
      return () => {
        if (platform.listener === handler) platform.listener = null;
      };
    },
  }),
}));

const { CompassChatPanel, QUICK_KEY_GAP_MS } =
  await import('@/features/live/overlay/CompassChatPanel');

let host: HTMLDivElement;
let root: Root;
let now = 10_000;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLElement.prototype.showPopover ??= () => undefined;
  platform.asked = [];
  platform.listener = null;
  now = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

/** An open, usable chat. */
const BASE: CompassChatState = { enabled: true, status: 'idle', messages: [], draft: '' };

/**
 * Renders the panel.
 *
 * @param state The chat state.
 * @returns The spy for asked questions.
 */
function render(state: CompassChatState) {
  const onMessage = vi.fn<(question: string) => void>();
  act(() =>
    root.render(
      <CompassChatPanel
        state={state}
        mac={false}
        onMessage={onMessage}
        onDraft={vi.fn()}
        onClear={vi.fn()}
        onClose={vi.fn()}
        onRetry={vi.fn()}
      />,
    ),
  );
  return onMessage;
}

/**
 * A press of a quick-question key from another app.
 *
 * @param number The key's number.
 */
function press(number: number) {
  act(() => platform.listener?.(number));
}

describe('the quick-question keys from any app (ADR-0201)', () => {
  it('are the buttons own keys, in their order', () => {
    expect(COMPASS_QUICK_QUESTIONS.map((quick) => quick.accelerator)).toEqual([
      ...COMPASS_QUICK_HOTKEYS,
    ]);
  });

  it('are asked for while the panel is open and Compass is usable', () => {
    render(BASE);
    expect(platform.asked).toEqual([true]);
    expect(platform.listener).not.toBeNull();
  });

  it('each ask its own button question, through the panel', () => {
    const onMessage = render(BASE);
    COMPASS_QUICK_QUESTIONS.forEach((quick, index) => {
      now += QUICK_KEY_GAP_MS;
      press(index + 1);
      expect(onMessage).toHaveBeenLastCalledWith(quick.question);
    });
    expect(onMessage).toHaveBeenCalledTimes(5);
  });

  it('do nothing while a reply streams', () => {
    const onMessage = render({ ...BASE, status: 'streaming' });
    press(1);
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('are not asked for, and do nothing, while Compass is off', () => {
    const onMessage = render({ ...BASE, enabled: false });
    expect(platform.asked).toEqual([]);
    press(1);
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('are given up when Compass stops being usable', () => {
    render(BASE);
    render({ ...BASE, enabled: false });
    expect(platform.asked).toEqual([true, false]);
    expect(platform.listener).toBeNull();
  });

  it('are given up when the panel closes', () => {
    render(BASE);
    act(() => root.render(<div />));
    expect(platform.asked).toEqual([true, false]);
    expect(platform.listener).toBeNull();
  });

  it('are asked for once, not again on each new render', () => {
    render(BASE);
    render({ ...BASE, messages: [{ role: 'user', text: 'What next?' }] });
    expect(platform.asked).toEqual([true]);
  });

  it('drop a second press that comes too soon (a held key)', () => {
    const onMessage = render(BASE);
    press(2);
    now += QUICK_KEY_GAP_MS - 1;
    press(2);
    expect(onMessage).toHaveBeenCalledTimes(1);
    now += 1;
    press(3);
    expect(onMessage).toHaveBeenCalledTimes(2);
  });
});
