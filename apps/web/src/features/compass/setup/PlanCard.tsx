/**
 * File: apps/web/src/features/compass/setup/PlanCard.tsx
 * Purpose: The plan card (ADR-0170): the whole plan of a call on one screen, every line with a chip that says where it
 *          comes from (Playbook, a document's name, Last call, Suggested, You), with "Edit" and "Looks good".
 * Used by: ./PlanStep.tsx
 * Depends on: ./draft.ts (types), src/ui/Button.tsx, @kite/shared
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md
 *
 * Presentational. Text is never logged.
 */
'use client';

import { useState } from 'react';
import type { CompassGoal, CompassSource } from '@kite/shared';
import { Button } from '@/ui/Button';
import { goalsOverCap, type CompassDraft } from './draft';
import { overCapText } from './GoalsEditor';

/**
 * Where something comes from, in words.
 *
 * @param source The source.
 * @returns For example "Playbook" or "offer.pdf".
 * Called from: SourceChip; tests
 */
export function sourceLabel(source: CompassSource): string {
  if (source.kind === 'document') return source.file || 'Document';
  if (source.kind === 'last-call') return 'Last call';
  if (source.kind === 'suggested') return 'Suggested';
  return source.kind === 'user' ? 'You' : 'Playbook';
}

/**
 * The chip at the end of a line; a document's chip shows its exact words when pressed.
 *
 * @param props.source The source.
 * @returns The chip.
 * Rendered by: PlanCard
 */
function SourceChip({
  source,
}: {
  /** The source. */
  source: CompassSource;
}) {
  const [open, setOpen] = useState(false);
  const chip =
    'inline-block max-w-48 truncate rounded-full border border-ui-border px-2 py-px align-middle text-[12px] text-ui-muted';
  if (!source.quote) {
    return (
      <span className={chip} data-source={source.kind}>
        {sourceLabel(source)}
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        className={`${chip} hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]`}
        data-source={source.kind}
        aria-expanded={open}
        aria-label={`From ${sourceLabel(source)}: show its words`}
        onClick={() => setOpen(!open)}
      >
        {sourceLabel(source)}
      </button>
      {open && <span className="block text-helper text-ui-muted">“{source.quote}”</span>}
    </>
  );
}

/**
 * The goals of one list.
 *
 * @param props.title       The heading.
 * @param props.goals       The goals.
 * @param props.onMoveToNice ADR-0175: when given (more than ten are active), each line has a "Nice to have" button.
 * @returns The list, or nothing when there are none.
 * Rendered by: PlanCard
 */
function Lines({
  title,
  goals,
  onMoveToNice,
}: {
  /** The heading. */
  title: string;
  /** The goals. */
  goals: readonly CompassGoal[];
  /** Moves a goal to "Nice to have" (only while over the cap). */
  onMoveToNice?: ((id: string) => void) | undefined;
}) {
  if (goals.length === 0) return null;
  return (
    <section aria-label={title}>
      <h4 className="text-label text-ui-heading">{title}</h4>
      <ol className="mt-1 flex flex-col gap-1.5">
        {goals.map((goal) => (
          <li key={goal.id} className="text-[14px] leading-snug text-ui-text">
            <span className="font-medium">{goal.title}</span> <SourceChip source={goal.source} />
            {onMoveToNice && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Move ${goal.title || 'this goal'} to Nice to have`}
                onClick={() => onMoveToNice(goal.id)}
              >
                Nice to have
              </Button>
            )}
            <span className="block text-helper text-ui-muted">Done when: {goal.doneWhen}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Props for PlanCard. */
export interface PlanCardProps {
  /** The draft with the plan. */
  draft: CompassDraft;
  /** Opens the editor. */
  onEdit: () => void;
  /** "Looks good". */
  onConfirm: () => void;
  /** ADR-0175: moves a goal to "Nice to have" (the card asks while more than ten are active). */
  onMoveToNice: (id: string) => void;
}

/**
 * The plan card.
 *
 * @param props See PlanCardProps.
 * @returns The card.
 * Rendered by: PlanStep.tsx
 */
export function PlanCard({ draft, onEdit, onConfirm, onMoveToNice }: PlanCardProps) {
  const [niceOpen, setNiceOpen] = useState(false);
  const active = draft.goals.filter((goal) => !goal.nice);
  // ADR-0175: never moved by themselves: past ten, the card asks which to keep, and the plan waits for the answer.
  const over = goalsOverCap(draft.goals);
  const move = over > 0 ? onMoveToNice : undefined;
  const nice = draft.goals.filter((goal) => goal.nice);
  const points = draft.plan?.talkingPoints ?? [];
  const terms = draft.plan?.keyTerms ?? [];
  return (
    <section
      aria-label="Your plan"
      className="flex flex-col gap-4 rounded-card border border-ui-border bg-ui-surface p-4"
    >
      <div>
        <p className="text-[15px] font-semibold text-ui-heading">{draft.goal}</p>
        <p className="text-helper text-ui-muted">
          {draft.plannedMinutes ? `${draft.plannedMinutes} min` : 'No planned length'} ·{' '}
          {draft.playbook.stages.map((stage) => stage.title).join(' → ')}
        </p>
      </div>
      {over > 0 && (
        <p role="alert" className="text-helper text-ui-warning">
          {overCapText(over)}
        </p>
      )}
      <Lines
        title="Find out"
        goals={active.filter((goal) => goal.kind === 'learn')}
        onMoveToNice={move}
      />
      <Lines title="Say" goals={active.filter((goal) => goal.kind === 'say')} onMoveToNice={move} />
      {points.length > 0 && (
        <section aria-label="Talking points">
          <h4 className="text-label text-ui-heading">Ready if it comes up</h4>
          <ul className="mt-1 flex flex-col gap-1.5">
            {points.map((point) => (
              <li key={point.id} className="text-[14px] leading-snug text-ui-text">
                {point.text}{' '}
                <SourceChip source={{ kind: 'document', file: point.file, quote: point.quote }} />
                <span className="block text-helper text-ui-muted">
                  {point.kind === 'objection' ? 'If they object: ' : 'When: '}
                  {point.when}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {nice.length > 0 && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={niceOpen}
            onClick={() => setNiceOpen(!niceOpen)}
          >
            Nice to have ({nice.length})
          </Button>
          {niceOpen && <Lines title="Nice to have" goals={nice} />}
        </div>
      )}
      {terms.length > 0 && (
        <p className="text-helper text-ui-muted">Words to listen for: {terms.join(', ')}</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={onEdit}>
          Edit
        </Button>
        {over > 0 ? null : draft.plan?.confirmed ? (
          <p role="status" className="text-helper text-ui-success">
            ✓ Plan confirmed
          </p>
        ) : (
          <Button onClick={onConfirm}>Looks good</Button>
        )}
      </div>
    </section>
  );
}
