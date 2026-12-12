/**
 * File: apps/web/src/features/live/overlay/StatusBar.tsx
 * Purpose: Show the compact overlay's live words and the transcript and answer window toggles. ADR-0187: the
 *          private Compass call status pill sits to the right of the Compass button.
 * Used by: CompactView.tsx
 * Depends on: @kite/shared, React, liveChannel, shownKeys, parts, CompassStatusPill
 * Architecture: ADR-0179, ADR-0187
 */
'use client';

import { hotkeyLabel, type CompassChatState } from '@kite/shared';
import { useLayoutEffect, useRef } from 'react';
import type { CompactChip, CompactState } from '@/core/live/liveChannel';
import { ExpandIcon, SparkIcon } from '@/ui/icons';
import { shownAccelerator, useHeldHotkeys } from '@/ui/shownKeys';
import { CompassStatusPill } from './CompassStatusPill';
import { ICON_BUTTON, LevelBars, tipShortcut, type LevelStore } from './parts';

/** Inputs for the compact status row. */
export interface StatusBarProps {
  /** Current call state. */
  state: CompactState | null;
  /** Live transcript phrases. */
  chips: readonly CompactChip[];
  /** Whether the transcript window is open. */
  transcriptOpen: boolean;
  /** Opens or closes only the transcript window. */
  onTranscript: (open: boolean) => void;
  /** Whether the answer window is open. */
  answerOpen?: boolean;
  /** Opens or closes only the answer window. */
  onAnswer?: (open: boolean) => void;
  /** Whether the transcript control represents the Compass left side too. */
  leftSide?: boolean;
  /** Whether Mac shortcut names should be shown. */
  mac: boolean;
  /** Live audio levels for the waveform. */
  levels?: LevelStore;
  /** Manual Compass is available for this session. */
  compassChat?: boolean;
  /** Whether the manual Compass side chat is open. */
  compassChatOpen?: boolean;
  /** Opens or closes manual Compass. */
  onCompassChat?: () => void;
  /** ADR-0180 (amended 8 Dec 2026): another app holds the Compass key, so the button's tooltip says to use it. */
  compassKeyTaken?: boolean;
  /** ADR-0187: the manual Compass state, for the call status pill (no pill without it). */
  compassState?: CompassChatState;
  /**
   * ADR-0187: the call status pill was clicked.
   *
   * @param stale True when its status is older than five minutes (a new one is then asked for).
   */
  onCompassStatus?: (stale: boolean) => void;
}

/** Maximum live phrases kept in the row. */
const MAX_CHIPS = 10;

/**
 * Renders the newest live phrases or the listening state.
 *
 * @param props.state Current call state.
 * @param props.chips Live transcript phrases.
 * @returns The live-words area.
 */
function WordsLine({
  state,
  chips,
}: {
  state: CompactState | null;
  chips: readonly CompactChip[];
}) {
  const shown = chips.slice(-MAX_CHIPS);
  const line = useRef<HTMLSpanElement>(null);
  const newest = shown.at(-1);
  const key = `${shown.length}:${newest?.id}:${newest?.text.length}`;

  useLayoutEffect(() => {
    const element = line.current;
    if (!element) return;
    const overflow = element.scrollWidth > element.clientWidth + 1;
    if (overflow) element.dataset.overflow = '';
    else delete element.dataset.overflow;
    if (overflow && typeof element.scrollTo === 'function') {
      element.scrollTo({ left: element.scrollWidth, behavior: 'smooth' });
    }
  }, [key]);

  if (shown.length === 0) {
    return (
      <span className="truncate text-[13px] text-ui-muted">
        {state && !state.ended && (state.audio.you || state.audio.them)
          ? 'Listening…'
          : 'Connecting to the call…'}
      </span>
    );
  }

  return (
    <span
      ref={line}
      data-words-line=""
      className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden data-[overflow]:[mask-image:linear-gradient(to_right,transparent,black_28px)]"
    >
      {shown.map((chip) => (
        <span
          key={chip.id}
          className={`shrink-0 whitespace-nowrap rounded-full border px-2 text-[13px] leading-5 ${chip.speaker === 'you' ? 'border-ui-you text-ui-you' : 'border-ui-border text-ui-text'}`}
        >
          {chip.text}
        </span>
      ))}
    </span>
  );
}

