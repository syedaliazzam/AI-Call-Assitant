/**
 * File: apps/web/src/features/live/overlay/CompassSide.tsx
 * Purpose: The overlay's left side while Compass is in the call (ADR-0166): the "Compass | Transcript" tabs, the
 *          Compass panel, its collapsed strip ("3/6"), its width divider, and the thin "Ask next" strip over the
 *          answers. Each piece reads the Compass store itself, so a Compass update never re-renders the answer panel.
 * Used by: src/features/live/CompactView.tsx
 * Depends on: src/features/compass/CompassCard.tsx, src/core/storage/compassPanelPrefs.ts, React
 * Architecture: docs/decisions/ADR-0166-compass-overlay-panel.md
 *
 * Inside the overlay's own window, so the same content protection covers it. No new window, menu, notification or
 * tooltip.
 */
'use client';

import {
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { CompassCommand, CompassPanel } from '@/core/compass/panel';
import {
  clampCompassWidth,
  closeMacTip,
  COMPASS_WIDTH,
  macTipClosed,
} from '@/core/storage/compassPanelPrefs';
import { AskNextStrip, CompassCard } from '@/features/compass/CompassCard';
import { BUTTON } from './parts';

/** Where the overlay's Compass pieces read what to show. */
export interface CompassStore {
  /** What to show, or null while Compass is not in the call. */
  get: () => CompassPanel | null;
  /**
   * Listens for changes.
   * @param listener Called after each change.
   * @returns Stops listening.
   */
  subscribe: (listener: () => void) => () => void;
}

/** The store of a window without Compass. */
export const NO_COMPASS: CompassStore = { get: () => null, subscribe: () => () => undefined };

/**
 * What Compass shows now.
 *
 * @param store The store.
 * @returns The panel, or null.
 * Called from: the pieces below
 */
function useCompassPanel(store: CompassStore): CompassPanel | null {
  return useSyncExternalStore(store.subscribe, store.get, () => null);
}

/**
 * Whether Compass is in the call: changes only when it appears or goes, so its reader is not re-rendered by updates.
 *
 * @param store The store.
 * @returns True while there is something to show.
 * Called from: CompactView.tsx
 */
export function useCompassPresent(store: CompassStore): boolean {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get() !== null,
    () => false,
  );
}

/**
 * Whether Compass's own pieces are shown: not while the user has turned it off for this call.
 *
 * @param store The store.
 * @returns True while it is shown.
 * Called from: CompactView.tsx
 */
export function useCompassShown(store: CompassStore): boolean {
  return useSyncExternalStore(
    store.subscribe,
    () => {
      const panel = store.get();
      return panel !== null && panel.status !== 'off';
    },
    () => false,
  );
}

/** Which tab of the left side is open. */
export type LeftTab = 'compass' | 'transcript';

/** Props for LeftTabs. */
export interface LeftTabsProps {
  /** The tab that is open (in a wide overlay both are shown: 'compass' with `transcriptToo`). */
  tab: LeftTab;
  /** True in a wide overlay with the transcript open beside Compass. */
  transcriptToo?: boolean;
  /** Opens a tab. */
  onTab: (tab: LeftTab) => void;
  /** Collapses the left side to the strip. */
  onCollapse: () => void;
}

/**
 * The "Compass | Transcript" tabs at the top of the left side.
 *
 * @param props See LeftTabsProps.
 * @returns The tabs.
 * Rendered by: CompactView.tsx (over the transcript), CompassSide (over Compass)
 */
export function LeftTabs({ tab, transcriptToo = false, onTab, onCollapse }: LeftTabsProps) {
  const item = (value: LeftTab, label: string, selected: boolean) => (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className={`h-8 rounded-control px-2.5 text-[13px] focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] ${selected ? 'bg-ui-overlay-button font-semibold text-ui-text' : 'text-ui-muted hover:text-ui-text'}`}
      onClick={() => onTab(value)}
    >
      {label}
    </button>
  );
  return (
    <div className="flex shrink-0 items-center gap-1 px-1.5 pt-1.5">
      <div role="tablist" aria-label="Left side" className="flex min-w-0 flex-1 gap-1">
        {item('compass', 'Compass', tab === 'compass')}
        {item('transcript', 'Transcript', tab === 'transcript' || transcriptToo)}
      </div>
      <button
        type="button"
        className={`${BUTTON} h-7 shrink-0 px-2 text-[13px]`}
        aria-label="Collapse Compass"
        onClick={onCollapse}
      >
        ‹
      </button>
    </div>
  );
}

/** Props for CompassSide. */
export interface CompassSideProps extends LeftTabsProps {
  /** Where the panel reads what to show. */
  store: CompassStore;
  /** Sends what the user pressed. */
  onCommand: (command: CompassCommand) => void;
  /** The text size chosen in the menu. */
  fontScale: number;
  /** True on macOS (the one-line tip). */
  mac: boolean;
}

/**
 * The Compass panel's contents.
 *
 * @param props See CompassSideProps.
 * @returns The panel.
 * Rendered by: CompactView.tsx
 */
