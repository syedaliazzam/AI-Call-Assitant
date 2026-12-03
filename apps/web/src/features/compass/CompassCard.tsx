/**
 * File: apps/web/src/features/compass/CompassCard.tsx
 * Purpose: The Compass card (ADR-0166, ADR-0171), top to bottom: the progress line (done, stage, time), ADR-0176's
 *          "Still missing" line (the open must-haves, most important first; amber with the minutes left when time is short),
 *          the goals with their captured answers (one click opens them; tick or untick by hand), the people (tracker
 *          mode), the suggested next question with its why line, "Say this", and one heads-up line. Everything updates
 *          by itself; Skip and Other are the only buttons of the question. The same card in the overlay's left side
 *          and, larger, in the call window. Also the thin "Ask next" strip over the answers.
 * Used by: src/features/live/overlay/CompassSide.tsx, src/features/live/LiveAnswers.tsx
 * Depends on: src/core/compass/panel.ts (types), src/features/live/overlay/parts.tsx (button classes), React
 * Architecture: docs/decisions/ADR-0171-compass-v2-live-automation.md, ADR-0176
 *
 * Presentational. No native tooltips, no boxes to type in, and nothing takes the focus. Text is never logged.
 */
'use client';

import { useState } from 'react';
import type {
  CompassCommand,
  CompassPanel,
  CompassPanelGoal,
  CompassPanelPerson,
} from '@/core/compass/panel';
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
  achieved: { sign: '✓', words: 'done', tone: 'text-ui-success' },
  partial: { sign: '◐', words: 'partly', tone: 'text-ui-warning' },
  missing: { sign: '○', words: 'open', tone: 'text-ui-muted' },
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
 * The progress line.
 *
 * @param panel The panel.
 * @returns For example "4 of 6 done · still missing: start date · stage: pitch".
 * Called from: CompassCard; tests
 */
export function progressText(
  panel: Pick<CompassPanel, 'done' | 'total' | 'missing' | 'stage' | 'stillMissing'>,
): string {
  // ADR-0176: with the "Still missing" line, the progress line only counts.
  if (panel.stillMissing) {
    return `${panel.done} of ${panel.total} must-haves${panel.stage ? ` · stage: ${panel.stage.toLowerCase()}` : ''}`;
  }
  const [first, ...more] = panel.missing;
  // "Start date" reads as "start date" inside the line; "API limits" stays as it is.
  const words =
    first && /^\p{Lu}\p{Ll}/u.test(first) ? first[0]!.toLowerCase() + first.slice(1) : first;
  const missing = words
    ? ` · still missing: ${words}${more.length > 0 ? ` +${more.length}` : ''}`
    : '';
  return `${panel.done} of ${panel.total} done${missing}${panel.stage ? ` · stage: ${panel.stage.toLowerCase()}` : ''}`;
}

/** ADR-0176: how many open must-haves the "Still missing" line names. */
export const STILL_MISSING_NAMED = 3;

/**
 * ADR-0176: the "Still missing" line: the open must-haves, most important first, with what is still unclear; when time
 * is short, how many minutes are left and what is open.
 *
 * @param panel The panel.
 * @returns The words and whether time is short, or null when the panel has no such part.
 * Called from: CompassCard; tests
 */
export function stillMissingText(
  panel: Pick<
    CompassPanel,
    'stillMissing' | 'niceOpen' | 'tight' | 'total' | 'minutesUsed' | 'plannedMinutes'
  >,
): { text: string; tight: boolean } | null {
  const list = panel.stillMissing;
  if (!list || panel.total === 0) return null;
  const nice = panel.niceOpen ? ` (+${panel.niceOpen} nice to have)` : '';
  if (list.length === 0) return { text: `Every must-have is covered${nice}`, tight: false };
  const names = list
    .slice(0, STILL_MISSING_NAMED)
    .map((one) => (one.note ? `${one.title} (${one.note})` : one.title));
  const more = list.length > STILL_MISSING_NAMED ? ` +${list.length - STILL_MISSING_NAMED}` : '';
  if (panel.tight && panel.plannedMinutes !== undefined) {
    const left = Math.max(0, panel.plannedMinutes - panel.minutesUsed);
    return {
      text: `${left} min left · ${list.length} must-have${list.length === 1 ? '' : 's'} open: ${names.join(', ')}${more}`,
      tight: true,
    };
  }
  return { text: `Still missing: ${names.join(' · ')}${more}${nice}`, tight: false };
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
  if (panel.status === 'paused') return 'Compass is paused for a moment.';
  return null;
}

