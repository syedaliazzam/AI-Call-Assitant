/**
 * File: apps/web/src/features/compass/setup/LivePlanEditor.tsx
 * Purpose: "Edit any time" (ADR-0170): the plan of a running call, edited in the call window (the overlay has no box to
 *          type in). Save puts it in force at once, with the goals' progress kept.
 * Used by: src/features/live/LiveAnswers.tsx
 * Depends on: ./PlanEditor.tsx, ./draft.ts, src/ui/Button.tsx, @kite/shared
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md
 */
'use client';

import { useState } from 'react';
import { COMPASS_LIMITS, type CompassSetup } from '@kite/shared';
import { Button } from '@/ui/Button';
import { goalsOverCap, goalsToSave, planEdits, plannedMinutesOf } from './draft';
import { PlanEditor, type EditablePlan } from './PlanEditor';

/** Props for LivePlanEditor. */
export interface LivePlanEditorProps {
  /** The plan in force. */
  setup: CompassSetup;
  /** Ends editing: the edited plan, or null to leave it. */
  onDone: (setup: CompassSetup | null) => void;
}

/**
 * The edited plan as a setup: confirmed, with what was changed counted.
 *
 * @param setup The plan before.
 * @param value What was edited.
 * @returns The plan now.
 * Called from: LivePlanEditor; tests
 */
export function editedSetup(setup: CompassSetup, value: EditablePlan): CompassSetup {
  const goals = goalsToSave(value.goals);
  const edits = planEdits(setup.goals, goals);
  const before = setup.plan?.edits;
  const minutes = plannedMinutesOf(value.plannedMinutes);
  const { plannedMinutes: _before, ...rest } = setup;
  return {
    ...rest,
    goal: value.goal.trim().slice(0, COMPASS_LIMITS.goal),
    goals,
    ...(minutes === undefined ? {} : { plannedMinutes: minutes }),
    plan: {
      talkingPoints: setup.plan?.talkingPoints ?? [],
      keyTerms: setup.plan?.keyTerms ?? [],
      confirmed: true,
      // ADR-0176: "Looks good" in the call window locks the plan.
      state: 'locked',
      edits: {
        added: (before?.added ?? 0) + edits.added,
        removed: [...new Set([...(before?.removed ?? []), ...edits.removed])],
        changed: [...new Set([...(before?.changed ?? []), ...edits.changed])],
      },
      ...(setup.plan?.draftedAt === undefined ? {} : { draftedAt: setup.plan.draftedAt }),
    },
  };
}

/**
 * The editor over the Compass card in the call window.
 *
 * @param props See LivePlanEditorProps.
 * @returns The editor.
 * Rendered by: LiveAnswers.tsx
 */
export function LivePlanEditor({ setup, onDone }: LivePlanEditorProps) {
  const [value, setValue] = useState<EditablePlan>({
    goal: setup.goal,
    goals: setup.goals,
    plannedMinutes: setup.plannedMinutes === undefined ? '' : String(setup.plannedMinutes),
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <PlanEditor value={value} onChange={setValue} />
      <div className="flex flex-wrap gap-2">
        {/* ADR-0175: kept back while more than ten goals are active (the editor says which to choose). */}
        <Button
          onClick={() => onDone(editedSetup(setup, value))}
          disabled={goalsOverCap(value.goals) > 0}
        >
          Looks good
        </Button>
        <Button variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
