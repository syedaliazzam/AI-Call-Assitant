/**
 * File: apps/web/src/features/compass/setup/GoalsEditor.tsx
 * Purpose: The goal list of a Compass plan, template or playbook (ADR-0170): title, what counts as done, learn or say,
 *          who completes it, ready questions and examples that do not count; add, remove, drag (or the arrow buttons)
 *          to reorder, and move to or from "Nice to have". Controlled: the owner holds the goals.
 * Used by: ./PlanEditor.tsx, src/features/compass/templates/TemplateEditor.tsx
 * Depends on: lucide-react, ./draft.ts, src/ui (Button, Select)
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md
 */
'use client';

import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import {
  COMPASS_LIMITS,
  goalProblem,
  type CompassCompletedBy,
  type CompassGoal,
  type CompassGoalKind,
} from '@kite/shared';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/Select';
import { addGoal, editGoal, goalsOverCap, moveGoal, removeGoal } from './draft';

/** Small icons. */
const ICON = { size: 16, 'aria-hidden': true } as const;

/** The kinds of goal. */
const KINDS: readonly { value: CompassGoalKind; label: string }[] = [
  { value: 'learn', label: 'Learn from them' },
  { value: 'say', label: 'Say to them' },
];

/** Who completes a goal. */
const SIDES: readonly { value: CompassCompletedBy; label: string }[] = [
  { value: 'them', label: 'They say it' },
  { value: 'you', label: 'You say it' },
  { value: 'either', label: 'Either side' },
];

/** The editor's text boxes. */
const FIELD =
  'w-full min-w-0 border border-ui-border bg-ui-input px-2 text-input text-ui-text placeholder:text-ui-muted focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)] disabled:opacity-60';

/** Props for GoalsEditor. */
export interface GoalsEditorProps {
  /** All goals. */
  goals: CompassGoal[];
  /** Called with the changed goals. */
  onChange: (goals: CompassGoal[]) => void;
  /** True to show them without any control. */
  disabled?: boolean;
}

/**
 * Lines of a text box as a list (kept as typed, empty lines at the end too, so typing a new line works).
 *
 * @param value The text.
 * @param most  How many lines at most.
 * @returns The lines, or undefined for none.
 * Called from: GoalRow
 */
function asList(value: string, most: number): string[] {
  return value === '' ? [] : value.split('\n').slice(0, most);
}

/**
 * One goal.
 *
 * @param props See GoalsEditorProps, and the goal with its place.
 * @returns The row.
 * Rendered by: GoalsEditor
 */
