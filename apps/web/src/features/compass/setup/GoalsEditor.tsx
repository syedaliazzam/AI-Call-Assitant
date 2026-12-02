/**
 * File: apps/web/src/features/compass/setup/GoalsEditor.tsx
 * Purpose: The two goal lists of a Compass setup or template (ADR-0167): "Info we need from them" and "Points we
 *          must make". Each goal can be edited, deleted, and dragged (or moved with the arrow buttons) to set how
 *          important it is. Controlled: the owner holds the goals.
 * Used by: ./MeetingGoalsStep.tsx, src/features/compass/templates/TemplateEditor.tsx
 * Depends on: lucide-react, ./draft.ts, src/ui (Button, Input)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 */
'use client';

import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import { COMPASS_LIMITS, type CompassGoal, type CompassGoalKind } from '@kite/shared';
import { Button } from '@/ui/Button';
import { addGoal, editGoal, goalsOfKind, moveGoal, removeGoal } from './draft';

/** The lists' headings and hints. */
const LISTS: readonly {
  /** The kind. */
  kind: CompassGoalKind;
  /** Its heading. */
  title: string;
  /** The label field's placeholder. */
  placeholder: string;
}[] = [
  {
    kind: 'learn',
    title: 'Info we need from them',
    placeholder: 'For example: budget range',
  },
  {
    kind: 'say',
    title: 'Points we must make',
    placeholder: 'For example: our support hours',
  },
];

/** Small icons. */
const ICON = { size: 16, 'aria-hidden': true } as const;

/** Props for GoalsEditor. */
export interface GoalsEditorProps {
  /** All goals, both kinds. */
  goals: CompassGoal[];
  /** Called with the changed goals. */
  onChange: (goals: CompassGoal[]) => void;
  /** True to show them without any control. */
  disabled?: boolean;
}

/**
 * The two goal lists.
 *
 * @param props See GoalsEditorProps.
 * @returns The lists.
 * Rendered by: MeetingGoalsStep.tsx, TemplateEditor.tsx
 */
export function GoalsEditor({ goals, onChange, disabled = false }: GoalsEditorProps) {
  // The goal being dragged (its list is its own: a goal never changes kind).
  const [dragging, setDragging] = useState<string | null>(null);
  const full = goals.length >= COMPASS_LIMITS.goals;

  return (
    <div className="flex flex-col gap-5">
      {LISTS.map(({ kind, title, placeholder }) => {
        const list = goalsOfKind(goals, kind);
        return (
          <section key={kind} aria-label={title} className="flex flex-col gap-2">
            <h3 className="text-label text-ui-heading">{title}</h3>
            {list.length === 0 && <p className="text-helper text-ui-muted">No goals yet.</p>}
            <ol className="flex flex-col gap-2">
              {list.map((goal, index) => (
                <li
                  key={goal.id}
                  data-goal={goal.id}
                  onDragOver={(event: DragEvent<HTMLLIElement>) => {
                    if (dragging && list.some((item) => item.id === dragging)) {
                      event.preventDefault();
                    }
                  }}
                  onDrop={(event: DragEvent<HTMLLIElement>) => {
                    event.preventDefault();
                    if (dragging) onChange(moveGoal(goals, dragging, index));
                    setDragging(null);
                  }}
                  className={`flex items-start gap-2 rounded-control border border-ui-border bg-ui-surface p-2 ${dragging === goal.id ? 'opacity-60' : ''}`}
                >
                  {!disabled && (
                    <span
                      draggable
                      data-drag=""
                      onDragStart={(event: DragEvent<HTMLSpanElement>) => {
                        event.dataTransfer.effectAllowed = 'move';
                        setDragging(goal.id);
                      }}
                      onDragEnd={() => setDragging(null)}
                      className="mt-2 cursor-grab text-ui-muted"
                    >
                      <GripVertical {...ICON} />
                    </span>
                  )}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <input
                      aria-label={`${title}, goal ${index + 1}`}
                      value={goal.label}
                      disabled={disabled}
                      maxLength={COMPASS_LIMITS.label}
                      placeholder={placeholder}
                      onChange={(event) =>
                        onChange(editGoal(goals, goal.id, { label: event.target.value }))
                      }
                      className="h-9 w-full min-w-0 border border-ui-border bg-ui-input px-2 text-input text-ui-text placeholder:text-ui-muted focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)] disabled:opacity-60"
                    />
                    <input
                      aria-label={`${title}, goal ${index + 1}: what counts as done`}
                      value={goal.description ?? ''}
                      disabled={disabled}
                      maxLength={COMPASS_LIMITS.description}
                      placeholder="What counts as done (optional)"
                      onChange={(event) =>
                        onChange(editGoal(goals, goal.id, { description: event.target.value }))
                      }
                      className="h-8 w-full min-w-0 border border-transparent bg-transparent px-2 text-helper text-ui-muted placeholder:text-ui-muted focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)] disabled:opacity-60"
                    />
                  </div>
                  {!disabled && (
                    <div className="flex shrink-0 items-center">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Move ${goal.label || 'this goal'} up`}
                        disabled={index === 0}
                        onClick={() => onChange(moveGoal(goals, goal.id, index - 1))}
                      >
                        <ArrowUp {...ICON} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Move ${goal.label || 'this goal'} down`}
                        disabled={index === list.length - 1}
                        onClick={() => onChange(moveGoal(goals, goal.id, index + 1))}
                      >
                        <ArrowDown {...ICON} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${goal.label || 'this goal'}`}
                        onClick={() => onChange(removeGoal(goals, goal.id))}
                      >
                        <Trash2 {...ICON} />
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
            {!disabled && (
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={full}
                  onClick={() => onChange(addGoal(goals, kind))}
                >
                  <Plus {...ICON} />
                  Add
                </Button>
              </div>
            )}
          </section>
        );
      })}
      {full && !disabled && (
        <p className="text-helper text-ui-muted">At most {COMPASS_LIMITS.goals} goals.</p>
      )}
    </div>
  );
}
