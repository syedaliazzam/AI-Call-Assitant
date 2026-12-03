/**
 * File: apps/web/src/core/storage/savedAnswers.ts
 * Purpose: ADR-0178: the answers a user saved for presenting ("Saved answers"), kept on the session
 *          (Session.savedAnswers): add or update one, rename, move earlier or later, delete, and read them back.
 *          The list changes are pure functions (tested on their own); changeSavedAnswers() applies one inside a
 *          transaction that reads the stored session first, so no other session write is undone.
 * Used by: src/features/live/useSavedAnswers.ts; tests
 * Depends on: src/core/storage/db.ts, src/core/storage/types.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §7.4 (sessions); ADR-0178
 *
 * The text is the user's own call content: it is stored and synced with the session (encrypted, ADR-0049), never
 * sent to Claude and never logged.
 */
import { getDb } from './db';
import type { SavedAnswer, Session } from './types';

/**
 * Most saved answers one session keeps. A session is synced as one record (at most 1.5 MB), so the list has a
 * ceiling; 50 slides is far more than a call presents.
 */
export const MAX_SAVED_ANSWERS = 50;

/** Longest saved (or edited) answer text, in characters. Generated answers are far shorter (600 output tokens). */
export const MAX_SAVED_TEXT = 8_000;

/** Longest slide name, in characters. */
export const MAX_SAVED_NAME = 80;

/** The default name's pattern: "Slide 3". */
const SLIDE_NAME = /^Slide (\d+)$/;

/**
 * The name a newly saved answer gets: "Slide N", one past the highest "Slide N" in the list and never lower than
 * the list's new length, so a deleted slide's number is not given out twice next to the one that kept it.
 *
 * @param list The saved answers now.
 * @returns For example "Slide 3".
 * Called from: withSaved(); tests
 */
export function nextSlideName(list: readonly SavedAnswer[]): string {
  let highest = 0;
  for (const saved of list) {
    const number = SLIDE_NAME.exec(saved.name)?.[1];
    if (number) highest = Math.max(highest, Number(number));
  }
  return `Slide ${Math.max(highest + 1, list.length + 1)}`;
}

/**
 * Adds an answer at the end of the list, or, when it is already there, replaces its text (it keeps its name and
 * place). A new answer past MAX_SAVED_ANSWERS is not added.
 *
 * @param list     The saved answers now.
 * @param answerId The answer's id.
 * @param text     The text to save (cut to MAX_SAVED_TEXT).
 * @param now      The time (Unix ms), for a new entry's savedAt.
 * @returns The new list (the same list when nothing could be added).
 * Called from: useSavedAnswers.ts (Save on a card); tests
 */
export function withSaved(
  list: readonly SavedAnswer[],
  answerId: string,
  text: string,
  now: number,
): SavedAnswer[] {
  const clean = text.slice(0, MAX_SAVED_TEXT);
  if (list.some((saved) => saved.answerId === answerId)) {
    return list.map((saved) => (saved.answerId === answerId ? { ...saved, text: clean } : saved));
  }
  if (list.length >= MAX_SAVED_ANSWERS) return [...list];
  return [...list, { answerId, name: nextSlideName(list), text: clean, savedAt: now }];
}

/**
 * Replaces a saved answer's text, only when it is in the list ("Restore original" on a saved card).
 *
 * @param list     The saved answers now.
 * @param answerId The answer's id.
 * @param text     The new text (cut to MAX_SAVED_TEXT).
 * @returns The new list (unchanged when the answer is not saved).
 * Called from: useSavedAnswers.ts; tests
 */
export function withText(
  list: readonly SavedAnswer[],
  answerId: string,
  text: string,
): SavedAnswer[] {
  return list.map((saved) =>
    saved.answerId === answerId ? { ...saved, text: text.slice(0, MAX_SAVED_TEXT) } : saved,
  );
}

/**
 * Renames a saved answer.
 *
 * @param list     The saved answers now.
 * @param answerId The answer's id.
 * @param name     The new name: trimmed and cut to MAX_SAVED_NAME; an empty name keeps the old one.
 * @returns The new list.
 * Called from: useSavedAnswers.ts (Rename in present mode); tests
 */
export function withRenamed(
  list: readonly SavedAnswer[],
  answerId: string,
  name: string,
): SavedAnswer[] {
  const clean = name.trim().slice(0, MAX_SAVED_NAME);
  if (!clean) return [...list];
  return list.map((saved) => (saved.answerId === answerId ? { ...saved, name: clean } : saved));
}

/**
 * Moves a saved answer one place earlier (-1) or later (1). At either end it stays.
 *
 * @param list     The saved answers now.
 * @param answerId The answer's id.
 * @param step     -1 for earlier, 1 for later.
 * @returns The new list.
 * Called from: useSavedAnswers.ts (Move earlier / later in present mode); tests
 */
export function withMoved(
  list: readonly SavedAnswer[],
  answerId: string,
  step: -1 | 1,
): SavedAnswer[] {
  const from = list.findIndex((saved) => saved.answerId === answerId);
  const to = from + step;
  const next = [...list];
  if (from === -1 || to < 0 || to >= list.length) return next;
  const [moved] = next.splice(from, 1);
  if (moved) next.splice(to, 0, moved);
  return next;
}

/**
 * Removes a saved answer from the list (the answer itself stays on its card and in Review).
 *
 * @param list     The saved answers now.
 * @param answerId The answer's id.
 * @returns The new list.
 * Called from: useSavedAnswers.ts (Delete in present mode); tests
 */
export function withoutSaved(list: readonly SavedAnswer[], answerId: string): SavedAnswer[] {
  return list.filter((saved) => saved.answerId !== answerId);
}

/**
 * Reads a session's saved answers.
 *
 * @param sessionId The session id.
 * @returns The list in its order ([] when none, or when the session is gone).
 * Called from: useSavedAnswers.ts (when the call view opens, so a reconnect shows them again); tests
 */
export async function readSavedAnswers(sessionId: string): Promise<SavedAnswer[]> {
  return (await getDb().sessions.get(sessionId))?.savedAnswers ?? [];
}

/**
 * Applies a change to a session's saved answers: reads the stored session and writes it back in one transaction,
 * so a change made at the same time elsewhere (the model, Compass, "still live") is kept.
 *
 * @param sessionId The session id.
 * @param change    The list change (one of the with…() functions above).
 * @returns The list as stored.
 * @throws Error('SESSION_NOT_FOUND') when there is no session with this id.
 * Called from: useSavedAnswers.ts; tests
 */
export async function changeSavedAnswers(
  sessionId: string,
  change: (list: readonly SavedAnswer[]) => SavedAnswer[],
): Promise<SavedAnswer[]> {
  const db = getDb();
  return db.transaction('rw', db.sessions, async () => {
    const current = await db.sessions.get(sessionId);
    if (!current) throw new Error('SESSION_NOT_FOUND');
    const savedAnswers = change(current.savedAnswers ?? []);
    const next: Session = { ...current, savedAnswers };
    await db.sessions.put(next);
    return savedAnswers;
  });
}
