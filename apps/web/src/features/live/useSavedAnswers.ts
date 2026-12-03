/**
 * File: apps/web/src/features/live/useSavedAnswers.ts
 * Purpose: ADR-0178: the call view's Saved answers: the list kept on the session (read when the view opens, so a
 *          reconnect shows it again), Save from a card, Restore original on a saved card, rename, move and delete,
 *          and present mode (on or off, and which slide shows; Ctrl+Alt+Left / Right move it while it is on).
 * Used by: src/features/live/LiveAnswers.tsx
 * Depends on: src/core/storage/savedAnswers.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §5 (overlay); ADR-0178
 *
 * The list shows at once and is then written in a transaction; the stored list replaces it when the write ends.
 * Saved text is never logged.
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  changeSavedAnswers,
  readSavedAnswers,
  withMoved,
  withoutSaved,
  withRenamed,
  withSaved,
  withText,
} from '@/core/storage/savedAnswers';
import type { SavedAnswer } from '@/core/storage/types';

/** What useSavedAnswers() returns. */
export interface SavedAnswers {
  /** The saved answers, in their order. */
  list: readonly SavedAnswer[];
  /** True while the overlay presents them (the "Saved answers" toggle). */
  presenting: boolean;
  /** The place of the slide shown, from 0 (-1 when none are saved). */
  index: number;
  /**
   * Turns present mode on or off.
   *
   * @param on True to present.
   */
  setPresenting: (on: boolean) => void;
  /** The previous slide (stays on the first). */
  prev: () => void;
  /** The next slide (stays on the last). */
  next: () => void;
  /**
   * Adds an answer at the end, or replaces its text when it is already saved.
   *
   * @param answerId The answer's id.
   * @param text     The text to save.
   */
  save: (answerId: string, text: string) => void;
  /**
   * Replaces a saved answer's text, only when it is saved (Restore original).
   *
   * @param answerId The answer's id.
   * @param text     The text now on its card.
   */
  retext: (answerId: string, text: string) => void;
  /**
   * Renames a saved answer.
   *
   * @param answerId The answer's id.
   * @param name     The new name (an empty one is ignored).
   */
  rename: (answerId: string, name: string) => void;
  /**
   * Moves a saved answer one place; the slide shown follows it.
   *
   * @param answerId The answer's id.
   * @param step     -1 earlier, 1 later.
   */
  move: (answerId: string, step: -1 | 1) => void;
  /**
   * Removes an answer from Saved answers.
   *
   * @param answerId The answer's id.
   */
  remove: (answerId: string) => void;
}

/**
 * Saved answers for one session's call view.
 *
 * @param sessionId The session id.
 * @returns See SavedAnswers.
 * Called from: LiveAnswers.tsx
 */
export function useSavedAnswers(sessionId: string): SavedAnswers {
  const [list, setList] = useState<readonly SavedAnswer[]>([]);
  const [presenting, setPresenting] = useState(false);
  const [chosen, setChosen] = useState(0);
  // True once this view changed the list, so a slow first read never puts back an older list.
  const changed = useRef(false);

  useEffect(() => {
    let active = true;
    changed.current = false;
    readSavedAnswers(sessionId)
      .then((stored) => {
        if (active && !changed.current) setList(stored);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [sessionId]);

  /** Shows a change at once, then writes it; the stored list (with any other window's change) replaces it. */
  const apply = useCallback(
    (change: (current: readonly SavedAnswer[]) => SavedAnswer[]) => {
      changed.current = true;
      setList((current) => change(current));
      changeSavedAnswers(sessionId, change)
        .then((stored) => setList(stored))
        .catch(() => undefined);
    },
    [sessionId],
  );

  // The slide shown stays inside the list as it shrinks (a delete) or before any is saved.
  const index = list.length === 0 ? -1 : Math.min(chosen, list.length - 1);

  const move = useCallback(
    (answerId: string, step: -1 | 1) => {
      const from = list.findIndex((saved) => saved.answerId === answerId);
      if (from !== -1) setChosen(Math.max(0, Math.min(list.length - 1, from + step)));
      apply((current) => withMoved(current, answerId, step));
    },
    [apply, list],
  );

  return {
    list,
    presenting,
    index,
    setPresenting,
    // From the slide shown, which a delete may have moved below the one chosen.
    prev: useCallback(
      () => setChosen((current) => Math.max(0, Math.min(current, list.length - 1) - 1)),
      [list.length],
    ),
    next: useCallback(
      () => setChosen((current) => Math.min(Math.max(0, list.length - 1), current + 1)),
      [list.length],
    ),
    save: useCallback(
      (answerId: string, text: string) =>
        apply((current) => withSaved(current, answerId, text, Date.now())),
      [apply],
    ),
    retext: useCallback(
      (answerId: string, text: string) => apply((current) => withText(current, answerId, text)),
      [apply],
    ),
    rename: useCallback(
      (answerId: string, name: string) => apply((current) => withRenamed(current, answerId, name)),
      [apply],
    ),
    move,
    remove: useCallback(
      (answerId: string) => apply((current) => withoutSaved(current, answerId)),
      [apply],
    ),
  };
}
