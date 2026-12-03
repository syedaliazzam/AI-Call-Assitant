/**
 * File: apps/web/src/features/compass/CompassCard.tsx
 * Purpose: The Compass card (ADR-0166, ADR-0171), one glanceable card since ADR-0177, top to bottom: "Ask next" (one
 *          question in large text, a tiny why under it); the moment pop-up (a "Ready if it comes up" point that what
 *          they just said called for, with a ⚡ line naming it; it hides after 30 s or on a click); the progress strip
 *          (dots, "5/8", the top two open must-haves, minutes left; amber when time is short; "✓ goal" for 2 s when a
 *          goal completes); and "What they told us (n)", folded. The full checklist (goals, people, heads-up, Edit plan)
 *          is one click away behind "See plan". With nothing to show, only the strip is there. The same card in the
 *          overlay's left side and, larger, in the call window. Also the thin "Ask next" strip over the answers.
 * Used by: src/features/live/overlay/CompassSide.tsx, src/features/live/LiveAnswers.tsx
 * Depends on: src/core/compass/panel.ts (types), src/features/live/overlay/parts.tsx (button classes), React
 * Architecture: docs/decisions/ADR-0171-compass-v2-live-automation.md, ADR-0176, ADR-0177
 *
 * Presentational. No native tooltips, no boxes to type in, and nothing takes the focus. Text is never logged.
 */
'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  CompassCommand,
  CompassPanel,
  CompassPanelGoal,
  CompassPanelPerson,
  CompassPanelSay,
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

/** ADR-0177: how long "✓ goal" shows before the strip updates, ms. */
export const DONE_FLASH_MS = 2_000;

/** ADR-0177: how long a moment pop-up stays unless clicked away, ms. */
export const MOMENT_MS = 30_000;

/** ADR-0177: the most words of the why line under the question. */
export const WHY_WORDS = 5;

/** ADR-0177: how many open must-haves the strip names. */
export const MISSING_NAMED = 2;

/** The most dots in the strip (a plan has at most 10 must-haves). */
const MAX_DOTS = 10;

/**
 * Cuts a line to its first words, with "…" when something was cut.
 *
 * @param text The line.
 * @param most The most words kept.
 * @returns The line, at most `most` words.
 * Called from: AskNext; tests
 */
export function clipWords(text: string, most: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= most ? words.join(' ') : `${words.slice(0, most).join(' ')}…`;
}

/** What the progress strip says. */
export interface ProgressStripText {
  /** For example "5/8" ('' when the plan has no must-haves). */
  count: string;
  /** For example "Missing: Budget, Start date", "All must-haves covered", or ''. */
  missing: string;
  /** For example "18 min left", or "12 min" without a planned length. */
  time: string;
  /** Time is short for what is still open (ADR-0176's rule): the strip turns amber. */
  tight: boolean;
}

/**
 * ADR-0177: the words of the progress strip.
 *
 * @param panel The panel.
 * @returns The strip's parts.
 * Called from: ProgressStrip; tests
 */
export function progressStrip(
  panel: Pick<
    CompassPanel,
    'done' | 'total' | 'missing' | 'stillMissing' | 'tight' | 'minutesUsed' | 'plannedMinutes'
  >,
): ProgressStripText {
  // ADR-0176's order (closing goals first when time is short) when the panel has it; else the plan's order.
  const open = panel.stillMissing ? panel.stillMissing.map((one) => one.title) : panel.missing;
  const missing =
    panel.total === 0
      ? ''
      : open.length === 0
        ? 'All must-haves covered'
        : `Missing: ${open.slice(0, MISSING_NAMED).join(', ')}`;
  const time =
    panel.plannedMinutes === undefined
      ? `${panel.minutesUsed} min`
      : `${Math.max(0, panel.plannedMinutes - panel.minutesUsed)} min left`;
  return {
    count: panel.total === 0 ? '' : `${panel.done}/${panel.total}`,
    missing,
    time,
    tight: panel.tight === true,
  };
}

/** One line of "What they told us". */
export interface ToldLine {
  /** The goal's id. */
  id: string;
  /** The goal's title. */
  title: string;
  /** The captured answer, else the quote in quotation marks, else ''. */
  text: string;
}

