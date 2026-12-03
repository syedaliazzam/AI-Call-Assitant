/**
 * File: apps/web/src/features/answers/AnswerEditor.tsx
 * Purpose: ADR-0178: the box an answer card opens on Edit: the answer's text in an editable area, Save (stores the
 *          edited text and adds the answer to Saved answers), Cancel, and "Restore original" when the card shows an
 *          edited text (brings back the generated text at once). The same box on the call window's cards and the
 *          overlay's card; each passes its own button styles.
 * Used by: src/features/live/AnswerPanel.tsx, src/features/live/overlay/OverlayAnswer.tsx
 * Depends on: src/core/storage/savedAnswers.ts (MAX_SAVED_TEXT)
 * Architecture: ADR-0178
 *
 * The text is only shown and handed to onSave; never logged.
 */
'use client';

import { useState } from 'react';
import { MAX_SAVED_TEXT } from '@/core/storage/savedAnswers';

/** Props for AnswerEditor. */
export interface AnswerEditorProps {
  /** The text the box starts with: the card's text now (the edited text when it was edited). */
  text: string;
  /** True when the card shows an edited text ("Restore original" then shows). */
  edited: boolean;
  /**
   * Saves the text (never empty; the caller decides whether it differs from the generated one).
   *
   * @param text The text in the box.
   */
  onSave: (text: string) => void;
  /** Brings back the generated text and closes the box. */
  onRestore: () => void;
  /** Closes the box without saving. */
  onCancel: () => void;
  /** Classes for the text area (size and colours of the place it is in). */
  areaClass: string;
  /** Classes for Save. */
  primaryClass: string;
  /** Classes for Cancel and Restore original. */
  buttonClass: string;
}

/**
 * The editor.
 *
 * @param props See AnswerEditorProps.
 * @returns The text area and its buttons.
 * Rendered by: AnswerPanel.tsx (AnswerCard), OverlayAnswer.tsx
 */
export function AnswerEditor(props: AnswerEditorProps) {
  const [draft, setDraft] = useState(props.text);
  const empty = draft.trim() === '';
  return (
    <form
      className="mt-2 flex flex-col gap-1.5"
      // A click inside the box never reaches the card (which would select or collapse it).
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault();
        if (!empty) props.onSave(draft);
      }}
    >
      <textarea
        autoFocus
        aria-label="Edit the answer"
        className={props.areaClass}
        value={draft}
        maxLength={MAX_SAVED_TEXT}
        rows={Math.min(14, Math.max(4, draft.split('\n').length + 1))}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            // Closes only this box: in the call window Escape otherwise goes back to the overlay.
            event.preventDefault();
            event.stopPropagation();
            props.onCancel();
          }
        }}
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="submit" className={props.primaryClass} disabled={empty}>
          Save
        </button>
        <button type="button" className={props.buttonClass} onClick={props.onCancel}>
          Cancel
        </button>
        {props.edited && (
          <button type="button" className={props.buttonClass} onClick={props.onRestore}>
            Restore original
          </button>
        )}
      </div>
    </form>
  );
}