/**
 * One goal: the sign ticks or unticks it, the words open its details.
 *
 * @param props.goal      The goal.
 * @param props.onCommand Sends what the user pressed.
 * @returns The row.
 * Rendered by: Goals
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
  const done = goal.status === 'achieved';
  const unclear = goal.status === 'partial' && goal.note !== '';
  return (
    <li className="flex items-start gap-1">
      <button
        type="button"
        className={`h-7 w-7 shrink-0 rounded-control text-center text-[15px] hover:bg-ui-overlay-button focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] ${tone}`}
        aria-label={`${done ? 'Untick' : 'Tick'} ${goal.title}`}
        onClick={() =>
          onCommand({
            type: 'compass',
            action: done ? 'untick' : 'tick',
            id: goal.id,
          })
        }
      >
        {sign}
      </button>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className="w-full rounded-control px-1 py-0.5 text-left text-[14px] leading-snug text-ui-text hover:bg-ui-overlay-button focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
          aria-expanded={open}
          aria-label={`${goal.title}: ${words}${goal.answer ? `, ${goal.answer}` : ''}`}
          onClick={() => setOpen((was) => !was)}
        >
          <span key={`${goal.status}:${goal.answer}`} className={NEW}>
            {goal.kind === 'say' ? 'Say: ' : goal.kind === 'agree' ? 'Agree: ' : ''}
            {goal.title}
            {goal.answer && <span className="font-semibold"> {goal.answer}</span>}
            {goal.isNew && (
              <span className="ml-1 rounded-full bg-ui-overlay-button px-1.5 text-[12px] text-ui-warning">
                New
              </span>
            )}
          </span>
          {unclear && <span className="block text-[13px] text-ui-muted">Still: {goal.note}</span>}
        </button>
        {open && (
          <div className="flex flex-col gap-1 px-1 pb-1 text-[13px] leading-snug text-ui-muted">
            {goal.note && !unclear && <p>{goal.note}</p>}
            {goal.quote ? (
              <p>“{goal.quote}”</p>
            ) : (
              <p>{goal.status === 'missing' ? 'Not heard yet.' : 'No words kept.'}</p>
            )}
            {goal.status === 'partial' && (
              <div>
                <button
                  type="button"
                  className={SMALL}
                  onClick={() => onCommand({ type: 'compass', action: 'untick', id: goal.id })}
                >
                  Untick
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * The goals, opened with one click on the progress line: active ones, "Nice to have" (collapsed), what else was
 * learned, and Edit plan.
 *
 * @param props See CompassCardProps.
 * @returns The lists.
 * Rendered by: CompassCard
 */