/**
 * ADR-0177: what they told us: the completed Learn goals (must-haves, then nice to have), each with its answer.
 *
 * @param panel The panel.
 * @returns The lines, in the plan's order.
 * Called from: CompassCard; tests
 */
export function toldUs(panel: Pick<CompassPanel, 'goals' | 'nice'>): ToldLine[] {
  return [...panel.goals, ...panel.nice]
    .filter((goal) => goal.kind === 'learn' && goal.status === 'achieved')
    .map((goal) => ({
      id: goal.id,
      title: goal.title,
      text: goal.answer || (goal.quote ? `“${goal.quote}”` : ''),
    }));
}

/**
 * ADR-0177: the ⚡ line of a moment: what they said that called for the point, from the plan.
 *
 * @param say The talking point on screen.
 * @returns For example "They ask about price" ("It came up" from a window of an older version).
 * Called from: Moment; tests
 */
export function momentLabel(say: Pick<CompassPanelSay, 'when'>): string {
  const when = say.when?.trim() ?? '';
  return when ? when[0]!.toUpperCase() + when.slice(1) : 'It came up';
}

/**
 * The line shown while Compass gives nothing.
 *
 * @param panel The panel.
 * @returns The words, or null when Compass is working.
 * Called from: CompassCard; tests
 */
export function quietText(panel: CompassPanel): string | null {
  if (panel.status === 'disabled') return 'Compass is off for this call.';
  if (panel.status === 'off') return 'Compass is off.';
  if (panel.status === 'paused') return 'Compass is paused for a moment.';
  return null;
}

/**
 * ADR-0177: "✓ goal" for 2 s when a goal is completed during the call (not for the goals already done when the card
 * first draws, and not when one is unticked).
 *
 * @param panel The panel.
 * @returns The words to flash, or null.
 * Called from: CompassCard
 */
function useDoneFlash(panel: CompassPanel): string | null {
  // The goals done at the last update (null before the first one, so nothing flashes on opening).
  const seen = useRef<ReadonlySet<string> | null>(null);
  // `at` makes the same words twice in a row a new flash.
  const [flash, setFlash] = useState<{ text: string; at: number } | null>(null);
  useEffect(() => {
    const done = [...panel.goals, ...panel.nice].filter((goal) => goal.status === 'achieved');
    const before = seen.current;
    seen.current = new Set(done.map((goal) => goal.id));
    if (!before) return;
    const fresh = done.filter((goal) => !before.has(goal.id));
    if (fresh.length === 0) return;
    const more = fresh.length > 1 ? ` +${fresh.length - 1}` : '';
    setFlash({ text: `${fresh[0]!.title}${more}`, at: Date.now() });
  }, [panel]);
  // Its own effect: panel updates arrive every 200 ms and must not restart the 2 s.
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), DONE_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);
  return flash?.text ?? null;
}

/**
 * ADR-0177: whether the moment pop-up is up: from when the point appears until 30 s later or a click.
 *
 * @param say The talking point on screen, or null.
 * @returns Whether it shows, and what hides it.
 * Called from: CompassCard
 */
