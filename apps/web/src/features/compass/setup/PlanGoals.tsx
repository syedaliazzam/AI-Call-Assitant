/**
 * File: apps/web/src/features/compass/setup/PlanGoals.tsx
 * Purpose: The goals of the plan card (3 Dec 2026 redesign of ADR-0176's card): three headed sections of must-haves,
 *          "What we need to learn / say / agree" (one per goal kind), and "Nice to have", folded by default. Each row
 *          is one line, the goal's title, edited in place; its "done when", questions, source and "Move to" show only
 *          while the row has the focus. Hovering shows the drag handle and ×; dragging a row into another section
 *          changes its kind or moves it to Nice to have. "+ Add" ends each section. Controlled: the card holds the
 *          goals, and every change goes through the same draft helpers (and the same save path) as before.
 * Used by: ./PlanCard.tsx
 * Depends on: lucide-react, ./draft.ts, ./GoalsEditor.tsx (SourceChip), ./InlineText.tsx, @kite/shared
 * Architecture: docs/decisions/ADR-0176-compass-planner-v2-and-plan-states.md
 *
 * Goal text is the user's content: never logged.
 */
'use client';

import { ChevronRight, GripVertical, Plus, X } from 'lucide-react';
import { useState, type DragEvent, type FocusEvent } from 'react';
import { COMPASS_GOAL_KINDS, COMPASS_LIMITS, goalProblem, type CompassGoal } from '@kite/shared';
import {
  addGoal,
  editGoal,
  goalsOverCap,
  placeGoal,
  removeGoal,
  sectionOf,
  type GoalSection,
} from './draft';
import { SourceChip } from './GoalsEditor';
import { InlineText } from './InlineText';

/** Small icons. */
const ICON = { size: 15, 'aria-hidden': true } as const;

/** The heading of each section. */
export const SECTION_TITLES: Readonly<Record<GoalSection, string>> = {
  learn: 'What we need to learn',
  say: 'What we need to say',
  agree: 'What we need to agree',
  nice: 'Nice to have',
};

/** The short name of each section, for "Move to". */
const SECTION_SHORT: Readonly<Record<GoalSection, string>> = {
  learn: 'Learn',
  say: 'Say',
  agree: 'Agree',
  nice: 'Nice to have',
};

/** The order of the sections on the card. */
const SECTIONS: readonly GoalSection[] = [...COMPASS_GOAL_KINDS, 'nice'];

/** The question boxes of an open row. */
const FIELD =
  'w-full min-w-0 rounded-control border border-ui-border bg-ui-input px-2 py-1 text-[13px] text-ui-text placeholder:text-ui-muted focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)]';

/** A control that shows only while its row is hovered or has the focus (always in reach of the keyboard). */
const ON_HOVER =
  'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100';

/**
 * ADR-0175 on the redesigned card: what it says while more than ten goals are must-haves.
 *
 * @param over How many are over the cap.
 * @returns The sentence.
 * Called from: PlanGoals; tests
 */