function Goals({ panel, onCommand }: CompassCardProps) {
  const [niceOpen, setNiceOpen] = useState(false);
  const row = (goal: CompassPanelGoal) => (
    <GoalRow key={goal.id} goal={goal} onCommand={onCommand} />
  );
  return (
    <div className="flex flex-col gap-2">
      <section aria-label="Goals">
        <ul className="flex flex-col">{panel.goals.map(row)}</ul>
      </section>
      {panel.nice.length > 0 && (
        <section aria-label="Nice to have">
          <button
            type="button"
            className={SMALL}
            aria-expanded={niceOpen}
            onClick={() => setNiceOpen((was) => !was)}
          >
            Nice to have ({panel.nice.length})
          </button>
          {niceOpen && <ul className="flex flex-col">{panel.nice.map(row)}</ul>}
        </section>
      )}
      {panel.facts.length > 0 && (
        <section aria-label="Also learned">
          <h3 className={`${HEADING} mb-1`}>Also learned</h3>
          <ul className="flex flex-col gap-0.5">
            {panel.facts.map((fact) => (
              <li
                key={`${fact.key}:${fact.value}`}
                className={`px-1 text-[14px] leading-snug text-ui-text ${NEW}`}
              >
                <span className="text-ui-muted">{fact.key}: </span>
                {fact.value}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div>
        <button
          type="button"
          className={SMALL}
          onClick={() => onCommand({ type: 'compass', action: 'edit-plan' })}
        >
          Edit plan
        </button>
      </div>
    </div>
  );
}

/**
 * The people of a tracked meeting: update given, what blocks them, their actions and what those lack.
 *
 * @param props.people The people.
 * @returns The list.
 * Rendered by: CompassCard
 */
function People({
  people,
}: {
  /** The people. */
  people: readonly CompassPanelPerson[];
}) {
  return (
    <section aria-label="People">
      <h3 className={HEADING}>People</h3>
      {people.length === 0 ? (
        <p className="mt-1 text-[14px] text-ui-muted">Nobody has given an update yet.</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1.5">
          {people.map((person) => (
            <li key={person.name} className="text-[14px] leading-snug text-ui-text">
              <span className={person.update ? 'text-ui-success' : 'text-ui-muted'}>
                {person.update ? '✓' : '○'}
              </span>{' '}
              <span className="font-semibold">{person.name}</span>
              <span className="sr-only">
                {person.update ? ' gave an update' : ' gave no update yet'}
              </span>
              {person.blocker && (
                <span className="block pl-5 text-ui-warning">Blocked: {person.blocker}</span>
              )}
              {person.actions.map((action) => (
                <span key={action.text} className="block pl-5">
                  {action.text}
                  <span className={action.owner ? 'text-ui-muted' : 'text-ui-warning'}>
                    {' '}
                    · {action.owner || 'no owner'}
                  </span>
                  <span className={action.due ? 'text-ui-muted' : 'text-ui-warning'}>
                    {' '}
                    · {action.due || 'no date'}
                  </span>
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The suggested next question, or in calm mode the points not made yet. Its height is kept, so nothing jumps.
 *
 * @param props See CompassCardProps.
 * @returns The block.
 * Rendered by: CompassCard
 */
function AskNext({ panel, onCommand, size }: CompassCardProps) {
  // Which question has its alternatives open.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const ask = panel.askNext;
  const box =
    size === 'window'
      ? 'min-h-[8rem] rounded-card border border-ui-border bg-ui-surface p-4'
      : 'min-h-[7rem] rounded-control bg-ui-overlay-button px-3 py-2';
  // In calm mode the points are what helps, until it is time for the user's own questions.
  if (panel.calm || (panel.mode === 'calm' && !ask)) {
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
      <div className="flex items-center gap-1.5">
        <h3 className={`${HEADING} min-w-0 flex-1`}>Ask next</h3>
        {ask && (
          <>
            <button
              type="button"
              className={`${SMALL} h-6`}
              onClick={() => onCommand({ type: 'compass', action: 'skip' })}
            >
              Skip
            </button>
            {ask.alternatives.length > 0 && (
              <button
                type="button"
                className={`${SMALL} h-6`}
                aria-expanded={openFor === ask.text}
                onClick={() => setOpenFor((was) => (was === ask.text ? null : ask.text))}
              >
                Other
              </button>
            )}
          </>
        )}
      </div>
      {ask ? (
        <div key={ask.text} className={NEW}>
          <p className="mt-1 text-[13px] leading-snug text-ui-muted">{ask.why || panel.askGoal}</p>
          <p
            className={`mt-1 font-medium leading-snug text-ui-text ${size === 'window' ? 'text-[18px]' : 'text-[17px]'}`}
          >
            {ask.text}
          </p>
          {openFor === ask.text && (
            <ul className="mt-2 flex flex-col gap-1">
              {ask.alternatives.map((other) => (
                <li key={other.text}>
                  <button
                    type="button"
                    className="w-full rounded-control px-1 py-1 text-left text-[15px] leading-snug text-ui-text hover:bg-ui-overlay-button focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
                    onClick={() => {
                      setOpenFor(null);
                      onCommand({ type: 'compass', action: 'choose', text: other.text });
                    }}
                  >
                    {other.text}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="mt-2 text-[14px] leading-snug text-ui-muted">
          {panel.total > 0 && panel.done === panel.total
            ? 'Every goal is covered.'
            : 'No question left for the open goals.'}
        </p>
      )}
    </section>
  );
}

/**
 * The card.
 *
 * @param props See CompassCardProps.
 * @returns The card's contents.
 * Rendered by: CompassSide.tsx, LiveAnswers.tsx
 */
export function CompassCard(props: CompassCardProps) {
  const { panel, onCommand, size } = props;
  // Compact by default: the progress and the next question.
  const [goalsOpen, setGoalsOpen] = useState(false);
  const quiet = quietText(panel);
  const closed = panel.status === 'off' || panel.status === 'disabled';
  const percent = panel.total === 0 ? 0 : Math.round((panel.done / panel.total) * 100);
  // ADR-0176: what is still missing, most important first (amber when time is short).
  const missingLine = stillMissingText(panel);
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col ${size === 'window' ? 'gap-4 p-4' : 'gap-2 p-2.5'}`}
    >
      <header className="flex flex-col gap-1">
        <button
          type="button"
          className="rounded-control px-1 py-0.5 text-left text-[14px] leading-snug text-ui-text hover:bg-ui-overlay-button focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
          aria-expanded={goalsOpen}
          aria-label={`${progressText(panel)}. ${goalsOpen ? 'Close' : 'Open'} the goals`}
          disabled={closed}
          onClick={() => setGoalsOpen((was) => !was)}
        >
          <span aria-hidden="true" className="mr-1 text-ui-muted">
            {goalsOpen ? '▾' : '▸'}
          </span>
          {progressText(panel)}
          {panel.practice && panel.done + panel.facts.length > 0 ? ' · practice' : ''}
        </button>
        <div className="flex items-center gap-2 px-1 text-[13px] text-ui-muted">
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
          {closed && (
            <button
              type="button"
              className={`${SMALL} px-1.5`}
              aria-label="Turn Compass on"
              disabled={panel.status === 'disabled'}
              onClick={() => onCommand({ type: 'compass', action: 'on' })}
            >
              On
            </button>
          )}
        </div>
        {!closed && missingLine && (
          <p
            data-still-missing={missingLine.tight ? 'tight' : ''}
            className={`px-1 text-[13px] leading-snug ${missingLine.tight ? 'font-semibold text-ui-warning' : 'text-ui-text'}`}
          >
            {missingLine.text}
          </p>
        )}
      </header>
      {panel.plan && !closed && (
        <div
          role="status"
          className="flex items-center gap-2 px-1 text-[13px] text-ui-muted"
          data-plan={panel.plan}
        >
          <span className="min-w-0 flex-1">
            {panel.plan === 'drafting' ? 'Making your plan…' : 'Plan ready, edit any time'}
          </span>
          {panel.plan === 'ready' && (
            <>
              <button
                type="button"
                className={`${SMALL} h-6`}
                onClick={() => onCommand({ type: 'compass', action: 'edit-plan' })}
              >
                Edit
              </button>
              <button
                type="button"
                className={`${SMALL} h-6 px-1.5`}
                aria-label="Close the plan notice"
                onClick={() => onCommand({ type: 'compass', action: 'plan-seen' })}
              >
                ×
              </button>
            </>
          )}
        </div>
      )}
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
      <div
        data-compass-scroll=""
        // Its parts keep their height and scroll (a flex column would squeeze them into each other).
        className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto [scrollbar-gutter:stable] [&>*]:shrink-0"
      >
        {!closed && goalsOpen && <Goals {...props} />}
        {!closed && panel.mode === 'tracker' && <People people={panel.people} />}
        {!closed && <AskNext {...props} />}
        {quiet && (
          <p role="status" className="text-[13px] leading-snug text-ui-muted">
            {quiet}
          </p>
        )}
      </div>
      {!closed && panel.say && (
        <section
          key={panel.say.text}
          aria-label="Say this"
          className={`shrink-0 rounded-control border border-ui-border px-3 py-1.5 ${NEW}`}
        >
          <h3 className={`${HEADING} flex gap-2`}>
            Say this
            <span className="min-w-0 flex-1 truncate text-right font-normal normal-case tracking-normal">
              {panel.say.file}
            </span>
          </h3>
          <p className="mt-0.5 text-[15px] leading-snug text-ui-text">{panel.say.text}</p>
        </section>
      )}
      {!closed && panel.warning && (
        // Like Say this, under the scrolling part: seen however full the card is.
        <p
          key={panel.warning.kind}
          role="status"
          aria-label="Heads up"
          className={`shrink-0 px-1 text-[14px] leading-snug text-ui-warning ${NEW}`}
        >
          {panel.warning.text}
        </p>
      )}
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
        onClick={() => onCommand({ type: 'compass', action: 'skip' })}
      >
        Skip
      </button>
    </div>
  );
}
