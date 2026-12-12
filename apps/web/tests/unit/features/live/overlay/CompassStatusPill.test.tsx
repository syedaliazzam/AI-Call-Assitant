/**
 * Tests apps/web/src/features/live/overlay/CompassStatusPill.tsx and the status line in CompassChatPanel.tsx's header
 * (ADR-0187): hidden when Compass is off; each state's word, dot token and full aria-label; the polite live region
 * holds the level only; after 5 minutes the pill greys out with "Updated N min ago" and a click says it is stale (the
 * overlay then asks for a new status); the panel header shows the level and reason. No percentage anywhere.
 * Rendered in happy-dom with fake timers. Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassChatState } from '@kite/shared';
import { STATUS_STALE_MS } from '@/core/compass/callStatus';
import { CompassChatPanel } from '@/features/live/overlay/CompassChatPanel';
import { CompassStatusPill, STATUS_CLOCK_MS } from '@/features/live/overlay/CompassStatusPill';

let host: HTMLDivElement;
let root: Root;

/** The fake clock's start. */
const START = new Date('2026-12-12T10:00:00Z').getTime();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(START);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

/** A judged call. */
const JUDGED: CompassChatState = {
  enabled: true,
  status: 'idle',
  messages: [],
  draft: '',
  early: false,
  practice: false,
  callStatus: {
    level: 'attention',
    confidence: 'high',
    reason: 'Pricing not discussed',
    updatedAt: START,
  },
};

/**
 * Renders the pill.
 *
 * @param state The chat state.
 * @returns The click spy.
 */
function render(state: CompassChatState) {
  const onSelect = vi.fn<(stale: boolean) => void>();
  act(() => root.render(<CompassStatusPill state={state} onSelect={onSelect} />));
  return onSelect;
}

/**
 * The pill's button.
 *
 * @returns The button, or null.
 */
const pill = () => host.querySelector<HTMLButtonElement>('button[data-compass-status]');

/**
 * The polite live region's text.
 *
 * @returns The text.
 */
const announced = () => host.querySelector('[role="status"]')?.textContent ?? null;

describe('CompassStatusPill', () => {
  it('renders nothing when Compass is off for the call', () => {
    render({ ...JUDGED, enabled: false });
    expect(host.innerHTML).toBe('');
  });

  it('shows the level as a word and a dot, with a full label and a polite live region', () => {
    render(JUDGED);
    const button = pill()!;
    expect(button.textContent).toBe('Needs attention');
    expect(button.dataset.compassStatus).toBe('attention');
    expect(button.querySelector('.bg-ui-dot-warning')).not.toBeNull();
    expect(button.className).toContain('h-6');
    expect(button.className).toContain('text-xs');
    expect(button.className).toContain('bg-ui-overlay-button');
    expect(button.getAttribute('aria-label')).toBe(
      'Call status: Needs attention. Pricing not discussed. Updated just now.',
    );
    const region = host.querySelector('[role="status"]')!;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(announced()).toBe('Needs attention');
    expect(host.textContent).not.toContain('%');
  });

  it('says "Likely …" at low confidence and uses each level’s dot token', () => {
    render({ ...JUDGED, callStatus: { ...JUDGED.callStatus!, confidence: 'low' } });
    expect(pill()!.textContent).toBe('Likely needs attention');
    render({ ...JUDGED, callStatus: { ...JUDGED.callStatus!, level: 'on-track' } });
    expect(pill()!.querySelector('.bg-ui-dot-success')).not.toBeNull();
    render({ ...JUDGED, callStatus: { ...JUDGED.callStatus!, level: 'off-track' } });
    expect(pill()!.textContent).toBe('Off track');
    expect(pill()!.querySelector('.bg-ui-danger')).not.toBeNull();
  });

  it('shows the neutral states: Ask Compass, Too early, Practice, Updating', () => {
    render({ ...JUDGED, callStatus: undefined });
    expect(pill()!.textContent).toBe('Ask Compass');
    expect(announced()).toBe('');
    render({ ...JUDGED, early: true });
    expect(pill()!.textContent).toBe('Too early');
    expect(pill()!.querySelector('.bg-ui-muted')).not.toBeNull();
    render({ ...JUDGED, practice: true });
    expect(pill()!.textContent).toBe('Practice');
    expect(announced()).toBe('Practice');
    render({ ...JUDGED, statusPending: true });
    expect(pill()!.textContent).toBe('Updating…');
    // A refresh is not a level change: the live region keeps the level.
    expect(announced()).toBe('Needs attention');
  });

  it('greys out after 5 minutes with its age, and a click then says it is stale', () => {
    const onSelect = render(JUDGED);
    act(() => pill()!.click());
    expect(onSelect).toHaveBeenLastCalledWith(false);
    act(() => vi.advanceTimersByTime(STATUS_STALE_MS + STATUS_CLOCK_MS));
    const button = pill()!;
    expect(button.dataset.stale).toBe('');
    expect(button.textContent).toBe('Needs attention · Updated 5 min ago');
    expect(button.querySelector('.bg-ui-muted')).not.toBeNull();
    expect(button.getAttribute('aria-label')).toContain('Updated 5 min ago. Select to refresh.');
    act(() => button.click());
    expect(onSelect).toHaveBeenLastCalledWith(true);
  });
});

describe('CompassChatPanel header status', () => {
  /**
   * Renders the panel.
   *
   * @param state The chat state.
   * @returns Nothing.
   */
  const panel = (state: CompassChatState) =>
    act(() =>
      root.render(
        <CompassChatPanel
          state={state}
          onMessage={vi.fn()}
          onDraft={vi.fn()}
          onClear={vi.fn()}
          onClose={vi.fn()}
          onRetry={vi.fn()}
        />,
      ),
    );

  it('shows the level and the reason under the title, and nothing before the first status', () => {
    panel(JUDGED);
    const line = host.querySelector('[data-compass-status-line]')!;
    expect(line.textContent).toBe('Call status: Needs attention · Pricing not discussed');
    expect(line.querySelector('.bg-ui-dot-warning')).not.toBeNull();
    panel({ ...JUDGED, callStatus: undefined });
    expect(host.querySelector('[data-compass-status-line]')).toBeNull();
  });
});
