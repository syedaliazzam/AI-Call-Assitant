/**
 * File: apps/web/src/features/compass/setup/PlanCard.tsx
 * Purpose: The plan card, which is also its editor (ADR-0176). 3 Dec 2026 redesign, UI only: one clean card with
 *          the plan's summary line (edited in place), the meeting type and length, and its state (Draft, Edited,
 *          Locked); the goals in three headed sections ("What we need to learn / say / agree") and "Nice to have",
 *          folded (PlanGoals.tsx); "More", folded, with the talking points ("Ready if it comes up") and the words to
 *          listen for; then a slot for "Fix it for me" and "Looks good" to lock the plan. ADR-0177: a small note at the
 *          top while the session has no documents and no call goal (the plan is then generic).
 * Used by: ./PlanStep.tsx
 * Depends on: ./draft.ts, ./PlanGoals.tsx, ./GoalsEditor.tsx (SourceChip), ./InlineText.tsx, src/ui/Button.tsx,
 *             @kite/shared
 * Architecture: docs/decisions/ADR-0176-compass-planner-v2-and-plan-states.md
 *
 * Text is never logged.
 */
'use client';

import { ChevronRight, Lock } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { COMPASS_LIMITS, MEETING_TYPE_LABELS, type CompassPlanState } from '@kite/shared';
import { Button } from '@/ui/Button';
import { draftPlanState, goalsOverCap, plannedMinutesOf, type CompassDraft } from './draft';
import { SourceChip } from './GoalsEditor';
import { InlineText } from './InlineText';
import { PlanGoals } from './PlanGoals';

/** What each plan state is called on the card. */
export const PLAN_STATE_LABELS: Readonly<Record<CompassPlanState, string>> = {
  draft: 'Draft',
  edited: 'Edited',
  locked: 'Locked',
};

/** The colours of the state badge (theme tokens only, so light and dark both work). */
const STATE_TONE: Readonly<Record<CompassPlanState, string>> = {
  draft: 'border-ui-border text-ui-muted',
  edited: 'border-ui-link text-ui-link',
  locked: 'border-ui-success bg-ui-success-bg text-ui-success',
};

/** Props for PlanCard. */
export interface PlanCardProps {
  /** The draft with the plan. */
  draft: CompassDraft;
  /** Any change of the user's (the plan is "edited" from then on). */
  onEdit: (changes: Partial<CompassDraft>) => void;
  /** "Looks good": locks the plan. */
  onConfirm: () => void;
  /** What goes in the footer before "Looks good" ("Fix it for me"). */
  children?: ReactNode;
  /**
   * ADR-0177: the session has no documents and no "What do you want from this call?" line, so the plan is the
   * playbook's generic one: a small note at the top says how to make it specific.
   */
  generic?: boolean;
}

/** ADR-0177: the note on a plan made without documents or a call goal. */
export const GENERIC_PLAN_NOTE = 'Generic plan — add documents or a call goal for specific goals.';

/**
 * The plan card.
 *
 * @param props See PlanCardProps.
 * @returns The card.
 * Rendered by: PlanStep.tsx
 */
export function PlanCard({ draft, onEdit, onConfirm, children, generic = false }: PlanCardProps) {
  // "More" (talking points, words to listen for) starts folded.
  const [more, setMore] = useState(false);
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
      className={`flex flex-col rounded-card border bg-ui-surface ${locked ? 'border-ui-success' : 'border-ui-border'}`}
    >
      {generic && (
        <p
          role="note"
          data-generic-plan=""
          className="mx-4 mt-3 rounded-control bg-ui-subtle px-3 py-1.5 text-[13px] leading-snug text-ui-muted"
        >
          {GENERIC_PLAN_NOTE}
        </p>
      )}
      <header className="flex items-start gap-3 px-4 pb-3 pt-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <InlineText
            value={draft.goal}
            label="Goal of the call"
            placeholder="The goal of the call"
            maxLength={COMPASS_LIMITS.goal}
            onCommit={(goal) => onEdit({ goal })}
            className="max-w-full text-[15px] font-semibold leading-snug text-ui-heading"
            boxClassName="w-full"
          />
          <p className="flex flex-wrap items-center gap-x-1 px-0.5 text-[13px] text-ui-muted">
            <span>{MEETING_TYPE_LABELS[draft.meetingType]}</span>
            <span aria-hidden="true">·</span>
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
              className="text-[13px] text-ui-muted"
              boxClassName="w-14"
            />
            {draft.plannedMinutes ? <span>min</span> : null}
          </p>
        </div>
        <span
          role="status"
          aria-label={`Plan state: ${PLAN_STATE_LABELS[state]}`}
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-semibold ${STATE_TONE[state]}`}
        >
          {locked && <Lock size={12} aria-hidden="true" />}
          {PLAN_STATE_LABELS[state]}
        </span>
      </header>

      <div className="border-t border-ui-border px-4 py-3">
        <PlanGoals goals={draft.goals} onChange={(goals) => onEdit({ goals })} />
      </div>

      {(points.length > 0 || terms.length > 0) && (
        <div className="border-t border-ui-border px-4 py-2">
          <button
            type="button"
            aria-expanded={more}
            onClick={() => setMore(!more)}
            className="-mx-1 flex items-center gap-1 rounded-control px-1 py-0.5 text-label text-ui-heading focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
          >
            <ChevronRight
              size={15}
              aria-hidden="true"
              className={`text-ui-muted transition-transform ${more ? 'rotate-90' : ''}`}
            />
            More
            <span className="font-normal text-ui-muted">
              {[
                points.length > 0 ? `${points.length} ready if it comes up` : '',
                terms.length > 0 ? `${terms.length} words to listen for` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </button>
          {more && (
            <div className="flex flex-col gap-3 pb-1 pt-2">
              {points.length > 0 && (
                <section aria-label="Talking points" className="flex flex-col gap-1.5">
                  <h4 className="text-[13px] font-semibold text-ui-heading">
                    Ready if it comes up
                  </h4>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {points.map((point) => (
                      <li
                        key={point.id}
                        className="flex flex-col gap-1 rounded-control border border-ui-border bg-ui-subtle px-3 py-2"
                      >
                        <span className="text-[12px] text-ui-muted">
                          {point.kind === 'objection' ? 'If they object: ' : 'When: '}
                          {point.when}
                        </span>
                        <span className="text-[14px] leading-snug text-ui-text">{point.text}</span>
                        <span>
                          <SourceChip
                            source={{ kind: 'document', file: point.file, quote: point.quote }}
                          />
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {terms.length > 0 && (
                <section aria-label="Words to listen for" className="flex flex-col gap-1.5">
                  <h4 className="text-[13px] font-semibold text-ui-heading">Words to listen for</h4>
                  <ul className="flex flex-wrap gap-1.5">
                    {terms.map((term) => (
                      <li
                        key={term}
                        className="rounded-full border border-ui-border px-2 py-0.5 text-[12px] text-ui-text"
                      >
                        {term}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      )}

      <footer className="flex flex-col gap-3 rounded-b-card border-t border-ui-border bg-ui-subtle px-4 py-3">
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
      </footer>
    </section>
  );
}
