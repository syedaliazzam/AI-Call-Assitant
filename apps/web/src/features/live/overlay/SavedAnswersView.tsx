/**
 * File: apps/web/src/features/live/overlay/SavedAnswersView.tsx
 * Purpose: ADR-0178: the overlay answer panel's present mode (the "Saved answers" toggle): one saved answer at a time,
 *          in large text, with its name, and buttons to rename it, move it earlier or later, and delete it. The
 *          strip's ← / → and Ctrl+Alt+Left / Right (⌘⌥← / →) move between them (the live page decides, as for
 *          answers).
 * Used by: src/features/live/overlay/OverlayAnswer.tsx
 * Depends on: src/core/live/liveChannel.ts (CompactSaved, commands), src/features/answers/AnswerBody.tsx, ./parts.tsx
 * Architecture: ADR-0178
 *
 * The saved text is only rendered; never logged.
 */
'use client';

import { useState } from 'react';
import type { CompactCommand, CompactSaved } from '@/core/live/liveChannel';
import { MAX_SAVED_NAME } from '@/core/storage/savedAnswers';
import { AnswerBody } from '@/features/answers/AnswerBody';
import { BUTTON } from './parts';

/** How much larger present mode's text is than an answer's in the same panel (CSS zoom, on top of the text size). */
const PRESENT_ZOOM = 1.45;

/** Props for SavedAnswersView. */
export interface SavedAnswersViewProps {
  /** Saved answers as the live page sends them. */
  saved: CompactSaved;
  /** Sends a command to the live page. */
  onCommand: (command: CompactCommand) => void;
}

/**
 * Present mode's contents (inside the answer panel's scroll area).
 *
 * @param props See SavedAnswersViewProps.
 * @returns The slide, or how to add one when none are saved.
 * Rendered by: OverlayAnswer.tsx
 */
export function SavedAnswersView(props: SavedAnswersViewProps) {
  const { saved, onCommand } = props;
  const slide = saved.slide;
  // The slide whose name is being changed (null: none), so the box never carries over to another slide.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  if (!slide) {
    return (
      <p className="text-[15px] text-ui-muted">
        No saved answers yet. Press Edit on an answer, then Save, to add it here.
      </p>
    );
  }
  const renaming = renamingId === slide.answerId;

  /** Sends the new name (an empty one keeps the old name) and closes the box. */
  const sendName = () => {
    if (name.trim()) {
      onCommand({ type: 'saved-answer', action: 'rename', answerId: slide.answerId, name });
    }
    setRenamingId(null);
  };

  return (
    <div aria-label="Saved answer" role="group">
      {renaming ? (
        <div className="flex gap-1.5">
          <input
            autoFocus
            aria-label="Name"
            className="h-8 min-w-0 flex-1 rounded-control border border-ui-border bg-ui-input px-2 text-[15px] text-ui-text focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)] pointer-coarse:min-h-11"
            value={name}
            maxLength={MAX_SAVED_NAME}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') sendName();
              if (event.key === 'Escape') setRenamingId(null);
            }}
          />
          <button type="button" className={BUTTON} onClick={sendName}>
            Save
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1">
          <h2 className="mr-auto min-w-0 truncate border-l-2 border-ui-accent-fill pl-2.5 text-[15px] font-semibold leading-snug text-ui-heading">
            {slide.name}
          </h2>
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              setName(slide.name);
              setRenamingId(slide.answerId);
            }}
          >
            Rename
          </button>
          <button
            type="button"
            className={BUTTON}
            aria-label="Move earlier"
            disabled={saved.index <= 0}
            onClick={() =>
              onCommand({ type: 'saved-answer', action: 'earlier', answerId: slide.answerId })
            }
          >
            Earlier
          </button>
          <button
            type="button"
            className={BUTTON}
            aria-label="Move later"
            disabled={saved.index >= saved.count - 1}
            onClick={() =>
              onCommand({ type: 'saved-answer', action: 'later', answerId: slide.answerId })
            }
          >
            Later
          </button>
          <button
            type="button"
            className={`${BUTTON} text-ui-danger`}
            aria-label="Delete from saved answers"
            onClick={() =>
              onCommand({ type: 'saved-answer', action: 'delete', answerId: slide.answerId })
            }
          >
            Delete
          </button>
        </div>
      )}
      {/* Large text: the same layout as the answer card, zoomed. */}
      <div className="mt-2" style={{ zoom: PRESENT_ZOOM }}>
        <AnswerBody text={slide.text} finished size="overlay" headlineLabel="Answer line" />
      </div>
    </div>
  );
}
