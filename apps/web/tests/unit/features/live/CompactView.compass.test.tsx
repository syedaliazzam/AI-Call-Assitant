/**
 * Tests the Compass panel in the overlay (ADR-0166): src/features/live/CompactView.tsx, overlay/CompassSide.tsx,
 * src/features/compass/CompassCard.tsx and the Compass message of src/core/live/liveChannel.ts. The left side's tabs, the
 * hotkey and the green button that show or hide all of it (ADR-0173), the strip, what the shell is told, calm mode,
 * tracker mode, the buttons and the heads-up (ADR-0171), the one-glance card of ADR-0177 (one question, the ⚡ moment,
 * the progress strip with its "✓ goal" flash and amber, "What they told us", the checklist behind See plan, the quiet
 * state), and that without Compass (or with it off) the overlay is exactly as before. All content is invented.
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
import type { CompassChatState } from '@kite/shared';

vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPlatform: () => ({
    getShareProtection: async () => ({ supported: true, on: true }),
    setShareProtection: async (on: boolean) => ({ supported: true, on }),
    hotkeyModifier: () => 'Ctrl',
    checkHotkeys: async () => [],
    releaseOverlayFocus: () => undefined,
    // ADR-0201: the Compass panel asks for its quick-question keys (none held in these tests).
    setCompassQuickKeys: async () => null,
    onCompassQuick: () => () => undefined,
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
  mode: 'lead',
  goal: 'Agree on a pilot',
  goals: [
    {
      id: 'budget',
      title: 'Budget range',
      kind: 'learn',
      status: 'achieved',
      answer: '~40k',
      quote: 'about forty',
      note: '',
      isNew: false,
    },
    {
      id: 'when',
      title: 'Start date',
      kind: 'learn',
      status: 'missing',
      answer: '',
      quote: '',
      note: '',
      isNew: true,
    },
    {
      id: 'support',
      title: 'Support hours',
      kind: 'say',
      status: 'partial',
      answer: '',
      quote: 'nine to five',
      note: 'not the weekend',
      isNew: false,
    },
  ],
  nice: [],
  done: 1,
  total: 3,
  missing: ['Start date', 'Support hours'],
  stage: 'Pitch',
  minutesUsed: 12,
  plannedMinutes: 30,
  askNext: {
    text: 'When would you like to start?',
    goalId: 'when',
    why: 'not known yet',
    alternatives: [{ text: 'Which month suits you?', goalId: 'when', why: '' }],
    shownAt: 1,
  },
  askGoal: 'Start date',
  say: null,
  people: [],
  plan: null,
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
const MANUAL_CHAT_DISABLED: CompassChatState = {
  enabled: false,
  status: 'idle',
  messages: [],
  draft: '',
};
let manualChatState = MANUAL_CHAT_DISABLED;
let manualChatListeners = new Set<() => void>();
const manualChatStore = {
  get: (): CompassChatState => manualChatState,
  subscribe: (listener: () => void) => {
    manualChatListeners.add(listener);
    return () => manualChatListeners.delete(listener);
  },
};

let host: HTMLDivElement;
let root: Root;
let panels: OverlayPanels;
let state: CompactState;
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
        state={state}
        protection={null}
        onCommand={(command) => commands.push(command)}
        panels={panels}
        onPanels={(next) => {
          panels = next;
        }}
        onLayout={(layout) => layouts.push(layout)}
        {...(withCompass ? { compass: store } : {})}
        compassChat={manualChatStore}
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
  if (!button)
    throw new Error(
      `no button "${name}"; buttons: ${[...host.querySelectorAll('button')].map((one) => one.getAttribute('aria-label') ?? one.textContent).join('|')}`,
    );
  act(() => button.click());
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  current = null;
  listeners = new Set();
  panels = { transcript: false, answer: false };
  state = STATE;
  commands = [];
  layouts = [];
  manualChatState = MANUAL_CHAT_DISABLED;
  manualChatListeners = new Set();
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
    expect(host.querySelector('[aria-label*="Compass"]')).toBeNull();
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

describe('manual Compass swap', () => {
  it('opens Transcript first, swaps modes, and closes the active mode without losing the slot', () => {
    manualChatState = { ...MANUAL_CHAT_DISABLED, enabled: true };
    draw(false);
    act(() => manualChatListeners.forEach((listener) => listener()));
    press('Open the transcript');
    expect(panels.transcript).toBe(true);
    press('Open Compass');
    expect(panels.transcript).toBe(false);
    expect(host.querySelector('[aria-label="Compass private coach"]')).not.toBeNull();
    press('Close the transcript');
    expect(panels.transcript).toBe(true);
    expect(host.querySelector('[aria-label="Compass private coach"]')).toBeNull();
  });

  it('ADR-0182 (C-19): closing with the hotkey puts Transcript back when it was open before', () => {
    manualChatState = { ...MANUAL_CHAT_DISABLED, enabled: true };
    panels = { transcript: true, answer: false };
    /**
     * Draws the overlay as the shell does: the panels it was last told, and the hotkey's press count.
     *
     * @param hotkey How many times the Compass hotkey was pressed.
     * @returns Nothing.
     */
    const drawHotkey = (hotkey: number) =>
      act(() => {
        root.render(
          <CompactView
            state={state}
            protection={null}
            onCommand={(command) => commands.push(command)}
            panels={panels}
            onPanels={(next) => {
              panels = next;
            }}
            onLayout={(layout) => layouts.push(layout)}
            compassChat={manualChatStore}
            compassHotkey={hotkey}
          />,
        );
      });
    drawHotkey(0);
    drawHotkey(1);
    drawHotkey(1);
    expect(panels.transcript).toBe(false);
    expect(host.querySelector('[aria-label="Compass private coach"]')).not.toBeNull();
    drawHotkey(2);
    drawHotkey(2);
    expect(panels.transcript).toBe(true);
    expect(host.querySelector('[aria-label="Compass private coach"]')).toBeNull();
  });
});

