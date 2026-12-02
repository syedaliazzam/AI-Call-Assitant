/**
 * Tests the Compass panel in the overlay (ADR-0166): src/features/live/CompactView.tsx, overlay/CompassSide.tsx,
 * src/features/compass/CompassCard.tsx and the Compass message of src/core/live/liveChannel.ts. The left side's tabs,
 * the hotkey's switch, the strip, what the shell is told, calm mode, the buttons, and that without Compass (or with it
 * off) the overlay is exactly as before. All content is invented.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassPanel } from '@/core/compass/panel';
import {
  openLiveChannel,
  type ChannelPort,
  type CompactCommand,
  type CompactState,
} from '@/core/live/liveChannel';
import type { OverlayPanels } from '@/core/storage/overlayPrefs';

vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPlatform: () => ({
    getShareProtection: async () => ({ supported: true, on: true }),
    setShareProtection: async (on: boolean) => ({ supported: true, on }),
    hotkeyModifier: () => 'Ctrl',
    checkHotkeys: async () => [],
    releaseOverlayFocus: () => undefined,
  }),
  isMacComputer: () => false,
}));
const { CompactView } = await import('@/features/live/CompactView');

/** A call with no answer yet. */
const STATE: CompactState = {
  audio: { you: true, them: true },
  chips: [],
  answer: null,
  index: -1,
  total: 0,
  answering: false,
  capturing: false,
  notice: null,
  ended: false,
};

/** A Compass card. */
const PANEL: CompassPanel = {
  status: 'listening',
  goal: 'Agree on a pilot',
  goals: [
    {
      id: 'budget',
      label: 'Budget range',
      kind: 'learn',
      status: 'achieved',
      quote: 'about forty',
      note: '',
    },
    { id: 'when', label: 'Start date', kind: 'learn', status: 'missing', quote: '', note: '' },
    {
      id: 'support',
      label: 'Support hours',
      kind: 'say',
      status: 'partial',
      quote: 'nine to five',
      note: '',
    },
  ],
  done: 1,
  total: 3,
  minutesUsed: 12,
  plannedMinutes: 30,
  askNext: {
    text: 'When would you like to start?',
    goalId: 'when',
    why: 'not known yet',
    alternatives: ['Which month suits you?'],
    shownAt: 1,
  },
  askGoal: 'Start date',
  points: ['Support hours'],
  facts: [{ key: 'Budget', value: 'about 40 thousand', quote: 'about forty' }],
  warning: null,
  calm: false,
  canContinue: false,
  practice: false,
  switchCount: 0,
};

