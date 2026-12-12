/**
 * File: apps/web/src/core/compass/callStatus.ts
 * Purpose: ADR-0187: what the Compass call status pill and the Compass panel header show, from the chat state:
 *          hidden when Compass is off, "Practice" (no judgement) in practice, "Too early" while the other side has
 *          said under 60 words or the call is under 2 minutes, "Updating…" during a refresh, "Ask Compass" before the
 *          first status, then On track / Needs attention / Off track ("Likely …" at low confidence), greyed with
 *          "Updated N min ago" after 5 minutes. Never a percentage. Also the two counts the live page needs for the
 *          early and practice rules.
 * Used by: src/features/live/useCompassChat.ts, src/features/live/overlay/CompassStatusPill.tsx,
 *          src/features/live/overlay/CompassChatPanel.tsx
 * Depends on: @kite/shared (CompassChatState, CompassStatusLevel)
 * Architecture: docs/decisions/ADR-0187-compass-call-status-indicator.md
 *
 * The reason is the user's call content: shown to the user only, never logged.
 */
import type { CompassChatState, CompassStatusLevel } from '@kite/shared';

/** After this long a status is stale: greyed, with its age, and a click asks for a new one, ms (5 minutes). */
export const STATUS_STALE_MS = 5 * 60_000;

/** Below this many words from the other side the call is too new to judge. */
export const EARLY_THEM_WORDS = 60;

/** Below this much call time the call is too new to judge, ms (2 minutes). */
export const EARLY_CALL_MS = 2 * 60_000;

/** A transcript line as the counts read it. */
export interface StatusLine {
  /** Who spoke. */
  speaker: 'you' | 'them';
  /** The words. Never logged. */
  text: string;
  /** False while the line is still being written (absent counts as finished). */
  final?: boolean;
}

/**
 * Whether the other side's finished lines hold at least `words` words (stops counting once they do).
 *
 * @param lines The transcript's lines.
 * @param words The number of words to reach.
 * @returns True when reached.
 * Called from: src/features/live/useCompassChat.ts; tests
 */
export function themSaidAtLeast(lines: readonly StatusLine[], words: number): boolean {
  let count = 0;
  for (const line of lines) {
    if (line.speaker !== 'them' || line.final === false) continue;
    count += line.text.trim().split(/\s+/).filter(Boolean).length;
    if (count >= words) return true;
  }
  return false;
}

/**
 * Whether the call is too new to judge.
 *
 * @param themEnough True when the other side said at least EARLY_THEM_WORDS words.
 * @param callMs     How long the call has run, ms.
 * @returns True when too early.
 * Called from: src/features/live/useCompassChat.ts; tests
 */
export function isEarly(themEnough: boolean, callMs: number): boolean {
  return !themEnough || callMs < EARLY_CALL_MS;
}

/** What the pill and the panel header show. */
export type CallStatusView =
  | {
      /** Compass is off for this call: nothing is shown. */
      kind: 'hidden';
    }
  | {
      /** 'ask': no status yet; 'early': too new to judge; 'practice': a practice call; 'updating': a refresh runs. */
      kind: 'ask' | 'early' | 'practice' | 'updating';
    }
  | {
      /** A judged status. */
      kind: 'level';
      /** The level. */
      level: Exclude<CompassStatusLevel, 'early'>;
      /** Low confidence shows "Likely …". */
      confidence: 'high' | 'low';
      /** The main evidence or gap. Never logged. */
      reason: string;
      /** True after STATUS_STALE_MS: greyed, with its age; a click refreshes it. */
      stale: boolean;
      /** Whole minutes since it arrived. */
      minutes: number;
    };

/**
 * ADR-0187: what to show for the chat state now.
 *
 * @param state The manual Compass state.
 * @param now   The current time (Date.now()).
 * @returns The view.
 * Called from: CompassStatusPill.tsx, CompassChatPanel.tsx; tests
 */
