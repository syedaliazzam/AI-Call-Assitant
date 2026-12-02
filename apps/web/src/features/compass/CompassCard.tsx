/**
 * File: apps/web/src/features/compass/CompassCard.tsx
 * Purpose: The Compass card (ADR-0166): meeting goal and progress, the "Ask next" question with Used, Skip and More,
 *          the goals checklist (a tap shows the quote; Undo), the facts learned, and one warning line when needed.
 *          The same card in the overlay's left side and, larger, in the call window. Also the thin "Ask next" strip
 *          over the answers.
 * Used by: src/features/live/overlay/CompassSide.tsx, src/features/live/LiveAnswers.tsx
 * Depends on: src/core/compass/panel.ts (types), src/features/live/overlay/parts.tsx (button classes), React
 * Architecture: docs/decisions/ADR-0166-compass-overlay-panel.md
 *
 * Presentational. No native tooltips, no boxes to type in, and nothing takes the focus. Text is never logged.
 */
'use client';

import { useState, type ReactNode } from 'react';
import type { CompassCommand, CompassPanel, CompassPanelGoal } from '@/core/compass/panel';
import { BUTTON } from '@/features/live/overlay/parts';

/** Props for CompassCard. */
export interface CompassCardProps {
  /** What to show. */
  panel: CompassPanel;
  /** Sends what the user pressed. */
  onCommand: (command: CompassCommand) => void;
  /** 'overlay' (the overlay's left side) or 'window' (the call window: larger). */
  size: 'overlay' | 'window';
}

/** The sign of each status, with its words for screen readers. */
const STATUS_SIGN = {
  achieved: { sign: '✓', words: 'achieved', tone: 'text-ui-success' },
  partial: { sign: '◐', words: 'partly', tone: 'text-ui-warning' },
  missing: { sign: '○', words: 'missing', tone: 'text-ui-muted' },
} as const;

/** A short highlight for something new (none with reduced motion). */
const NEW = 'motion-safe:animate-[k-fade-in_700ms_ease-out]';

/** The small buttons of the card. */
const SMALL = `${BUTTON} h-7 shrink-0 text-[13px]`;

/** A section's heading. */
const HEADING = 'text-[12px] font-semibold uppercase tracking-wide text-ui-muted';

/**
 * Time used, in words.
 *
 * @param panel The panel.
 * @returns For example "12 of 30 min" or "12 min".
 * Called from: CompassCard
 */
export function timeText(panel: Pick<CompassPanel, 'minutesUsed' | 'plannedMinutes'>): string {
  return panel.plannedMinutes === undefined
    ? `${panel.minutesUsed} min`
    : `${panel.minutesUsed} of ${panel.plannedMinutes} min`;
}

/**
 * The line shown while Compass gives nothing.
 *
 * @param panel The panel.
 * @returns The words, or null when the card has something to show.
 * Called from: CompassCard; tests
 */
export function quietText(panel: CompassPanel): string | null {
  if (panel.status === 'disabled') return 'Compass is off for this call.';
  if (panel.status === 'off') return 'Compass is off.';
  const empty =
    panel.done === 0 &&
    panel.facts.length === 0 &&
    panel.askNext === null &&
    panel.goals.every((goal) => goal.status === 'missing');
  if (panel.status === 'paused' && empty) return 'Compass is paused for a moment.';
  return empty ? 'Listening… goals will update as you talk' : null;
}

/**
 * The "Ask next" block, or in calm mode the points not made yet. Its height is kept, so nothing jumps.
 *
 * @param props See CompassCardProps.
 * @returns The block.
 * Rendered by: CompassCard
 */
