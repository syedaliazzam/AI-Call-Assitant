/**
 * File: apps/web/src/features/compass/setup/GoalsEditor.tsx
 * Purpose: The goal list of a Compass plan, template or playbook, edited in place (ADR-0176, replacing ADR-0170's
 *          rows of text boxes): every row shows its kind (Learn / Say / Agree), its title and "done when" as text that
 *          turns into a box when clicked; one click changes the kind, deletes the goal, or moves it between
 *          "Must-have" and "Nice to have"; drag (or the arrow buttons) reorders it. Ready questions and examples that
 *          do not count open under "Questions". Controlled: the owner holds the goals.
 * Used by: ./PlanEditor.tsx, src/features/compass/templates/TemplateEditor.tsx; ./PlanCard.tsx and ./PlanGoals.tsx use
 *          only SourceChip (the plan card has its own sectioned list since 3 Dec 2026)
 * Depends on: lucide-react, ./draft.ts, ./InlineText.tsx, src/ui/Button.tsx, @kite/shared
 * Architecture: docs/decisions/ADR-0176-compass-planner-v2-and-plan-states.md
 *
 * Goal text is the user's content: never logged.
 */
'use client';

import { ArrowDown, ArrowUp, GripVertical, Plus, X } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import {
  COMPASS_GOAL_KINDS,
  COMPASS_LIMITS,
  goalProblem,
  type CompassGoal,
  type CompassGoalKind,
  type CompassSource,
} from '@kite/shared';
import { Button } from '@/ui/Button';
import { addGoal, editGoal, goalsOverCap, moveGoal, removeGoal } from './draft';
import { InlineText } from './InlineText';

/** Small icons. */
const ICON = { size: 16, 'aria-hidden': true } as const;

/** What each kind is called, and who completes it. */
export const KIND_LABELS: Readonly<Record<CompassGoalKind, { label: string; who: string }>> = {
  learn: { label: 'Learn', who: 'they say it' },
  say: { label: 'Say', who: 'you say it' },
  agree: { label: 'Agree', who: 'both settle it' },
};

/** The colours of the kind chips (theme tokens only: the palette has green and amber; Learn stays neutral). */
const KIND_TONE: Readonly<Record<CompassGoalKind, string>> = {
  learn: 'border-ui-border text-ui-heading',
  say: 'border-ui-success text-ui-success',
  agree: 'border-ui-warning text-ui-warning',
};

/**
 * The kind after a goal's: Learn → Say → Agree → Learn (one click on the chip).
 *
 * @param kind The kind now.
 * @returns The next one.
 * Called from: GoalRow; tests
 */
export function nextKind(kind: CompassGoalKind): CompassGoalKind {
  const index = COMPASS_GOAL_KINDS.indexOf(kind);
  return COMPASS_GOAL_KINDS[(index + 1) % COMPASS_GOAL_KINDS.length]!;
}

/**
 * Where a goal comes from, in words.
 *
 * @param source The source.
 * @returns For example "Playbook" or "offer.pdf".
 * Called from: GoalRow, PlanCard.tsx; tests
 */
export function sourceLabel(source: CompassSource): string {
  if (source.kind === 'document') return source.file || 'Document';
  if (source.kind === 'last-call') return 'Last call';
  if (source.kind === 'suggested') return 'Suggested';
  if (source.kind === 'aim') return 'Your aim';
  return source.kind === 'user' ? 'You' : 'Playbook';
}

/**
 * The chip that says where a goal comes from; when it holds a document's words, pressing it shows them.
 *
 * @param props.source The source.
 * @returns The chip.
 * Rendered by: GoalRow, PlanCard.tsx, PlanGoals.tsx
 */