export function planOverCapText(over: number): string {
  const one = over === 1;
  return `Compass follows at most ${COMPASS_LIMITS.activeGoals} must-haves. Drag ${one ? 'one' : over} to Nice to have, or delete ${one ? 'it' : 'them'}.`;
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

/** Where a dragged goal would land now (for the line that shows it). */
interface DropSpot {
  /** The section under the pointer. */
  section: GoalSection;
  /** The row under the pointer (the goal lands above it); none for the section's empty space. */
  before?: string;
}

/** What every row needs from the list. */
interface RowShared {
  /** All goals. */
  goals: CompassGoal[];
  /** Called with the changed goals. */
  onChange: (goals: CompassGoal[]) => void;
  /** The goal being dragged, if any. */
  dragging: string | null;
  /** Notes which goal is dragged (null when the drag ends). */
  onDrag: (id: string | null) => void;
  /** Notes where it would land. */
  onSpot: (spot: DropSpot | null) => void;
  /** Where it would land now. */
  spot: DropSpot | null;
  /** True while Nice to have is unfolded (it starts folded). */
  niceOpen: boolean;
  /** Folds or unfolds Nice to have; a goal dropped or moved into it unfolds it, so the user sees where it went. */
  setNiceOpen: (open: boolean) => void;
}

/**
 * One goal: its title on one line; while it has the focus, its "done when", questions, source and "Move to".
 *
 * @param props The goal, its section, and what every row shares (RowShared).
 * @returns The row.
 * Rendered by: GoalSectionList
 */
function GoalRow({
  goal,
  section,
  goals,
  onChange,
  dragging,
  onDrag,
  onSpot,
  spot,
  setNiceOpen,
}: RowShared & {
  /** The goal. */
  goal: CompassGoal;
  /** The section it shows in. */
  section: GoalSection;
}) {
  // Open while the focus is anywhere in the row (a click on the row, its title or its "done when"); a new goal opens
  // with it, since its empty title starts as a focused box.
  const [open, setOpen] = useState(false);
  const name = goal.title || 'this goal';
  const problem = goal.title.trim() === '' ? null : goalProblem(goal);
  const change = (changes: Parameters<typeof editGoal>[2]) =>
    onChange(editGoal(goals, goal.id, changes));
  const questions = goal.questions ?? [];
  const lineAbove = dragging !== null && spot?.before === goal.id && dragging !== goal.id;

  /**
   * Closes the row once the focus has left it. Checked a moment later: an inline box that swaps for its text moves
   * the focus through the page body on the way.
   *
   * @param event The blur.
   */
  const closeIfLeft = (event: FocusEvent<HTMLLIElement>) => {
    const row = event.currentTarget;
    window.setTimeout(() => {
      if (!row.contains(document.activeElement)) setOpen(false);
    }, 0);
  };

  return (
    <li
      data-goal={goal.id}
      data-open={open ? '' : undefined}
      // Focusable by a click (not by Tab: the title is the row's tab stop), so a click anywhere opens it.
      tabIndex={-1}
      onFocus={() => setOpen(true)}
      onBlur={closeIfLeft}
      onDragOver={(event: DragEvent<HTMLLIElement>) => {
        if (!dragging) return;
        event.preventDefault();
        event.stopPropagation();
        if (spot?.section !== section || spot.before !== goal.id)
          onSpot({ section, before: goal.id });
      }}
      onDrop={(event: DragEvent<HTMLLIElement>) => {
        event.preventDefault();
        event.stopPropagation();
        if (dragging) onChange(placeGoal(goals, dragging, section, goal.id));
        onDrag(null);
      }}
      className={`group relative flex items-start gap-1 rounded-control py-0.5 pl-0.5 pr-1 outline-none transition-colors hover:bg-ui-hover focus-within:bg-ui-subtle ${dragging === goal.id ? 'opacity-50' : ''} ${lineAbove ? 'shadow-[inset_0_2px_0_var(--ui-link)]' : ''}`}
    >
      <span
        draggable
        data-drag=""
        title="Drag to move"
        aria-hidden="true"
        onDragStart={(event: DragEvent<HTMLSpanElement>) => {
          event.dataTransfer.effectAllowed = 'move';
          // Firefox starts a drag only with some data; the row, not the small handle, is the picture that moves.
          event.dataTransfer.setData('text/plain', '');
          const row = event.currentTarget.closest('li');
          if (row) event.dataTransfer.setDragImage(row, 12, 12);
          onDrag(goal.id);
        }}
        onDragEnd={() => onDrag(null)}
        className={`mt-1 shrink-0 cursor-grab text-ui-muted active:cursor-grabbing ${ON_HOVER}`}
      >
        <GripVertical {...ICON} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <InlineText
          value={goal.title}
          label={`Title of ${name}`}
          focusEmpty
          placeholder="Add a title"
          maxLength={COMPASS_LIMITS.title}
          onCommit={(title) => change({ title })}
          className="max-w-full self-start text-[14px] leading-6 text-ui-text"
          boxClassName="w-full"
        />
        {problem && <p className="px-0.5 text-[12px] text-ui-warning">{problem}</p>}
        {open && (
          <div className="flex flex-col gap-2 px-0.5 pb-1 pt-0.5">
            <div className="flex items-baseline gap-1 text-[13px] leading-snug text-ui-muted">
              <span className="shrink-0">Done when:</span>
              <InlineText
                value={goal.doneWhen}
                label={`Done when of ${name}`}
                placeholder="What must be heard (at least 20 characters)"
                maxLength={COMPASS_LIMITS.doneWhen}
                onCommit={(doneWhen) => change({ doneWhen })}
                className="min-w-0 max-w-full text-[13px] text-ui-muted"
                boxClassName="flex-1"
              />
            </div>
            {goal.kind !== 'say' && (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-[12px] text-ui-muted">
                  Questions to ask, one per line (at most {COMPASS_LIMITS.questions})
                  <textarea
                    rows={2}
                    aria-label={`Questions of ${name}`}
                    value={questions.join('\n')}
                    onChange={(event) =>
                      change({ questions: asList(event.target.value, COMPASS_LIMITS.questions) })
                    }
                    className={FIELD}
                  />
                </label>
                <label className="flex flex-col gap-1 text-[12px] text-ui-muted">
                  Does not count, one example per line (optional)
                  <textarea
                    rows={2}
                    aria-label={`Does not count for ${name}`}
                    value={(goal.notCount ?? []).join('\n')}
                    onChange={(event) =>
                      change({ notCount: asList(event.target.value, COMPASS_LIMITS.notCount) })
                    }
                    className={FIELD}
                  />
                </label>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[12px] text-ui-muted">
              {/* The keyboard's way to do what a drag does. */}
              <span>Move to</span>
              {SECTIONS.filter((one) => one !== section).map((one) => (
                <button
                  key={one}
                  type="button"
                  aria-label={`Move ${name} to ${SECTION_SHORT[one]}`}
                  onClick={() => {
                    onChange(placeGoal(goals, goal.id, one));
                    if (one === 'nice') setNiceOpen(true);
                  }}
                  className="rounded-control px-1.5 py-0.5 text-ui-link hover:bg-ui-hover focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
                >
                  {SECTION_SHORT[one]}
                </button>
              ))}
              <span className="ml-auto flex items-center gap-1">
                From <SourceChip source={goal.source} />
              </span>
            </div>
          </div>
        )}
      </div>
      <button
        type="button"
        aria-label={`Delete ${name}`}
        title="Delete"
        onClick={() => onChange(removeGoal(goals, goal.id))}
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-ui-muted hover:bg-ui-hover hover:text-ui-danger focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] ${ON_HOVER}`}
      >
        <X {...ICON} />
      </button>
    </li>
  );
}

/**
 * One section: its heading, its goals, and "+ Add" (Nice to have folds, and has no "+ Add").
 *
 * @param props The section, its goals, and what every row shares (RowShared).
 * @returns The section.
 * Rendered by: PlanGoals
 */
function GoalSectionList({
  section,
  list,
  shared,
}: {
  /** The section. */
  section: GoalSection;
  /** Its goals, in order. */
  list: readonly CompassGoal[];
  /** What every row shares. */
  shared: RowShared;
}) {
  const { goals, onChange, dragging, onDrag, onSpot, spot, niceOpen, setNiceOpen } = shared;
  const nice = section === 'nice';
  const shown = !nice || niceOpen;
  const title = SECTION_TITLES[section];
  const full = goals.length >= COMPASS_LIMITS.goals;
  const target = dragging !== null && spot?.section === section && spot.before === undefined;
  return (
    <section
      aria-label={title}
      data-section={section}
      onDragOver={(event: DragEvent<HTMLElement>) => {
        if (!dragging) return;
        event.preventDefault();
        if (spot?.section !== section || spot.before !== undefined) onSpot({ section });
      }}
      onDrop={(event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        if (dragging) {
          onChange(placeGoal(goals, dragging, section));
          if (nice) setNiceOpen(true);
        }
        onDrag(null);
      }}
      className={`-mx-1 flex flex-col rounded-control px-1 py-1 transition-colors ${target ? 'bg-ui-subtle [box-shadow:inset_0_0_0_1px_var(--ui-link)]' : ''}`}
    >
      {nice ? (
        <button
          type="button"
          aria-expanded={niceOpen}
          onClick={() => setNiceOpen(!niceOpen)}
          className="flex items-center gap-1 self-start rounded-control py-0.5 pr-1 text-left text-label text-ui-heading focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
        >
          <ChevronRight
            {...ICON}
            className={`text-ui-muted transition-transform ${niceOpen ? 'rotate-90' : ''}`}
          />
          {title}
          <span className="font-normal text-ui-muted">
            ({list.length}) · tracked, asked at the end
          </span>
        </button>
      ) : (
        <h4 className="flex items-baseline gap-1.5 py-0.5 text-label text-ui-heading">
          {title}
          {list.length > 0 && <span className="font-normal text-ui-muted">{list.length}</span>}
        </h4>
      )}
      {shown && (
        <>
          {list.length > 0 ? (
            <ul className="flex flex-col">
              {list.map((goal) => (
                <GoalRow key={goal.id} goal={goal} section={section} {...shared} />
              ))}
            </ul>
          ) : (
            <p className="px-1 py-1 text-[13px] text-ui-muted">
              {nice ? 'Drag a goal here to ask it only at the end.' : 'Nothing yet.'}
            </p>
          )}
          {!nice && (
            <button
              type="button"
              disabled={full}
              aria-label={`Add a goal to ${title}`}
              title={full ? `At most ${COMPASS_LIMITS.goals} goals` : undefined}
              onClick={() => onChange(addGoal(goals, section))}
              className="mt-0.5 flex items-center gap-1 self-start rounded-control px-1 py-0.5 text-[13px] text-ui-muted hover:bg-ui-hover hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] disabled:pointer-events-none disabled:opacity-50"
            >
              <Plus {...ICON} />
              Add
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** Props for PlanGoals. */
export interface PlanGoalsProps {
  /** All goals. */
  goals: CompassGoal[];
  /** Called with the changed goals. */
  onChange: (goals: CompassGoal[]) => void;
}

/**
 * The plan card's goals, by section.
 *
 * @param props See PlanGoalsProps.
 * @returns The sections.
 * Rendered by: PlanCard.tsx
 */
export function PlanGoals({ goals, onChange }: PlanGoalsProps) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [spot, setSpot] = useState<DropSpot | null>(null);
  const [niceOpen, setNiceOpen] = useState(false);
  // ADR-0175: past ten must-haves nothing is moved by itself: the user picks which go to Nice to have.
  const over = goalsOverCap(goals);
  const shared: RowShared = {
    goals,
    onChange,
    dragging,
    onDrag: (id) => {
      setDragging(id);
      if (id === null) setSpot(null);
    },
    onSpot: setSpot,
    spot,
    niceOpen,
    setNiceOpen,
  };
  return (
    <div className="flex flex-col gap-2">
      {over > 0 && (
        <p role="alert" className="text-helper text-ui-warning">
          {planOverCapText(over)}
        </p>
      )}
      {SECTIONS.map((section) => (
        <GoalSectionList
          key={section}
          section={section}
          list={goals.filter((goal) => sectionOf(goal) === section)}
          shared={shared}
        />
      ))}
    </div>
  );
}