export function callStatusView(state: CompassChatState, now: number): CallStatusView {
  if (!state.enabled) return { kind: 'hidden' };
  if (state.practice) return { kind: 'practice' };
  const status = state.callStatus;
  if (state.early || status?.level === 'early') return { kind: 'early' };
  if (state.statusPending) return { kind: 'updating' };
  if (!status) return { kind: 'ask' };
  const age = Math.max(0, now - status.updatedAt);
  return {
    kind: 'level',
    level: status.level,
    confidence: status.confidence,
    reason: status.reason,
    stale: age >= STATUS_STALE_MS,
    minutes: Math.floor(age / 60_000),
  };
}

/** The words of each judged level. */
const LEVEL_WORDS: Readonly<Record<Exclude<CompassStatusLevel, 'early'>, string>> = {
  'on-track': 'On track',
  attention: 'Needs attention',
  'off-track': 'Off track',
};

/** The words of the other views. */
const OTHER_WORDS: Readonly<Record<'ask' | 'early' | 'practice' | 'updating', string>> = {
  ask: 'Ask Compass',
  early: 'Too early',
  practice: 'Practice',
  updating: 'Updating…',
};

/** How a view is drawn: ui-* tokens only, and words that carry the meaning without the colour. */
export interface CallStatusLook {
  /** The visible word(s). */
  word: string;
  /** The dot's colour class. */
  dot: string;
  /** The text's colour class. */
  text: string;
  /** The visible age ("Updated 7 min ago") when stale, or ''. */
  age: string;
  /** The full label for screen readers: level, reason and age. */
  label: string;
}

/**
 * "N min ago" in words.
 *
 * @param minutes Whole minutes.
 * @returns The words.
 */
function ago(minutes: number): string {
  if (minutes < 1) return 'just now';
  return `${minutes} min ago`;
}

/**
 * ADR-0187: the words, colours and labels of a view.
 *
 * @param view The view (not 'hidden').
 * @returns How to draw it.
 * Called from: CompassStatusPill.tsx, CompassChatPanel.tsx; tests
 */
export function callStatusLook(view: Exclude<CallStatusView, { kind: 'hidden' }>): CallStatusLook {
  if (view.kind !== 'level') {
    const word = OTHER_WORDS[view.kind];
    const why =
      view.kind === 'ask'
        ? 'No status yet. Ask Compass how the call is going.'
        : view.kind === 'early'
          ? 'Too early to judge the call.'
          : view.kind === 'practice'
            ? 'Practice call, not judged.'
            : 'Asking Compass for a new status.';
    return {
      word,
      dot: 'bg-ui-muted',
      text: 'text-ui-muted',
      age: '',
      label: `Call status: ${why}`,
    };
  }
  const base = LEVEL_WORDS[view.level];
  const word = view.confidence === 'low' ? `Likely ${base.toLowerCase()}` : base;
  const dot = view.stale
    ? 'bg-ui-muted'
    : view.level === 'on-track'
      ? 'bg-ui-dot-success'
      : view.level === 'attention'
        ? 'bg-ui-dot-warning'
        : 'bg-ui-danger';
  const age = view.stale ? `Updated ${ago(view.minutes)}` : '';
  const reason = view.reason.replace(/[.\s]+$/, '');
  return {
    word,
    dot,
    text: view.stale ? 'text-ui-muted' : 'text-ui-text',
    age,
    label: `Call status: ${word}. ${reason}. Updated ${ago(view.minutes)}.${view.stale ? ' Select to refresh.' : ''}`,
  };
}

/**
 * ADR-0187: what the polite live region says: the level's word only, from the state alone, so it changes (and is
 * read out) only when the level changes; never for a refresh, an age, a confidence or a reason change.
 *
 * @param state The manual Compass state.
 * @returns The words, or '' before any level.
 * Called from: CompassStatusPill.tsx; tests
 */
export function announcedLevel(state: CompassChatState): string {
  if (!state.enabled) return '';
  if (state.practice) return OTHER_WORDS.practice;
  const level = state.callStatus?.level;
  if (state.early || level === 'early') return OTHER_WORDS.early;
  return level ? LEVEL_WORDS[level] : '';
}
