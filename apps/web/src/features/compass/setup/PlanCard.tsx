/**
 * File: apps/web/src/features/compass/setup/PlanCard.tsx
 * Purpose: The plan card, which is also its editor (ADR-0176, replacing ADR-0170's card with a separate editor): the
 *          meeting goal and length edited in place, the state (Draft, Edited, Locked), every goal with its kind, title
 *          and "done when" edited in place, one-click Must-have / Nice to have and delete, drag to reorder, the talking
 *          points and words to listen for, a slot for "Fix it for me", and "Looks good" to lock the plan.
 * Used by: ./PlanStep.tsx
 * Depends on: ./draft.ts, ./GoalsEditor.tsx, ./InlineText.tsx, src/ui/Button.tsx, @kite/shared
 * Architecture: docs/decisions/ADR-0176-compass-planner-v2-and-plan-states.md
 *
 * Text is never logged.
 */
'use client';

import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { COMPASS_LIMITS, type CompassPlanState } from '@kite/shared';
import { Button } from '@/ui/Button';
import { draftPlanState, goalsOverCap, plannedMinutesOf, type CompassDraft } from './draft';
import { GoalsEditor, SourceChip } from './GoalsEditor';
import { InlineText } from './InlineText';

/** What each plan state is called on the card. */
export const PLAN_STATE_LABELS: Readonly<Record<CompassPlanState, string>> = {
  draft: 'Draft',
  edited: 'Edited',
  locked: 'Locked',
};

/** Props for PlanCard. */
export interface PlanCardProps {
  /** The draft with the plan. */
  draft: CompassDraft;
  /** Any change of the user's (the plan is "edited" from then on). */
  onEdit: (changes: Partial<CompassDraft>) => void;
  /** "Looks good": locks the plan. */
  onConfirm: () => void;
  /** What goes under the goals ("Fix it for me"). */
  children?: ReactNode;
}

/**
 * The plan card.
 *
 * @param props See PlanCardProps.
 * @returns The card.
 * Rendered by: PlanStep.tsx
 */
export function PlanCard({ draft, onEdit, onConfirm, children }: PlanCardProps) {
  // ADR-0175: never moved by themselves: past ten, the card asks which to keep, and the plan waits for the answer.
  const over = goalsOverCap(draft.goals);
  const points = draft.plan?.talkingPoints ?? [];
  const terms = draft.plan?.keyTerms ?? [];
  const state = draftPlanState(draft) ?? 'draft';
  const locked = state === 'locked';
  return (
    <section
      aria-label="Your plan"
      data-state={state}
      className={`flex flex-col gap-4 rounded-card border bg-ui-surface p-4 ${locked ? 'border-ui-success' : 'border-ui-border'}`}
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <InlineText
            value={draft.goal}
            label="Goal of the call"
            placeholder="The goal of the call"
            maxLength={COMPASS_LIMITS.goal}
            onCommit={(goal) => onEdit({ goal })}
            className="text-[15px] font-semibold text-ui-heading"
          />
          <p className="flex flex-wrap items-center gap-1 text-helper text-ui-muted">
            <InlineText
              value={draft.plannedMinutes}
              label="Length in minutes"
              placeholder="No planned length"
              maxLength={3}
              onCommit={(minutes) =>
                onEdit({
                  plannedMinutes:
                    minutes === '' || plannedMinutesOf(minutes) !== undefined
                      ? minutes
                      : draft.plannedMinutes,
                })
              }
              className="text-helper text-ui-muted"
            />
            {draft.plannedMinutes ? 'min' : ''} ·{' '}
            {draft.playbook.stages.map((stage) => stage.title).join(' → ')}
          </p>
        </div>
        <span
          role="status"
          aria-label={`Plan state: ${PLAN_STATE_LABELS[state]}`}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-semibold ${locked ? 'border-ui-success text-ui-success' : state === 'edited' ? 'border-ui-link text-ui-link' : 'border-ui-border text-ui-muted'}`}
        >
          {locked && <Lock size={12} aria-hidden="true" />}
          {PLAN_STATE_LABELS[state]}
        </span>
      </div>

      <GoalsEditor goals={draft.goals} onChange={(goals) => onEdit({ goals })} showSource />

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
      {terms.length > 0 && (
        <p className="text-helper text-ui-muted">Words to listen for: {terms.join(', ')}</p>
      )}

      {children}

      <div className="flex flex-wrap items-center gap-3">
        {locked ? (
          <p className="text-helper text-ui-success">
            Locked: Compass uses this plan exactly as it is. Any change makes it Edited again.
          </p>
        ) : (
          <>
            <Button onClick={onConfirm} disabled={over > 0}>
              Looks good
            </Button>
            <p className="text-helper text-ui-muted">
              {over > 0
                ? `Move ${over} to Nice to have first.`
                : 'Locks the plan: nothing replaces it without asking you.'}
            </p>
          </>
        )}
      </div>
    </section>
  );
}