/** The card shown, and who listens. */
let current: CompassPanel | null;
let listeners: Set<() => void>;
const store = {
  get: () => current,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

let host: HTMLDivElement;
let root: Root;
let panels: OverlayPanels;
let commands: CompactCommand[];
let layouts: { transcript: boolean; answer: boolean }[];

/**
 * Draws the overlay.
 *
 * @param withCompass False for a window without Compass at all.
 */
function draw(withCompass = true) {
  act(() => {
    root.render(
      <CompactView
        state={STATE}
        protection={null}
        onCommand={(command) => commands.push(command)}
        panels={panels}
        onPanels={(next) => {
          panels = next;
        }}
        onLayout={(layout) => layouts.push(layout)}
        {...(withCompass ? { compass: store } : {})}
      />,
    );
  });
}

/**
 * Changes the card, as a message from the live page does.
 *
 * @param panel The card.
 */
function show(panel: CompassPanel | null) {
  act(() => {
    current = panel;
    for (const listener of listeners) listener();
  });
}

/**
 * Presses a button by its words.
 *
 * @param name Its text or aria-label.
 */
function press(name: string) {
  const button = [...host.querySelectorAll('button')].find(
    (one) => one.textContent?.trim() === name || one.getAttribute('aria-label') === name,
  );
  if (!button) throw new Error(`no button "${name}"`);
  act(() => button.click());
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  current = null;
  listeners = new Set();
  panels = { transcript: false, answer: false };
  commands = [];
  layouts = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('without Compass', () => {
  it('the overlay has none of it, with or without the store', () => {
    draw(false);
    const before = host.innerHTML;
    act(() => root.render(null));
    draw();
    expect(host.innerHTML).toBe(before);
    expect(host.querySelector('[data-compass-panel], [data-compass-strip]')).toBeNull();
    expect(layouts.at(-1)).toMatchObject({ transcript: false, answer: false });
  });

  it('turned off for the call, it is the same again', () => {
    draw();
    show(PANEL);
    expect(host.querySelector('[data-compass-panel]')).not.toBeNull();
    show({ ...PANEL, status: 'off' });
    expect(host.querySelector('[data-compass-panel], [data-compass-strip]')).toBeNull();
    expect(layouts.at(-1)).toMatchObject({ transcript: false });
  });
});

describe('the left side', () => {
  it('shows the card and tells the shell a panel is open', () => {
    draw();
    show(PANEL);
    const text = host.querySelector('[data-compass-panel]')!.textContent!;
    expect(text).toContain('Agree on a pilot');
    expect(text).toContain('1 of 3');
    expect(text).toContain('12 of 30 min');
    expect(text).toContain('When would you like to start?');
    expect(text).toContain('about 40 thousand');
    expect(layouts.at(-1)).toMatchObject({ transcript: true, answer: false });
    expect(
      host.querySelector('[data-compass-panel] [title], [data-compass-panel] input'),
    ).toBeNull();
  });

  it('the Transcript tab opens the transcript beside the answer, with the question over the answer', () => {
    draw();
    show(PANEL);
    press('Transcript');
    expect(panels).toEqual({ transcript: true, answer: true });
    draw();
    expect(host.querySelector('[data-transcript-panel]')).not.toBeNull();
    expect(host.querySelector('[data-compass-panel]')).toBeNull();
    const answer = host.querySelector('[data-answer-panel]')!;
    expect(answer.textContent).toContain('When would you like to start?');
    press('Compass');
    expect(panels.transcript).toBe(false);
  });

  it('the held hotkey switches the tab', () => {
    draw();
    show(PANEL);
    show({ ...PANEL, switchCount: 1 });
    expect(panels.transcript).toBe(true);
    draw();
    show({ ...PANEL, switchCount: 2 });
    expect(panels.transcript).toBe(false);
  });

  it('collapses to the strip, which is remembered and opens again', () => {
    draw();
    show(PANEL);
    press('Collapse Compass');
    expect(host.querySelector('[data-compass-strip]')!.textContent).toContain('1/3');
    expect(host.querySelector('[data-compass-panel]')).toBeNull();
    expect(localStorage.getItem('kite.compass.collapsed')).toBe('true');
    press('Open Compass: 1 of 3 goals');
    expect(host.querySelector('[data-compass-panel]')).not.toBeNull();
  });
});

describe('the card', () => {
  it('sends Used, Skip, another wording, Undo and Refresh', () => {
    draw();
    show(PANEL);
    press('Used');
    press('Skip');
    press('More');
    press('Used: Which month suits you?');
    press('Budget range: achieved');
    press('Undo');
    press('Look again');
    expect(commands).toEqual([
      { type: 'compass', action: 'used' },
      { type: 'compass', action: 'skip' },
      { type: 'compass', action: 'used', text: 'Which month suits you?' },
      { type: 'compass', action: 'undo', id: 'budget' },
      { type: 'compass', action: 'refresh' },
    ]);
  });

  it('shows the quote on a tap', () => {
    draw();
    show(PANEL);
    expect(host.textContent).not.toContain('nine to five');
    press('Support hours: partly');
    expect(host.textContent).toContain('“nine to five”');
  });

  it('in calm mode the points replace the question', () => {
    draw();
    show({ ...PANEL, calm: true });
    const card = host.querySelector('[data-compass-panel]')!.textContent!;
    expect(card).toContain('Points not mentioned yet');
    expect(card).not.toContain('When would you like to start?');
  });

  it('says it listens at the start, the time warning, and when it is off for the call', () => {
    draw();
    const empty: CompassPanel = {
      ...PANEL,
      goals: PANEL.goals.map((goal) => ({ ...goal, status: 'missing' as const })),
      done: 0,
      facts: [],
      askNext: null,
    };
    show(empty);
    expect(host.textContent).toContain('Listening… goals will update as you talk');
    show({ ...empty, warning: { kind: 'time', text: '10 minutes left, 3 goals still open' } });
    expect(host.textContent).toContain('10 minutes left, 3 goals still open');
    show({ ...PANEL, status: 'disabled' });
    expect(host.textContent).toContain('Compass is off for this call.');
  });
});

describe('the Compass message', () => {
  /**
   * A fake channel: what is posted is kept.
   *
   * @param posted The messages.
   * @returns The opener.
   */
  const open = (posted: unknown[]) => (): ChannelPort => ({
    onmessage: null,
    postMessage: (message) => posted.push(message),
    close: () => undefined,
  });

  it('is its own kind and goes at most every 200 ms, the last one always', () => {
    vi.useFakeTimers();
    const posted: { kind: string; panel: CompassPanel | null }[] = [];
    const link = openLiveChannel('s', open(posted));
    link.publishCompass(PANEL);
    link.publishCompass({ ...PANEL, done: 2 });
    link.publishCompass({ ...PANEL, done: 3 });
    expect(posted).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(posted.map((message) => [message.kind, message.panel?.done])).toEqual([
      ['compass', 1],
      ['compass', 3],
    ]);
    link.publishCompass(null);
    expect(posted.at(-1)!.panel).toBeNull();
    link.close();
    vi.useRealTimers();
  });

  it('reaches the overlay, a damaged one does not', () => {
    const seen: (CompassPanel | null)[] = [];
    let port: ChannelPort | null = null;
    const link = openLiveChannel('s', () => {
      port = { onmessage: null, postMessage: () => undefined, close: () => undefined };
      return port;
    });
    link.onCompass((panel) => seen.push(panel));
    const receive = (data: unknown) => port!.onmessage!({ data } as MessageEvent);
    receive({ kind: 'compass', panel: PANEL });
    receive({ kind: 'compass', panel: { status: 1 } });
    receive({ kind: 'compass', panel: null });
    expect(seen).toEqual([PANEL, null]);
  });
});
