/**
 * File: apps/web/src/core/storage/utterances.ts
 * Purpose: Save, list and remove a session's final transcript lines on this device.
 * Used by: the live screen (Day 3 Stage 4), the session review page (Day 5)
 * Depends on: src/core/storage/db.ts, src/core/storage/types.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §7.4 (if "save transcript" is off,
 *               lines stay in memory only), §8.1; day-03-sessions.md Stage 1
 *
 * This module does not check the session's saveTranscript setting: the live screen calls
 * saveUtterance() only when it is on, and never for echo lines. Transcript text is never logged.
 */
import { getDb } from './db';
import type { StoredUtterance } from './types';

/**
 * Saves a final transcript line, or replaces it when a line with the same id exists (a line
 * that was merged with the next one is saved again under its id).
 *
 * Only call this when the session's saveTranscript is on, and never for echo lines.
 *
 * @param utterance The line, with an id unique across all sessions.
 * Called from: the live screen when a final line arrives (Day 3 Stage 4); tests
 */
export async function saveUtterance(utterance: StoredUtterance): Promise<void> {
  await getDb().utterances.put(utterance);
}

/**
 * Lists a session's saved transcript lines in the order they were spoken.
 *
 * @param sessionId The session id.
 * @returns The lines, by start time ([] when none were saved).
 * Called from: the live screen (saved lines of an earlier call, Day 3 Stage 4), the review
 *              page (Day 5); tests
 */
export async function listUtterances(sessionId: string): Promise<StoredUtterance[]> {
  return getDb().utterances.where('sessionId').equals(sessionId).sortBy('tStart');
}

/**
 * Removes one saved transcript line, for example a line that was saved and then recognised as
 * an echo of the other side (echo lines are never kept).
 *
 * @param id The line's id.
 * Called from: the transcript saver (core/transcript/saver.ts); tests
 */
export async function deleteUtterance(id: string): Promise<void> {
  await getDb().utterances.delete(id);
}

/**
 * Clears a session's saved transcript. Its answers and notes stay. ADR-0168: so do its Compass results, without
 * their quotes, which are the transcript's own words.
 *
 * @param sessionId The session.
 * @returns How many lines were removed.
 * Called from: the session window's Clear transcript; tests
 */
export async function clearTranscript(sessionId: string): Promise<number> {
  const db = getDb();
  return db.transaction('rw', db.utterances, db.compassResults, db.compassStates, async () => {
    await db.compassResults
      .where('sessionId')
      .equals(sessionId)
      .modify((row) => {
        for (const score of row.results.scorecard) {
          for (const evidence of score.evidence) evidence.quote = '';
        }
        for (const fact of row.results.facts) fact.evidence.quote = '';
        for (const action of row.results.actions ?? []) action.evidence.quote = '';
      });
    await db.compassStates
      .where('sessionId')
      .equals(sessionId)
      .modify((row) => {
        for (const goal of row.state.goals) {
          for (const evidence of goal.evidence) evidence.quote = '';
        }
        for (const fact of row.state.facts) fact.evidence.quote = '';
        // ADR-0171: the talking point's and the actions' words too (absent in the first version's states).
        if (row.state.say) row.state.say.evidence.quote = '';
        for (const person of row.state.people ?? []) {
          for (const action of person.actions) action.evidence.quote = '';
        }
      });
    return db.utterances.where('sessionId').equals(sessionId).delete();
  });
}