export function CompassSide({ store, onCommand, fontScale, mac, ...tabs }: CompassSideProps) {
  const panel = useCompassPanel(store);
  const [tipClosed, setTipClosed] = useState(macTipClosed);
  if (!panel) return null;
  return (
    <section aria-label="Compass" className="flex min-h-0 flex-auto flex-col">
      <LeftTabs {...tabs} />
      <div className="flex min-h-0 flex-auto flex-col" style={{ zoom: fontScale }}>
        <CompassCard panel={panel} onCommand={onCommand} size="overlay" />
      </div>
      {mac && !tipClosed && (
        <div className="flex shrink-0 items-center gap-2 px-3 pb-2 text-[12px] text-ui-muted">
          <span className="min-w-0 flex-1">Share a window, not your whole screen</span>
          <button
            type="button"
            className={`${BUTTON} h-6 shrink-0 px-1.5 text-[12px]`}
            aria-label="Close the tip"
            onClick={() => {
              closeMacTip();
              setTipClosed(true);
            }}
          >
            ×
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * The collapsed strip: the progress, and a press opens Compass.
 *
 * @param props.store  Where it reads what to show.
 * @param props.onOpen Opens the left side.
 * @returns The strip.
 * Rendered by: CompactView.tsx
 */
export function CompassStrip({
  store,
  onOpen,
}: {
  /** Where it reads what to show. */
  store: CompassStore;
  /** Opens the left side. */
  onOpen: () => void;
}) {
  const panel = useCompassPanel(store);
  if (!panel) return null;
  return (
    <button
      type="button"
      aria-label={`Open Compass: ${panel.done} of ${panel.total} goals`}
      className="flex h-full min-h-11 w-full flex-col items-center justify-start gap-1 rounded-control py-2 text-[13px] font-semibold text-ui-text hover:bg-ui-overlay-button focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
      onClick={onOpen}
    >
      <span>
        {panel.done}/{panel.total}
      </span>
      <span aria-hidden="true" className="text-ui-muted">
        ›
      </span>
    </button>
  );
}

/**
 * The thin "Ask next" strip over the answers, while the transcript has the left side.
 *
 * @param props.store     Where it reads what to show.
 * @param props.onCommand Sends what the user pressed.
 * @returns The strip, or nothing.
 * Rendered by: CompactView.tsx (the answer panel)
 */
export function AnswerStrip({
  store,
  onCommand,
}: {
  /** Where it reads what to show. */
  store: CompassStore;
  /** Sends what the user pressed. */
  onCommand: (command: CompassCommand) => void;
}) {
  const panel = useCompassPanel(store);
  return panel ? <AskNextStrip panel={panel} onCommand={onCommand} /> : null;
}

/** How far one arrow key press moves the divider, CSS px. */
const DIVIDER_STEP = 10;

/**
 * The divider on Compass's right edge: drag it, or the arrow keys, between 260 and 380 px; a double-click resets it.
 *
 * @param props.width    The panel's width, CSS px.
 * @param props.scale    Screen pixels per CSS px of the page (the UI zoom).
 * @param props.onMove   Shows a new width while it moves.
 * @param props.onCommit Remembers it.
 * @returns The divider.
 * Rendered by: CompactView.tsx
 */
export function CompassDivider({
  width,
  scale,
  onMove,
  onCommit,
}: {
  /** The panel's width, CSS px. */
  width: number;
  /** Screen pixels per CSS px of the page. */
  scale: number;
  /** Shows a new width while it moves. */
  onMove: (width: number) => void;
  /** Remembers it. */
  onCommit: (width: number) => void;
}) {
  // Where the drag started (a ref: pointer events fire faster than renders).
  const from = useRef<{ x: number; width: number; last: number } | null>(null);
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = from.current;
    if (!drag) return;
    drag.last = clampCompassWidth(drag.width + (event.clientX - drag.x) / (scale || 1));
    onMove(drag.last);
  };
  const finish = () => {
    const drag = from.current;
    from.current = null;
    if (drag) onCommit(drag.last);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === 'ArrowLeft' ? -DIVIDER_STEP : event.key === 'ArrowRight' ? DIVIDER_STEP : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = clampCompassWidth(width + step);
    onMove(next);
    onCommit(next);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Compass"
      aria-valuemin={COMPASS_WIDTH.min}
      aria-valuemax={COMPASS_WIDTH.max}
      aria-valuenow={width}
      tabIndex={0}
      data-compass-divider=""
      // As PanelSplit: 12 px to grab inside the 6 px gap, outside every drag region.
      className="group relative z-10 -mx-[9px] hidden w-3 shrink-0 cursor-col-resize items-center justify-center self-stretch touch-none rounded-control focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] @min-[600px]/overlay:flex [-webkit-app-region:no-drag]"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        from.current = { x: event.clientX, width, last: width };
      }}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onDoubleClick={() => {
        onMove(COMPASS_WIDTH.default);
        onCommit(COMPASS_WIDTH.default);
      }}
      onKeyDown={onKeyDown}
    >
      <span
        aria-hidden="true"
        className="h-8 w-1 rounded-full bg-ui-border opacity-70 transition-opacity duration-(--k-dur) group-hover:bg-ui-muted group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </div>
  );
}