function useMoment(say: CompassPanelSay | null): { shown: boolean; hide: () => void } {
  // The same point shown again later (a new shownAt) is a new moment.
  const key = say ? `${say.id ?? ''}:${say.shownAt ?? ''}:${say.text}` : '';
  const [hidden, setHidden] = useState('');
  useEffect(() => {
    if (!key) return;
    const timer = setTimeout(() => setHidden(key), MOMENT_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return { shown: key !== '' && hidden !== key, hide: () => setHidden(key) };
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
 * The full checklist behind "See plan": the goals (tick or untick by hand), "Nice to have" (collapsed), what else was
 * learned, and Edit plan.
 *
 * @param props See CompassCardProps.
 * @returns The lists.
 * Rendered by: FullPlan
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
 * Rendered by: FullPlan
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
 * Everything "See plan" opens: the heads-up line, the people (tracker mode) and the goals.
 *
 * @param props See CompassCardProps.
 * @returns The block.
 * Rendered by: CompassCard
 */
function FullPlan(props: CompassCardProps) {
  const { panel } = props;
  return (
    <section
      aria-label="Plan"
      className="flex flex-col gap-2.5 rounded-control border border-ui-border px-2 py-2"
    >
      {panel.warning && (
        <p
          key={panel.warning.kind}
          role="status"
          aria-label="Heads up"
          className="px-1 text-[14px] leading-snug text-ui-warning"
        >
          {panel.warning.text}
        </p>
      )}
      {panel.mode === 'tracker' && <People people={panel.people} />}
      <Goals {...props} />
    </section>
  );
}

/**
 * ADR-0177: one thing to ask next, in large text, with a why of at most five words. In calm mode (the user is
 * answering) the first point not made yet takes its place. Nothing when there is neither.
 *
 * @param props See CompassCardProps.
 * @returns The block, or nothing.
 * Rendered by: CompassCard
 */
function AskNext({ panel, onCommand, size }: CompassCardProps) {
  const ask = panel.askNext;
  const big = size === 'window' ? 'text-[22px]' : 'text-[19px]';
  const box =
    size === 'window'
      ? 'rounded-card border border-ui-border bg-ui-surface px-4 py-3'
      : 'rounded-control bg-ui-overlay-button px-3 py-2';
  if (panel.calm || (panel.mode === 'calm' && !ask)) {
    const point = panel.points[0];
    if (!point) return null;
    return (
      <section aria-label="Point to make" className={`${box} ${NEW}`} key={point}>
        <h3 className={HEADING}>Make this point</h3>
        <p className={`mt-0.5 font-semibold leading-snug text-ui-text ${big}`}>{point}</p>
        <p className="mt-0.5 text-[12px] text-ui-muted">Not mentioned yet</p>
      </section>
    );
  }
  if (!ask) return null;
  const why = clipWords(ask.why || panel.askGoal, WHY_WORDS);
  return (
    <section aria-label="Ask next" key={ask.text} className={`${box} ${NEW}`}>
      <div className="flex items-center gap-1.5">
        <h3 className={`${HEADING} min-w-0 flex-1`}>Ask next</h3>
        <button
          type="button"
          className={`${SMALL} h-6`}
          onClick={() => onCommand({ type: 'compass', action: 'skip' })}
        >
          Skip
        </button>
      </div>
      <p className={`mt-0.5 font-semibold leading-snug text-ui-text ${big}`}>{ask.text}</p>
      {why && <p className="mt-0.5 text-[12px] leading-snug text-ui-muted">{why}</p>}
    </section>
  );
}

/**
 * ADR-0177: the moment pop-up: ⚡ what they said, and the short point to make. A click hides it.
 *
 * @param props.say    The talking point.
 * @param props.onHide Hides it.
 * @returns The pop-up.
 * Rendered by: CompassCard
 */
function Moment({
  say,
  onHide,
}: {
  /** The talking point. */
  say: CompassPanelSay;
  /** Hides it. */
  onHide: () => void;
}) {
  const label = momentLabel(say);
  return (
    <button
      type="button"
      data-compass-moment=""
      aria-label={`${label}: ${say.text}. Hide`}
      className={`w-full rounded-control border border-ui-warning px-3 py-2 text-left hover:bg-ui-overlay-button focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] ${NEW}`}
      onClick={onHide}
    >
      <span className="block truncate text-[12px] font-semibold text-ui-warning">
        <span aria-hidden="true">⚡ </span>
        {label}
      </span>
      <span className="mt-0.5 line-clamp-3 block text-[15px] leading-snug text-ui-text">
        {say.text}
      </span>
    </button>
  );
}

/** Props for ProgressStrip. */
interface ProgressStripProps extends CompassCardProps {
  /** "✓ goal" to show instead of the counts, or null. */
  flash: string | null;
  /** The full checklist is open. */
  planOpen: boolean;
  /** Opens or closes it. */
  onPlan: () => void;
}

/**
 * ADR-0177: the progress strip: dots, "5/8", minutes left and "See plan" on the first line, the top two open
 * must-haves on the second; amber when time is short; "✓ goal" for 2 s when one completes.
 *
 * @param props See ProgressStripProps.
 * @returns The strip.
 * Rendered by: CompassCard
 */
function ProgressStrip({ panel, onCommand, flash, planOpen, onPlan }: ProgressStripProps) {
  const closed = panel.status === 'off' || panel.status === 'disabled';
  const strip = progressStrip(panel);
  const tight = strip.tight && !closed;
  const dots = Math.min(panel.total, MAX_DOTS);
  return (
    <div
      data-compass-progress={tight ? 'tight' : ''}
      className={`flex flex-col gap-0.5 px-1 text-[13px] leading-snug ${tight ? 'text-ui-warning' : 'text-ui-text'}`}
    >
      <div className="flex min-h-7 items-center gap-2">
        {flash ? (
          <p
            role="status"
            key={flash}
            className={`min-w-0 flex-1 truncate font-semibold text-ui-success ${NEW}`}
          >
            ✓ {flash}
          </p>
        ) : (
          <>
            {dots > 0 && (
              <span aria-hidden="true" className="flex shrink-0 gap-1">
                {Array.from({ length: dots }, (_, index) => (
                  <span
                    key={index}
                    className={`h-1.5 w-1.5 rounded-full ${index < panel.done ? (tight ? 'bg-ui-warning' : 'bg-ui-success') : 'bg-ui-border'}`}
                  />
                ))}
              </span>
            )}
            {strip.count && (
              <span
                className="shrink-0 font-semibold"
                aria-label={`${panel.done} of ${panel.total} done`}
              >
                {strip.count}
              </span>
            )}
            <span
              className={`min-w-0 flex-1 truncate ${tight ? 'font-semibold' : 'text-ui-muted'}`}
            >
              {strip.time}
              {panel.practice && panel.done + panel.facts.length > 0 ? ' · practice' : ''}
            </span>
          </>
        )}
        {closed ? (
          <button
            type="button"
            className={`${SMALL} h-6 px-1.5`}
            aria-label="Turn Compass on"
            disabled={panel.status === 'disabled'}
            onClick={() => onCommand({ type: 'compass', action: 'on' })}
          >
            On
          </button>
        ) : (
          <button
            type="button"
            className={`${SMALL} h-6 px-1.5`}
            aria-expanded={planOpen}
            onClick={onPlan}
          >
            {planOpen ? 'Hide plan' : 'See plan'}
          </button>
        )}
      </div>
      {!closed && !flash && strip.missing && (
        <p className={`truncate ${tight ? 'font-semibold' : ''}`}>{strip.missing}</p>
      )}
    </div>
  );
}

/**
 * ADR-0177: "What they told us (n)", folded: one short line per completed Learn goal.
 *
 * @param props.lines The lines.
 * @returns The block.
 * Rendered by: CompassCard
 */
function ToldUs({
  lines,
}: {
  /** The lines. */
  lines: readonly ToldLine[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="What they told us" className="px-1">
      <button
        type="button"
        className="rounded-control px-0.5 py-0.5 text-left text-[13px] text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <span aria-hidden="true" className="mr-1">
          {open ? '▾' : '▸'}
        </span>
        What they told us ({lines.length})
      </button>
      {open && (
        <ul className="mt-0.5 flex flex-col gap-0.5">
          {lines.map((line) => (
            <li key={line.id} className={`truncate text-[13px] leading-snug text-ui-text ${NEW}`}>
              <span className="text-ui-muted">{line.title}</span>
              {line.text && `: ${line.text}`}
            </li>
          ))}
        </ul>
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
  // ADR-0177: the full checklist is one click away, closed by default.
  const [planOpen, setPlanOpen] = useState(false);
  const flash = useDoneFlash(panel);
  const moment = useMoment(panel.say);
  const quiet = quietText(panel);
  const closed = panel.status === 'off' || panel.status === 'disabled';
  const told = toldUs(panel);
  return (
    <div
      className={`flex min-h-0 flex-1 flex-col ${size === 'window' ? 'gap-4 p-4' : 'gap-2 p-2.5'}`}
    >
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
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto [scrollbar-gutter:stable] [&>*]:shrink-0"
      >
        {!closed && <AskNext {...props} />}
        {!closed && panel.say && moment.shown && <Moment say={panel.say} onHide={moment.hide} />}
        <ProgressStrip
          {...props}
          flash={closed ? null : flash}
          planOpen={planOpen}
          onPlan={() => setPlanOpen((was) => !was)}
        />
        {quiet && (
          <p role="status" className="px-1 text-[13px] leading-snug text-ui-muted">
            {quiet}
          </p>
        )}
        {!closed && told.length > 0 && <ToldUs lines={told} />}
        {!closed && planOpen && <FullPlan {...props} />}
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
        onClick={() => onCommand({ type: 'compass', action: 'skip' })}
      >
        Skip
      </button>
    </div>
  );
}
