/**
 * File: apps/web/src/features/live/overlay/CompassStatusPill.tsx
 * Purpose: ADR-0187: the private call status pill to the right of the Compass button on the overlay's status row:
 *          an 8 px dot and a word (On track, Needs attention, Off track, "Likely …", Too early, Practice, Ask
 *          Compass, Updating…), greyed with "Updated N min ago" after 5 minutes. The word carries the meaning, not
 *          only the colour. A click opens Compass and, when the status is stale, asks for a new one. No animation and
 *          no sound; a polite live region reads out the level only when it changes. Never a percentage.
 * Used by: src/features/live/overlay/StatusBar.tsx
 * Depends on: @kite/shared (CompassChatState), React, src/core/compass/callStatus.ts
 * Architecture: docs/decisions/ADR-0187-compass-call-status-indicator.md
 */
'use client';

import type { CompassChatState } from '@kite/shared';
import { useEffect, useState } from 'react';
import { announcedLevel, callStatusLook, callStatusView } from '@/core/compass/callStatus';

/** How often the pill re-reads the clock for its age and staleness, ms (a plain re-render, no animation). */
export const STATUS_CLOCK_MS = 30_000;

/**
 * ADR-0187: the time for a status's age, re-read every STATUS_CLOCK_MS while there is a status (no timer before).
 *
 * @param updatedAt When the status arrived, or undefined when there is none.
 * @returns The current time (Date.now()), at most STATUS_CLOCK_MS old.
 * Called from: CompassStatusPill, CompassChatPanel.tsx
 */
export function useStatusNow(updatedAt: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (updatedAt === undefined) return;
    // A status newer than `now` reads as "just now" (the age is never negative) until the next tick.
    const timer = setInterval(() => setNow(Date.now()), STATUS_CLOCK_MS);
    return () => clearInterval(timer);
  }, [updatedAt]);
  return now;
}

/** Inputs for the pill. */
export interface CompassStatusPillProps {
  /** The manual Compass state (as the overlay receives it). */
  state: CompassChatState;
  /**
   * The pill was clicked: open Compass, and ask for a new status when `stale` is true.
   *
   * @param stale True when the status shown is older than five minutes.
   */
  onSelect: (stale: boolean) => void;
}

/**
 * ADR-0187: the call status pill. Renders nothing when Compass is off for the call.
 *
 * @param props See CompassStatusPillProps.
 * @returns The pill, or null.
 * Rendered by: StatusBar.tsx
 */
export function CompassStatusPill({ state, onSelect }: CompassStatusPillProps) {
  const now = useStatusNow(state.callStatus?.updatedAt);
  const view = callStatusView(state, now);
  if (view.kind === 'hidden') return null;
  const look = callStatusLook(view);
  const stale = view.kind === 'level' && view.stale;
  return (
    <>
      <button
        type="button"
        data-compass-status={view.kind === 'level' ? view.level : view.kind}
        data-stale={stale ? '' : undefined}
        className="inline-flex h-6 min-w-0 max-w-[11rem] shrink-0 items-center gap-1.5 rounded-full bg-ui-overlay-button px-2 text-xs hover:bg-ui-overlay-button-hover focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] [-webkit-app-region:no-drag]"
        aria-label={look.label}
        data-tip={look.age ? `${look.word} · ${look.age}` : look.word}
        onClick={() => onSelect(stale)}
      >
        <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${look.dot}`} />
        <span aria-hidden="true" className={`truncate ${look.text}`}>
          {look.word}
          {look.age && <span className="text-ui-muted"> · {look.age}</span>}
        </span>
      </button>
      {/* Read out only when the level itself changes (never for a refresh, the age or the reason). */}
      <span role="status" aria-live="polite" className="sr-only">
        {announcedLevel(state)}
      </span>
    </>
  );
}