// ADR-0180 (amended 8 Dec 2026): the Compass key does nothing while manual Compass is not allowed or not on.
describe('the Compass key while Compass is off', () => {
  it('changes no panel and opens nothing', () => {
    manualChatState = MANUAL_CHAT_DISABLED;
    panels = { transcript: true, answer: false };
    const drawHotkey = (hotkey: number) =>
      act(() => {
        root.render(
          <CompactView
            state={state}
            protection={null}
            onCommand={(command) => commands.push(command)}
            panels={panels}
            onPanels={(next) => {
              panels = next;
            }}
            onLayout={(layout) => layouts.push(layout)}
            compassChat={manualChatStore}
            compassHotkey={hotkey}
          />,
        );
      });
    drawHotkey(0);
    drawHotkey(1);
    drawHotkey(2);
    expect(panels.transcript).toBe(true);
    expect(host.querySelector('[aria-label="Compass private coach"]')).toBeNull();
  });
});

describe('the left side', () => {
  it('shows the card and tells the shell a panel is open', () => {
    draw();
    show(PANEL);
    const text = host.querySelector('[data-compass-panel]')!.textContent!;
    // ADR-0177: the strip: count, minutes left, the top two open must-haves; no stage.
    expect(text).toContain('1/3');
    expect(text).toContain('18 min left');
    expect(text).toContain('Missing: Start date, Support hours');
    expect(text).not.toContain('stage');
    // One question, its short why under it; no other questions.
    expect(text.indexOf('When would you like to start?')).toBeLessThan(
      text.indexOf('not known yet'),
    );
    expect(text).not.toContain('Which month suits you?');
    // Ask next, then the strip, then what they told us (folded).
    expect(text.indexOf('not known yet')).toBeLessThan(text.indexOf('1/3'));
    expect(text).toContain('What they told us (1)');
    expect(text).not.toContain('~40k');
    press('▸What they told us (1)');
    expect(host.querySelector('[aria-label="What they told us"]')!.textContent).toContain(
      'Budget range: ~40k',
    );
    // The full checklist is one click away.
    expect(text).not.toContain('about 40 thousand');
    press('See plan');
    const open = host.querySelector('[data-compass-panel]')!.textContent!;
    expect(open).toContain('Budget range ~40k');
    expect(open).toContain('Still: not the weekend');
    expect(open).toContain('about 40 thousand');
    expect(layouts.at(-1)).toMatchObject({ transcript: true, answer: false });
    expect(
      host.querySelector('[data-compass-panel] [title], [data-compass-panel] input'),
    ).toBeNull();
  });

  it('the Transcript tab opens the transcript beside the answer, with the question over the answer', () => {
    draw();
    show(PANEL);
    press('Transcript');
    expect(panels).toEqual({ transcript: true, answer: false });
    draw();
    expect(host.querySelector('[data-transcript-panel]')).not.toBeNull();
    expect(host.querySelector('[data-compass-panel]')).toBeNull();
    press('Open the answer window');
    draw();
    const answer = host.querySelector('[data-answer-panel]')!;
    expect(answer.textContent).toContain('When would you like to start?');
    press('Compass');
    expect(panels.transcript).toBe(false);
  });

  it('the held hotkey hides the whole left side, and brings back what was there', () => {
    draw();
    show(PANEL);
    show({ ...PANEL, switchCount: 1 });
    expect(host.querySelector('[data-compass-panel], [data-compass-strip]')).toBeNull();
    expect(layouts.at(-1)).toMatchObject({ transcript: false });
    show({ ...PANEL, switchCount: 2 });
    expect(host.querySelector('[data-compass-panel]')).not.toBeNull();
    // With the transcript's tab open, it comes back with the transcript.
    press('Transcript');
    draw();
    show({ ...PANEL, switchCount: 3 });
    expect(panels.transcript).toBe(false);
    draw();
    expect(host.querySelector('[data-transcript-panel], [data-compass-panel]')).toBeNull();
    show({ ...PANEL, switchCount: 4 });
    expect(panels.transcript).toBe(true);
  });

  it('works with click-through on: the held key arrives as a message, not as a press on the overlay', () => {
    state = { ...STATE, clickThrough: true };
    draw();
    show(PANEL);
    expect(host.querySelector('[data-compass-panel]')).not.toBeNull();
    show({ ...PANEL, switchCount: 1 });
    expect(host.querySelector('[data-compass-panel], [data-compass-strip]')).toBeNull();
    show({ ...PANEL, switchCount: 2 });
    expect(host.querySelector('[data-compass-panel]')).not.toBeNull();
  });

  it('the green transcript button does the same, and says so', () => {
    draw();
    show(PANEL);
    press('Close Compass and the transcript');
    expect(host.querySelector('[data-compass-panel], [data-compass-strip]')).toBeNull();
    press('Open Compass and the transcript');
    expect(host.querySelector('[data-compass-panel]')).not.toBeNull();
  });

  it('a collapsed Compass opens with the same press', () => {
    draw();
    show(PANEL);
    press('Collapse Compass');
    show({ ...PANEL, switchCount: 1 });
    expect(host.querySelector('[data-compass-panel]')).not.toBeNull();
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
  it('has Skip only (no Other, Used or Refresh); a tick and an untick are behind See plan', () => {
    draw();
    show(PANEL);
    const names = [...host.querySelectorAll('[data-compass-panel] button')].map(
      (one) => one.textContent,
    );
    expect(names).not.toContain('Used');
    expect(names).not.toContain('↻');
    expect(names).not.toContain('Other');
    press('Skip');
    press('See plan');
    press('Untick Budget range');
    press('Tick Start date');
    press('Edit plan');
    expect(commands).toEqual([
      { type: 'compass', action: 'skip' },
      { type: 'compass', action: 'untick', id: 'budget' },
      { type: 'compass', action: 'tick', id: 'when' },
      { type: 'compass', action: 'edit-plan' },
    ]);
  });

  it('shows a goal found in the call as New, and the quote on a tap', () => {
    draw();
    show(PANEL);
    press('See plan');
    expect(host.textContent).toContain('Start dateNew');
    expect(host.textContent).not.toContain('nine to five');
    press('Support hours: partly');
    expect(host.textContent).toContain('“nine to five”');
  });

  it('shows a triggered point as a ⚡ moment that 30 s or a click hides; the heads-up is behind See plan', () => {
    vi.useFakeTimers();
    try {
      draw();
      const say = {
        kind: 'objection' as const,
        text: 'Support is included.',
        file: 'offer.txt',
        id: 'support-point',
        when: 'they ask about support',
        shownAt: 5,
      };
      show({
        ...PANEL,
        plan: 'ready',
        say,
        warning: { kind: 'wrap-up', text: '4 min left: time to wrap up. Still open: Start date' },
      });
      const text = host.querySelector('[data-compass-panel]')!.textContent!;
      expect(host.querySelector('[data-compass-moment]')!.textContent).toBe(
        '⚡ They ask about supportSupport is included.',
      );
      // The moment sits under the question and over the strip.
      expect(text.indexOf('not known yet')).toBeLessThan(text.indexOf('⚡'));
      expect(text.indexOf('⚡')).toBeLessThan(text.indexOf('1/3'));
      expect(text).toContain('Plan ready, edit any time');
      expect(text).not.toContain('4 min left: time to wrap up');
      press('See plan');
      expect(host.textContent).toContain('4 min left: time to wrap up');
      act(() => vi.advanceTimersByTime(30_000));
      expect(host.querySelector('[data-compass-moment]')).toBeNull();
      // The same point called for again later is a new moment; a click hides it.
      show({ ...PANEL, say: { ...say, shownAt: 9 } });
      const moment = host.querySelector<HTMLButtonElement>('[data-compass-moment]')!;
      act(() => moment.click());
      expect(host.querySelector('[data-compass-moment]')).toBeNull();
      show({ ...PANEL, plan: 'ready' });
      press('Close the plan notice');
      expect(commands.at(-1)).toEqual({ type: 'compass', action: 'plan-seen' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('flashes "✓ goal" for 2 s when a goal completes, then updates the strip', () => {
    vi.useFakeTimers();
    try {
      draw();
      show(PANEL);
      // Done when the card opened: no flash.
      expect(host.textContent).not.toContain('✓ Budget range');
      const goals = PANEL.goals.map((one) =>
        one.id === 'when' ? { ...one, status: 'achieved' as const, answer: 'March' } : one,
      );
      show({ ...PANEL, goals, done: 2, missing: ['Support hours'] });
      const strip = () => host.querySelector('[data-compass-progress]')!.textContent!;
      expect(strip()).toContain('✓ Start date');
      expect(strip()).not.toContain('2/3');
      // Updates during the 2 s do not make it last longer.
      act(() => vi.advanceTimersByTime(1_000));
      show({ ...PANEL, goals, done: 2, missing: ['Support hours'], minutesUsed: 13 });
      act(() => vi.advanceTimersByTime(1_000));
      expect(strip()).not.toContain('✓');
      expect(strip()).toContain('2/3');
      expect(strip()).toContain('Missing: Support hours');
      expect(host.textContent).toContain('What they told us (2)');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a list per person in tracker mode, and flags what an action lacks', () => {
    draw();
    show({
      ...PANEL,
      mode: 'tracker',
      people: [
        {
          name: 'Sam',
          update: true,
          blocker: 'Waiting for access',
          actions: [{ text: 'Fix the login test', owner: '', due: '' }],
        },
      ],
    });
    expect(host.querySelector('[aria-label="People"]')).toBeNull();
    press('See plan');
    const people = host.querySelector('[aria-label="People"]')!.textContent!;
    expect(people).toContain('Sam');
    expect(people).toContain('Blocked: Waiting for access');
    expect(people).toContain('Fix the login test · no owner · no date');
  });

  it('in calm mode the first point not made replaces the question', () => {
    draw();
    show({ ...PANEL, calm: true });
    const card = host.querySelector('[data-compass-panel]')!.textContent!;
    expect(card).toContain('Make this pointSupport hours');
    expect(card).not.toContain('When would you like to start?');
  });

  it('turns the strip amber when time is short', () => {
    draw();
    show({ ...PANEL, tight: true, minutesUsed: 27 });
    const strip = host.querySelector('[data-compass-progress]')!;
    expect(strip.getAttribute('data-compass-progress')).toBe('tight');
    expect(strip.textContent).toContain('3 min left');
  });

  it('with nothing to show, has only the strip; says when it pauses and when it is off for the call', () => {
    draw();
    show({
      ...PANEL,
      askNext: null,
      done: 2,
      total: 2,
      missing: [],
      goals: PANEL.goals.filter((one) => one.kind !== 'learn'),
    });
    const scroll = host.querySelector('[data-compass-scroll]')!;
    expect(scroll.children).toHaveLength(1);
    expect(scroll.textContent).toContain('All must-haves covered');
    show({ ...PANEL, status: 'paused' });
    expect(host.textContent).toContain('Compass is paused for a moment.');
    expect(host.textContent).toContain('When would you like to start?');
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