function AskNext({ panel, onCommand, size }: CompassCardProps) {
  // Which question has its other wordings open, and which wording the user picked to ask.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const ask = panel.askNext;
  const box =
    size === 'window'
      ? 'min-h-[9.5rem] rounded-card border border-ui-border bg-ui-surface p-4'
      : 'min-h-[8.5rem] rounded-control bg-ui-overlay-button p-3';
  if (panel.calm) {
    return (
      <section aria-label="Points not mentioned yet" className={box}>
        <h3 className={HEADING}>Points not mentioned yet</h3>
        {panel.points.length === 0 ? (
          <p className="mt-2 text-[14px] text-ui-muted">You have made every point.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-1 text-[15px] leading-snug text-ui-text">
            {panel.points.slice(0, 4).map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        )}
      </section>
    );
  }
  return (
    <section aria-label="Ask next" className={box}>
      <h3 className={HEADING}>Ask next</h3>
      {ask ? (
        <div key={ask.text} className={NEW}>
          <p
            className={`mt-1 font-medium leading-snug text-ui-text ${size === 'window' ? 'text-[20px]' : 'text-[18px]'}`}
          >
            {ask.text}
          </p>
          <p className="mt-1 text-[13px] text-ui-muted">
            {panel.askGoal}
            {ask.why ? ` · ${ask.why}` : ''}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              className={SMALL}
              onClick={() => onCommand({ type: 'compass', action: 'used' })}
            >
              Used
            </button>
            <button
              type="button"
              className={SMALL}
              onClick={() => onCommand({ type: 'compass', action: 'skip' })}
            >
              Skip
            </button>
            {ask.alternatives.length > 0 && (
              <button
                type="button"
                className={SMALL}
                aria-expanded={openFor === ask.text}
                onClick={() => setOpenFor((was) => (was === ask.text ? null : ask.text))}
              >
                More
              </button>
            )}
          </div>
          {openFor === ask.text && (
            <ul className="mt-2 flex flex-col gap-1">
              {ask.alternatives.map((text) => (
                <li key={text} className="flex items-start gap-2">
                  <span className="min-w-0 flex-1 text-[15px] leading-snug text-ui-text">
                    {text}
                  </span>
                  <button
                    type="button"
                    className={SMALL}
                    aria-label={`Used: ${text}`}
                    onClick={() => onCommand({ type: 'compass', action: 'used', text })}
                  >
                    Used
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="mt-2 text-[14px] leading-snug text-ui-muted">
          {panel.status === 'off' || panel.status === 'disabled'
            ? 'No suggestions.'
            : 'No question needed right now.'}
        </p>
      )}
    </section>
  );
}

/**
 * One goal of the checklist: a tap shows the words that moved it, and Undo.
 *
 * @param props.goal      The goal.
 * @param props.onCommand Sends what the user pressed.
 * @returns The row.
 * Rendered by: CompassCard
 */
function GoalRow({
  goal,
  onCommand,
}: {
  /** The goal. */
  goal: CompassPanelGoal;
  /** Sends what the user pressed. */
  onCommand: (command: CompassCommand) => void;
}) {
  const [open, setOpen] = useState(false);
  const { sign, words, tone } = STATUS_SIGN[goal.status];
  const moved = goal.status !== 'missing';
  return (
    <li className="flex flex-col">
      <button
        type="button"
        className="flex min-h-7 items-start gap-2 rounded-control px-1 py-0.5 text-left hover:bg-ui-overlay-button focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
        aria-expanded={open}
        aria-label={`${goal.label}: ${words}`}
        onClick={() => setOpen((was) => !was)}
      >
        <span aria-hidden="true" className={`w-4 shrink-0 text-center ${tone}`}>
          {sign}
        </span>
        <span
          key={goal.status}
          className={`min-w-0 flex-1 text-[14px] leading-snug ${moved ? `text-ui-text ${NEW}` : 'text-ui-text'}`}
        >
          {goal.label}
        </span>
      </button>
      {open && (
        <div className="ml-7 flex flex-col gap-1 pb-1 text-[13px] leading-snug text-ui-muted">
          {goal.note && <p>{goal.note}</p>}
          {goal.quote ? (
            <p>“{goal.quote}”</p>
          ) : (
            <p>{moved ? 'The words are not kept.' : 'Not heard yet.'}</p>
          )}
          {moved && (
            <div>
              <button
                type="button"
                className={SMALL}
                onClick={() => {
                  setOpen(false);
                  onCommand({ type: 'compass', action: 'undo', id: goal.id });
                }}
              >
                Undo
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The facts learned, one line each; a tap shows the quote.
 *
 * @param props.panel The panel.
 * @returns The list.
 * Rendered by: CompassCard
 */
function Facts({
  panel,
}: {
  /** The panel. */
  panel: CompassPanel;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="flex flex-col">
      {panel.facts.map((fact) => (
        <li key={`${fact.key}:${fact.value}`} className={NEW}>
          <button
            type="button"
            className="w-full rounded-control px-1 py-0.5 text-left text-[14px] leading-snug text-ui-text hover:bg-ui-overlay-button focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
            aria-expanded={open === fact.key}
            onClick={() => setOpen((was) => (was === fact.key ? null : fact.key))}
          >
            <span className={open === fact.key ? '' : 'line-clamp-1'}>
              <span className="text-ui-muted">{fact.key}: </span>
              {fact.value}
            </span>
          </button>
          {open === fact.key && (
            <p className="px-1 pb-1 text-[13px] leading-snug text-ui-muted">
              {fact.quote ? `“${fact.quote}”` : 'The words are not kept.'}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The goals of one kind.
 *
 * @param props.title     The heading.
 * @param props.goals     The goals.
 * @param props.onCommand Sends what the user pressed.
 * @returns The list, or nothing when there are none.
 * Rendered by: CompassCard
 */
function GoalList({
  title,
  goals,
  onCommand,
}: {
  /** The heading. */
  title: string;
  /** The goals. */
  goals: readonly CompassPanelGoal[];
  /** Sends what the user pressed. */
  onCommand: (command: CompassCommand) => void;
}) {
  if (goals.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className={HEADING}>{title}</h3>
      <ul className="mt-1 flex flex-col">
        {goals.map((goal) => (
          <GoalRow key={goal.id} goal={goal} onCommand={onCommand} />
        ))}
      </ul>
    </section>
  );
}

/**
 * The card: the question stays at the top, the rest scrolls under it.
 *
 * @param props See CompassCardProps.
 * @returns The card's contents.
 * Rendered by: CompassSide.tsx, LiveAnswers.tsx
 */
export function CompassCard(props: CompassCardProps) {
  const { panel, onCommand, size } = props;
  const quiet = quietText(panel);
  const closed = panel.status === 'off' || panel.status === 'disabled';
  const percent = panel.total === 0 ? 0 : Math.round((panel.done / panel.total) * 100);
  const head: ReactNode = (
    <header className="flex flex-col gap-1">
      <p
        className={`line-clamp-2 leading-snug text-ui-text ${size === 'window' ? 'text-[15px]' : 'text-[13px]'}`}
      >
        {panel.goal || 'Meeting goals'}
        {panel.practice && panel.done + panel.facts.length > 0 ? ' · Practice' : ''}
      </p>
      <div className="flex items-center gap-2 text-[13px] text-ui-muted">
        <span>
          {panel.done} of {panel.total}
        </span>
        <span
          aria-hidden="true"
          className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-ui-border"
        >
          <span
            className="block h-full bg-ui-success transition-[width] duration-(--k-dur)"
            style={{ width: `${percent}%` }}
          />
        </span>
        <span>{timeText(panel)}</span>
        <button
          type="button"
          className={`${SMALL} px-1.5`}
          aria-label={closed ? 'Turn Compass on' : 'Look again'}
          disabled={panel.status === 'disabled'}
          onClick={() => onCommand({ type: 'compass', action: closed ? 'on' : 'refresh' })}
        >
          {closed ? 'On' : '↻'}
        </button>
      </div>
    </header>
  );
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col ${size === 'window' ? 'gap-4 p-4' : 'gap-2.5 p-2.5'}`}
    >
      {head}
      {panel.canContinue && !closed && (
        <div
          role="group"
          aria-label="Carry on from the last call"
          className="flex flex-wrap items-center gap-2 text-[13px] text-ui-text"
        >
          <span className="min-w-0 flex-1">Carry on from your last call?</span>
          <button
            type="button"
            className={SMALL}
            onClick={() => onCommand({ type: 'compass', action: 'continue' })}
          >
            Continue
          </button>
          <button
            type="button"
            className={SMALL}
            onClick={() => onCommand({ type: 'compass', action: 'continue-dismiss' })}
          >
            Start new
          </button>
        </div>
      )}
      {!closed && <AskNext {...props} />}
      {quiet && (
        <p role="status" className="text-[13px] leading-snug text-ui-muted">
          {quiet}
        </p>
      )}
      {panel.warning && !closed && (
        <p role="status" className="text-[13px] leading-snug text-ui-warning">
          {panel.warning.text}
        </p>
      )}
      <div
        // The overlay measures how tall it would be when the card is open alone (data-scroll, CompactView).
        data-compass-scroll=""
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto [scrollbar-gutter:stable]"
      >
        <GoalList
          title="Info we need from them"
          goals={panel.goals.filter((goal) => goal.kind === 'learn')}
          onCommand={onCommand}
        />
        <GoalList
          title="Points we must make"
          goals={panel.goals.filter((goal) => goal.kind === 'say')}
          onCommand={onCommand}
        />
        {panel.facts.length > 0 && (
          <section aria-label="Info we have">
            <h3 className={`${HEADING} mb-1`}>Info we have</h3>
            <Facts panel={panel} />
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * The thin "Ask next" strip at the top of the answer panel, while the transcript has the left side.
 *
 * @param props.panel     What Compass shows.
 * @param props.onCommand Sends what the user pressed.
 * @returns The strip, or nothing when there is no question (or calm mode holds it).
 * Rendered by: CompassSide.tsx (AnswerStrip)
 */
export function AskNextStrip({
  panel,
  onCommand,
}: {
  /** What Compass shows. */
  panel: CompassPanel;
  /** Sends what the user pressed. */
  onCommand: (command: CompassCommand) => void;
}) {
  if (!panel.askNext || panel.calm || panel.status === 'off' || panel.status === 'disabled') {
    return null;
  }
  return (
    <div
      role="group"
      aria-label="Ask next"
      className="flex min-h-9 shrink-0 items-center gap-2 border-b border-ui-border px-3 py-1 text-[13px]"
    >
      <span className="shrink-0 text-ui-muted">Ask next</span>
      <span key={panel.askNext.text} className={`line-clamp-1 min-w-0 flex-1 text-ui-text ${NEW}`}>
        {panel.askNext.text}
      </span>
      <button
        type="button"
        className={`${BUTTON} h-6 shrink-0 text-[13px]`}
        onClick={() => onCommand({ type: 'compass', action: 'used' })}
      >
        Used
      </button>
      <button
        type="button"
        className={`${BUTTON} h-6 shrink-0 text-[13px]`}
        onClick={() => onCommand({ type: 'compass', action: 'skip' })}
      >
        Skip
      </button>
    </div>
  );
}