/**
 * Renders the live status row.
 *
 * @param props Status-row state and window toggles.
 * @returns The status row.
 * Rendered by: CompactView.tsx
 */
export function StatusBar(props: StatusBarProps) {
  const { state, mac, transcriptOpen } = props;
  useHeldHotkeys();
  const transcriptKey = shownAccelerator('transcript', mac);
  const answerKey = shownAccelerator('answer', mac);
  // ADR-0180 (amended 8 Dec 2026): the Compass key on its button's tooltip (Ctrl+Alt+C, ⌘⌥C).
  const compassKey = shownAccelerator('compass', mac);
  const leftWords = props.leftSide ? 'Compass and the transcript' : 'the transcript';
  const latestSpeaker = props.chips.at(-1)?.speaker ?? state?.pressTarget ?? 'them';

  return (
    <div
      role="group"
      aria-label="Status bar"
      className="relative flex h-11 shrink-0 items-center gap-1 px-1.5 [-webkit-app-region:drag]"
    >
      <button
        type="button"
        className={`${ICON_BUTTON} bg-ui-pill ${transcriptOpen ? 'ring-2 ring-ui-indicator' : ''}`}
        aria-label={`${transcriptOpen ? 'Close' : 'Open'} ${leftWords}`}
        aria-pressed={transcriptOpen}
        aria-keyshortcuts={hotkeyLabel(transcriptKey, mac)}
        data-tip={`${transcriptOpen ? 'Close' : 'Open'} ${leftWords} (${tipShortcut(transcriptKey, mac)})`}
        onClick={() => props.onTranscript(!transcriptOpen)}
      >
        <LevelBars on={state?.audio.them ?? false} levels={props.levels} />
      </button>
      <span className="mx-1 flex min-w-0 flex-1 items-center rounded-control bg-ui-overlay-button px-2 py-0.5 [-webkit-app-region:no-drag]">
        <span
          className={`mr-2 shrink-0 text-[12px] font-semibold ${latestSpeaker === 'you' ? 'text-ui-you' : 'text-ui-muted'}`}
        >
          {latestSpeaker === 'you' ? 'You' : 'Them'}
        </span>
        <WordsLine state={state} chips={props.chips} />
      </span>
      {props.compassChat && (
        <button
          type="button"
          className={`${ICON_BUTTON} ${props.compassChatOpen ? 'ring-2 ring-ui-indicator' : ''}`}
          aria-label={`${props.compassChatOpen ? 'Close' : 'Open'} Compass`}
          aria-pressed={props.compassChatOpen}
          aria-keyshortcuts={hotkeyLabel(compassKey, mac)}
          data-tip={
            props.compassKeyTaken
              ? `Private Compass (${tipShortcut(compassKey, mac)} is used by another app: use this button)`
              : `Private Compass (${tipShortcut(compassKey, mac)})`
          }
          onClick={props.onCompassChat}
        >
          <SparkIcon />
        </button>
      )}
      {props.compassChat && props.compassState && props.onCompassStatus && (
        <CompassStatusPill state={props.compassState} onSelect={props.onCompassStatus} />
      )}
      <button
        type="button"
        className={`${ICON_BUTTON} ${props.answerOpen ? 'ring-2 ring-ui-indicator' : ''}`}
        aria-label={props.answerOpen ? 'Close the answer window' : 'Open the answer window'}
        aria-pressed={props.answerOpen}
        aria-keyshortcuts={hotkeyLabel(answerKey, mac)}
        data-tip={`Answer window (${tipShortcut(answerKey, mac)})`}
        onClick={() => props.onAnswer?.(!props.answerOpen)}
      >
        <ExpandIcon />
      </button>
    </div>
  );
}