export function SourceChip({
  source,
}: {
  /** The source. */
  source: CompassSource;
}) {
  const [open, setOpen] = useState(false);
  const chip =
    'inline-block max-w-40 shrink-0 truncate rounded-full border border-ui-border px-2 py-px align-middle text-[12px] text-ui-muted';
  const label = source.kind === 'playbook' && source.file ? source.file : sourceLabel(source);
  if (!source.quote) {
    return (
      <span className={chip} data-source={source.kind}>
        {label}
      </span>
    );
  }
  return (
    <span className="contents">
      <button
        type="button"
        className={`${chip} hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]`}
        data-source={source.kind}
        aria-expanded={open}
        aria-label={`From ${label}: show its words`}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && <span className="block basis-full text-helper text-ui-muted">“{source.quote}”</span>}
    </span>
  );
}

/**
 * Lines of a text box as a list (kept as typed, empty lines at the end too, so typing a new line works).
 *
 * @param value The text.
 * @param most  How many lines at most.
 * @returns The lines.
 * Called from: GoalRow
 */
function asList(value: string, most: number): string[] {
  return value === '' ? [] : value.split('\n').slice(0, most);
}

/** The editor's text boxes. */
const FIELD =
  'w-full min-w-0 border border-ui-border bg-ui-input px-2 py-1 text-input text-ui-text placeholder:text-ui-muted focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)]';