function GoalRow({
  goal,
  index,
  count,
  goals,
  onChange,
  disabled,
  dragging,
  onDrag,
}: {
  /** The goal. */
  goal: CompassGoal;
  /** Its place in its list. */
  index: number;
  /** How many its list holds. */
  count: number;
  /** All goals. */
  goals: CompassGoal[];
  /** Called with the changed goals. */
  onChange: (goals: CompassGoal[]) => void;
  /** True to show it without any control. */
  disabled: boolean;
  /** The goal being dragged. */
  dragging: string | null;
  /** Notes which goal is dragged. */
  onDrag: (id: string | null) => void;
}) {
  const [more, setMore] = useState(false);
  const name = goal.title || 'this goal';
  const problem = goal.title.trim() === '' ? null : goalProblem(goal);
  const change = (changes: Parameters<typeof editGoal>[2]) =>
    onChange(editGoal(goals, goal.id, changes));
  return (
    <li
      data-goal={goal.id}
      onDragOver={(event: DragEvent<HTMLLIElement>) => {
        if (dragging) event.preventDefault();
      }}
      onDrop={(event: DragEvent<HTMLLIElement>) => {
        event.preventDefault();
        if (dragging) onChange(moveGoal(goals, dragging, index));
        onDrag(null);
      }}
      className={`flex items-start gap-2 rounded-control border border-ui-border bg-ui-surface p-2 ${dragging === goal.id ? 'opacity-60' : ''}`}
    >
      {!disabled && (
        <span
          draggable
          data-drag=""
          onDragStart={(event: DragEvent<HTMLSpanElement>) => {
            event.dataTransfer.effectAllowed = 'move';
            onDrag(goal.id);
          }}
          onDragEnd={() => onDrag(null)}
          className="mt-2 cursor-grab text-ui-muted"
        >
          <GripVertical {...ICON} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <input
          aria-label={`Goal ${index + 1}`}
          value={goal.title}
          disabled={disabled}
          maxLength={COMPASS_LIMITS.title}
          placeholder="For example: budget range"
          onChange={(event) => change({ title: event.target.value })}
          className={`h-9 ${FIELD}`}
        />
        <input
          aria-label={`Goal ${index + 1}: done when`}
          value={goal.doneWhen}
          disabled={disabled}
          maxLength={COMPASS_LIMITS.doneWhen}
          placeholder="Done when… (what must be heard, at least 20 characters)"
          onChange={(event) => change({ doneWhen: event.target.value })}
          className={`h-8 ${FIELD}`}
        />
        {more && (
          <div className="flex flex-col gap-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <Select<CompassGoalKind>
                label="Kind"
                options={KINDS}
                value={goal.kind}
                disabled={disabled}
                onChange={(kind) => change({ kind })}
              />
              <Select<CompassCompletedBy>
                label="Counts when"
                options={SIDES}
                value={goal.completedBy}
                disabled={disabled}
                onChange={(completedBy) => change({ completedBy })}
              />
            </div>
            {goal.kind === 'learn' && (
              <label className="flex flex-col gap-1 text-helper text-ui-muted">
                Questions, one per line (at most {COMPASS_LIMITS.questions})
                <textarea
                  rows={2}
                  aria-label={`Goal ${index + 1}: questions`}
                  value={(goal.questions ?? []).join('\n')}
                  disabled={disabled}
                  onChange={(event) =>
                    change({ questions: asList(event.target.value, COMPASS_LIMITS.questions) })
                  }
                  className={`py-1 ${FIELD}`}
                />
              </label>
            )}
            <label className="flex flex-col gap-1 text-helper text-ui-muted">
              Does not count, one example per line (optional)
              <textarea
                rows={2}
                aria-label={`Goal ${index + 1}: does not count`}
                value={(goal.notCount ?? []).join('\n')}
                disabled={disabled}
                onChange={(event) =>
                  change({ notCount: asList(event.target.value, COMPASS_LIMITS.notCount) })
                }
                className={`py-1 ${FIELD}`}
              />
            </label>
          </div>
        )}
        {problem && <p className="text-helper text-ui-warning">{problem}</p>}
        <div className="flex flex-wrap gap-1">
          <Button variant="ghost" size="sm" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? 'Less' : 'Questions and details'}
          </Button>
          {!disabled && (
            <Button variant="ghost" size="sm" onClick={() => change({ nice: goal.nice !== true })}>
              {goal.nice ? 'Make active' : 'Nice to have'}
            </Button>
          )}
        </div>
      </div>
      {!disabled && (
        <div className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Move ${name} up`}
            disabled={index === 0}
            onClick={() => onChange(moveGoal(goals, goal.id, index - 1))}
          >
            <ArrowUp {...ICON} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Move ${name} down`}
            disabled={index === count - 1}
            onClick={() => onChange(moveGoal(goals, goal.id, index + 1))}
          >
            <ArrowDown {...ICON} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${name}`}
            onClick={() => onChange(removeGoal(goals, goal.id))}
          >
            <Trash2 {...ICON} />
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * ADR-0175: what the plan card and the editors say while more than ten goals are active.
 *
 * @param over How many are over the cap.
 * @returns The sentence.
 * Called from: GoalsEditor, PlanCard.tsx; tests
 */
export function overCapText(over: number): string {
  return `Compass follows at most ${COMPASS_LIMITS.activeGoals} goals. Choose ${over === 1 ? 'one' : over} to move to Nice to have (${over === 1 ? 'its' : 'their'} "Nice to have" button), or delete ${over === 1 ? 'it' : 'them'}.`;
}

/**
 * The goals: the active ones, then "Nice to have" (collapsed).
 *
 * @param props See GoalsEditorProps.
 * @returns The lists.
 * Rendered by: PlanEditor.tsx, TemplateEditor.tsx
 */
export function GoalsEditor({ goals, onChange, disabled = false }: GoalsEditorProps) {
  // The goal being dragged (it stays in its own list).
  const [dragging, setDragging] = useState<string | null>(null);
  const [niceOpen, setNiceOpen] = useState(false);
  const full = goals.length >= COMPASS_LIMITS.goals;
  const active = goals.filter((goal) => !goal.nice);
  const nice = goals.filter((goal) => goal.nice);
  // ADR-0175: past ten active goals nothing is moved by itself: the user picks which go to "Nice to have".
  const over = goalsOverCap(goals);
  const rows = (list: readonly CompassGoal[]) =>
    list.map((goal, index) => (
      <GoalRow
        key={goal.id}
        goal={goal}
        index={index}
        count={list.length}
        goals={goals}
        onChange={onChange}
        disabled={disabled}
        dragging={dragging}
        onDrag={setDragging}
      />
    ));
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Goals" className="flex flex-col gap-2">
        <h3 className="text-label text-ui-heading">
          Goals ({active.length} of {COMPASS_LIMITS.activeGoals})
        </h3>
        {active.length === 0 && <p className="text-helper text-ui-muted">No goals yet.</p>}
        {over > 0 && (
          <p role="alert" className="text-helper text-ui-warning">
            {overCapText(over)}
          </p>
        )}
        <ol className="flex flex-col gap-2">{rows(active)}</ol>
        {!disabled && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={full}
              onClick={() => onChange(addGoal(goals, 'learn'))}
            >
              <Plus {...ICON} />
              Add something to learn
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={full}
              onClick={() => onChange(addGoal(goals, 'say'))}
            >
              <Plus {...ICON} />
              Add a point to make
            </Button>
          </div>
        )}
        {full && !disabled && (
          <p className="text-helper text-ui-muted">At most {COMPASS_LIMITS.goals} goals.</p>
        )}
      </section>
      {nice.length > 0 && (
        <section aria-label="Nice to have" className="flex flex-col gap-2">
          <div>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={niceOpen}
              onClick={() => setNiceOpen(!niceOpen)}
            >
              Nice to have ({nice.length})
            </Button>
          </div>
          {niceOpen && <ol className="flex flex-col gap-2">{rows(nice)}</ol>}
        </section>
      )}
    </div>
  );
}
