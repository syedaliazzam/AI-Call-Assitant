/**
 * File: apps/web/src/features/compass/setup/PlanEditor.tsx
 * Purpose: Edits a plan (ADR-0170): the goal line, the length and the goals (add, remove, change, reorder). Controlled:
 *          the owner holds what is edited.
 * Used by: ./PlanStep.tsx (before a call), ./LivePlanEditor.tsx (in the call window)
 * Depends on: ./GoalsEditor.tsx, ./draft.ts, src/ui (Input, Textarea)
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md
 */
'use client';

import { COMPASS_LIMITS } from '@kite/shared';
import { Input } from '@/ui/Input';
import { Textarea } from '@/ui/Textarea';
import { plannedMinutesOf, type CompassDraft } from './draft';
import { GoalsEditor } from './GoalsEditor';

/** The parts of a plan that can be edited. */
export type EditablePlan = Pick<CompassDraft, 'goal' | 'plannedMinutes' | 'goals'>;

/** Props for PlanEditor. */
export interface PlanEditorProps {
  /** What is edited. */
  value: EditablePlan;
  /** Called with each change. */
  onChange: (value: EditablePlan) => void;
}

/**
 * The editor.
 *
 * @param props See PlanEditorProps.
 * @returns The fields.
 * Rendered by: PlanStep.tsx, LivePlanEditor.tsx
 */
export function PlanEditor({ value, onChange }: PlanEditorProps) {
  const badLength =
    value.plannedMinutes.trim() !== '' && plannedMinutesOf(value.plannedMinutes) === undefined;
  return (
    <div className="flex flex-col gap-4">
      <Textarea
        label="Goal of the call"
        rows={2}
        maxLength={COMPASS_LIMITS.goal}
        value={value.goal}
        onChange={(event) => onChange({ ...value, goal: event.target.value })}
      />
      <Input
        label="Length (minutes)"
        inputMode="numeric"
        value={value.plannedMinutes}
        onChange={(event) => onChange({ ...value, plannedMinutes: event.target.value })}
        {...(badLength
          ? {
              error: `Enter a whole number from ${COMPASS_LIMITS.minMinutes} to ${COMPASS_LIMITS.maxMinutes}, or leave it empty.`,
            }
          : {})}
      />
      <GoalsEditor goals={value.goals} onChange={(goals) => onChange({ ...value, goals })} />
    </div>
  );
}