/**
 * One goal: kind, title, source, Must-have / Nice to have, delete; "done when" under it; questions on demand.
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
  showSource,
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
  /** True to show where it comes from. */
  showSource: boolean;
}) {
  const [more, setMore] = useState(false);
  const name = goal.title || 'this goal';
  const problem = goal.title.trim() === '' ? null : goalProblem(goal);
  const change = (changes: Parameters<typeof editGoal>[2]) =>
    onChange(editGoal(goals, goal.id, changes));
  const kind = KIND_LABELS[goal.kind];
  const questions = goal.questions ?? [];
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
      className={`flex items-start gap-1.5 rounded-control border border-ui-border bg-ui-surface px-2 py-1.5 ${dragging === goal.id ? 'opacity-60' : ''}`}
    >
      {!disabled && (
        <span
          draggable
          data-drag=""
          title="Drag to reorder"
          onDragStart={(event: DragEvent<HTMLSpanElement>) => {
            event.dataTransfer.effectAllowed = 'move';
            onDrag(goal.id);
          }}
          onDragEnd={() => onDrag(null)}
          className="mt-1 cursor-grab text-ui-muted"
        >
          <GripVertical {...ICON} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={disabled}
            data-kind={goal.kind}
            title={`${kind.label}: ${kind.who}. Click to change.`}
            aria-label={`Kind of ${name}: ${kind.label}, ${kind.who}. Change`}
            onClick={() => change({ kind: nextKind(goal.kind) })}
            className={`h-6 shrink-0 rounded-full border px-2 text-[12px] font-semibold focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] ${KIND_TONE[goal.kind]}`}
          >
            {kind.label}
          </button>
          <InlineText
            value={goal.title}
            label={`Title of ${name}`}
            focusEmpty
            placeholder="Add a title"
            maxLength={COMPASS_LIMITS.title}
            disabled={disabled}
            onCommit={(title) => change({ title })}
            className="min-w-0 flex-1 text-[14px] font-medium text-ui-text"
          />
          {showSource && <SourceChip source={goal.source} />}
        </div>
        <div className="flex items-baseline gap-1 text-[13px] leading-snug text-ui-muted">
          <span className="shrink-0">Done when:</span>
          <InlineText
            value={goal.doneWhen}
            label={`Done when of ${name}`}
            placeholder="What must be heard (at least 20 characters)"
            maxLength={COMPASS_LIMITS.doneWhen}
            disabled={disabled}
            onCommit={(doneWhen) => change({ doneWhen })}
            className="min-w-0 flex-1 text-[13px] text-ui-muted"
          />
        </div>
        {problem && <p className="text-helper text-ui-warning">{problem}</p>}
        {goal.kind !== 'say' && (
          <div>
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              className="rounded-control px-0.5 text-[12px] text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
            >
              {more ? '▾' : '▸'} Questions ({questions.length})
            </button>
          </div>
        )}
        {more && goal.kind !== 'say' && (
          <div className="flex flex-col gap-2 pt-1">
            <label className="flex flex-col gap-1 text-helper text-ui-muted">
              Questions, one per line (at most {COMPASS_LIMITS.questions})
              <textarea
                rows={2}
                aria-label={`Questions of ${name}`}
                value={questions.join('\n')}
                disabled={disabled}
                onChange={(event) =>
                  change({ questions: asList(event.target.value, COMPASS_LIMITS.questions) })
                }
                className={FIELD}
              />
            </label>
            <label className="flex flex-col gap-1 text-helper text-ui-muted">
              Does not count, one example per line (optional)
              <textarea
                rows={2}
                aria-label={`Does not count for ${name}`}
                value={(goal.notCount ?? []).join('\n')}
                disabled={disabled}
                onChange={(event) =>
                  change({ notCount: asList(event.target.value, COMPASS_LIMITS.notCount) })
                }
                className={FIELD}
              />
            </label>
          </div>
        )}
      </div>
      {!disabled && (
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label={goal.nice ? `Make ${name} a must-have` : `Move ${name} to Nice to have`}
            onClick={() => change({ nice: goal.nice !== true })}
            className="h-7 rounded-control px-1.5 text-[12px] text-ui-muted hover:bg-ui-subtle hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
          >
            {goal.nice ? 'Must-have' : 'Nice to have'}
          </button>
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
            title="Delete"
            onClick={() => onChange(removeGoal(goals, goal.id))}
          >
            <X {...ICON} />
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
  return `Compass follows at most ${COMPASS_LIMITS.activeGoals} must-haves. Move ${over === 1 ? 'one' : over} to Nice to have (${over === 1 ? 'its' : 'their'} "Nice to have" button), or delete ${over === 1 ? 'it' : 'them'}.`;
}

/** Props for GoalsEditor. */
export interface GoalsEditorProps {
  /** All goals. */
  goals: CompassGoal[];
  /** Called with the changed goals. */
  onChange: (goals: CompassGoal[]) => void;
  /** True to show them without any control. */
  disabled?: boolean;
  /** True to show where each goal comes from (a plan; a playbook's are all its own). */
  showSource?: boolean;
}

/**
 * The goals: "Must-have" (the active ones Compass asks about) and "Nice to have" (tracked, asked only at the end).
 *
 * @param props See GoalsEditorProps.
 * @returns The lists.
 * Rendered by: PlanCard.tsx, PlanEditor.tsx, TemplateEditor.tsx
 */
export function GoalsEditor({
  goals,
  onChange,
  disabled = false,
  showSource = false,
}: GoalsEditorProps) {
  // The goal being dragged (it stays in its own list).
  const [dragging, setDragging] = useState<string | null>(null);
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
        showSource={showSource}
      />
    ));
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Must-have" className="flex flex-col gap-1.5">
        <h3 className="text-label text-ui-heading">
          Must-have ({active.length} of {COMPASS_LIMITS.activeGoals})
        </h3>
        {active.length === 0 && <p className="text-helper text-ui-muted">No goals yet.</p>}
        {over > 0 && (
          <p role="alert" className="text-helper text-ui-warning">
            {overCapText(over)}
          </p>
        )}
        <ol className="flex flex-col gap-1.5">{rows(active)}</ol>
        {!disabled && (
          <div className="flex flex-wrap gap-2">
            {COMPASS_GOAL_KINDS.map((kind) => (
              <Button
                key={kind}
                variant="secondary"
                size="sm"
                disabled={full}
                onClick={() => onChange(addGoal(goals, kind))}
              >
                <Plus {...ICON} />
                {KIND_LABELS[kind].label}
              </Button>
            ))}
          </div>
        )}
        {full && !disabled && (
          <p className="text-helper text-ui-muted">At most {COMPASS_LIMITS.goals} goals.</p>
        )}
      </section>
      {nice.length > 0 && (
        <section aria-label="Nice to have" className="flex flex-col gap-1.5">
          <h3 className="text-label text-ui-heading">
            Nice to have ({nice.length}){' '}
            <span className="font-normal text-ui-muted">· tracked, asked at the end</span>
          </h3>
          <ol className="flex flex-col gap-1.5">{rows(nice)}</ol>
        </section>
      )}
    </div>
  );
}
