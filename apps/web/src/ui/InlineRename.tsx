/**
 * File: apps/web/src/ui/InlineRename.tsx
 * Purpose: A name that can be renamed where it stands (ADR-0138: a speaker's "Speaker 2" → "Simon"): the name
 *          is a button; a click turns it into a small box; Enter saves, Escape or leaving the box cancels.
 *          An empty name is not saved.
 * Used by: src/features/live/TranscriptBubbles.tsx, src/features/review/ConversationSection.tsx
 * Depends on: React
 * Architecture: docs/decisions/ADR-0138-them-speaker-labels.md
 */
'use client';

import { useState } from 'react';

/** Props for InlineRename. */
export interface InlineRenameProps {
  /** The name shown. */
  name: string;
  /** Saves a new name (trimmed, never empty). */
  onRename: (name: string) => void;
  /** Classes for the name (its colour and weight). */
  className?: string;
  /** What the button's accessible name says, for example "Rename Speaker 2". */
  label?: string;
}

/** The longest name, in characters (CallLine.who allows 60). */
const MAX_NAME_CHARS = 60;

/**
 * The name, renamable in place.
 *
 * @param props See InlineRenameProps.
 * @returns The button, or the box while renaming.
 * Rendered by: TranscriptBubbles.tsx, ConversationSection.tsx
 */
export function InlineRename({ name, onRename, className = '', label }: InlineRenameProps) {
  const [editing, setEditing] = useState<string | null>(null);
  if (editing === null) {
    return (
      <button
        type="button"
        aria-label={label ?? `Rename ${name}`}
        title="Rename"
        onClick={() => setEditing(name)}
        className={`rounded-control underline decoration-dotted decoration-1 underline-offset-2 hover:bg-ui-hover focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] [-webkit-app-region:no-drag] ${className}`}
      >
        {name}
      </button>
    );
  }
  /** Saves the box's name when it has one, then closes the box. */
  const save = () => {
    const next = editing.trim().slice(0, MAX_NAME_CHARS);
    if (next !== '' && next !== name) onRename(next);
    setEditing(null);
  };
  return (
    <input
      // The box opens because the user asked for it, so it takes the keyboard.
      autoFocus
      aria-label={label ?? `Rename ${name}`}
      value={editing}
      maxLength={MAX_NAME_CHARS}
      onChange={(event) => setEditing(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') save();
        if (event.key === 'Escape') setEditing(null);
      }}
      onBlur={() => setEditing(null)}
      className="h-6 w-36 rounded-control border border-ui-border bg-ui-surface px-1.5 text-[13px] text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] [-webkit-app-region:no-drag]"
    />
  );
}
