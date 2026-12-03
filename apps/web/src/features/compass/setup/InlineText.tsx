/**
 * File: apps/web/src/features/compass/setup/InlineText.tsx
 * Purpose: Text that is edited where it stands (ADR-0176): it reads as plain text; a click (or Enter) turns it into a
 *          box with the same words, Enter or leaving the box keeps the change, Escape drops it. An empty value starts
 *          as a box, so a new goal can be typed at once.
 * Used by: ./GoalsEditor.tsx, ./PlanCard.tsx, ./PlanGoals.tsx
 * Depends on: react
 * Architecture: docs/decisions/ADR-0176-compass-planner-v2-and-plan-states.md
 *
 * The text is the user's content: never logged.
 */
'use client';

import { useEffect, useRef, useState } from 'react';

/** Props for InlineText. */
export interface InlineTextProps {
  /** The text now. */
  value: string;
  /** What it is, for screen readers ("Title of Budget"); the button reads "Edit <label>". */
  label: string;
  /** Shown while it is empty. */
  placeholder: string;
  /** The most characters. */
  maxLength?: number;
  /** True to show it without editing. */
  disabled?: boolean;
  /** Called with the new text (trimmed) when it changed. */
  onCommit: (value: string) => void;
  /** Classes of the text and the box. */
  className?: string;
  /** True to put the focus in the box when it starts empty (the title of a new goal; not its "done when"). */
  focusEmpty?: boolean;
  /** Extra classes of the box only (the plan card's goal rows make it as wide as the row). */
  boxClassName?: string;
}

/**
 * The text, or its box while it is edited.
 *
 * @param props See InlineTextProps.
 * @returns The element.
 * Rendered by: GoalsEditor.tsx (title and "done when"), PlanCard.tsx (the meeting goal and length)
 */
export function InlineText({
  value,
  label,
  placeholder,
  maxLength,
  disabled = false,
  onCommit,
  className = '',
  focusEmpty = false,
  boxClassName = '',
}: InlineTextProps) {
  const [editing, setEditing] = useState(value === '' && !disabled);
  const [text, setText] = useState(value);
  const box = useRef<HTMLInputElement>(null);
  // Escape drops the change: the blur that may follow when the box goes must not keep it.
  const dropped = useRef(false);
  // A box opened by a click gets the focus; one that starts empty only when asked (one box at a time has it).
  const focusNext = useRef(focusEmpty);
  useEffect(() => {
    if (editing && focusNext.current) box.current?.focus();
    focusNext.current = true;
  }, [editing]);

  /** Keeps the change, if any, and shows the text again (an empty title stays a box). */
  const commit = () => {
    if (dropped.current) {
      dropped.current = false;
      return;
    }
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean !== value) onCommit(clean);
    setEditing(clean === '');
  };

  if (!editing) {
    return (
      <button
        type="button"
        disabled={disabled}
        aria-label={`Edit ${label}`}
        title={disabled ? undefined : 'Click to edit'}
        onClick={() => {
          dropped.current = false;
          setText(value);
          setEditing(true);
        }}
        className={`cursor-text rounded-control px-0.5 text-left decoration-dotted underline-offset-2 hover:underline focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] disabled:cursor-default disabled:no-underline ${className}`}
      >
        {value || <span className="text-ui-muted">{placeholder}</span>}
      </button>
    );
  }
  return (
    <input
      ref={box}
      aria-label={label}
      value={text}
      placeholder={placeholder}
      maxLength={maxLength}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          dropped.current = true;
          setText(value);
          setEditing(value === '');
        }
      }}
      className={`h-7 border border-ui-border bg-ui-input px-1.5 focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)] ${className} ${boxClassName}`}
    />
  );
}
