/**
 * File: apps/web/src/core/storage/compass.ts
 * Purpose: Compass's records on this device (ADR-0164): the running state of each call (compassStates, never
 *          synced), each call's results (compassResults), the documents only Compass reads (compassDocuments)
 *          and the personal templates (compassTemplates). Deleting a session deletes its own (sessions.ts).
 * Used by: src/core/compass/*, src/core/live/afterCall.ts, src/core/review/load.ts, src/features/compass/*
 * Depends on: src/core/storage/db.ts, src/core/storage/types.ts, @kite/shared
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md; architecture §7.4
 *
 * The answers never read any of this: Compass documents are not in the documents store (a unit test checks
 * that no answer code imports this file). Text is never logged.
 */
import {
  COMPASS_LIMITS,
  normaliseTemplate,
  type CompassSetup,
  type CompassTemplate,
} from '@kite/shared';
import { getDb } from './db';
import type {
  StoredCompassDocument,
  StoredCompassResults,
  StoredCompassState,
  StoredCompassTemplate,
} from './types';

/**
 * Saves a call's running state.
 *
 * @param row The state.
 * @returns When saved.
 * Called from: features/live/useCompass.ts (after each applied run); tests
 */
export async function saveCompassState(row: StoredCompassState): Promise<void> {
  await getDb().compassStates.put(row);
}

/**
 * One call's running state.
 *
 * @param callId The call.
 * @returns The state, or null.
 * Called from: core/compass/afterCall.ts; tests
 */
export async function getCompassState(callId: string): Promise<StoredCompassState | null> {
  return (await getDb().compassStates.get(callId)) ?? null;
}

/**
 * The session's newest running state (for "Continue", when its call ended a short while ago).
 *
 * @param sessionId The session.
 * @returns The state saved last, or null.
 * Called from: features/live/useCompass.ts; tests
 */
export async function latestCompassState(sessionId: string): Promise<StoredCompassState | null> {
  const rows = await getDb().compassStates.where('sessionId').equals(sessionId).toArray();
  return rows.sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
}

/**
 * Saves a call's results.
 *
 * @param row The results.
 * @returns When saved.
 * Called from: core/compass/afterCall.ts; tests
 */
export async function saveCompassResults(row: StoredCompassResults): Promise<void> {
  await getDb().compassResults.put(row);
}

/**
 * One call's results.
 *
 * @param callId The call.
 * @returns The results, or null.
 * Called from: core/drive/callFiles.ts, core/review/load.ts; tests
 */
export async function getCompassResults(callId: string): Promise<StoredCompassResults | null> {
  return (await getDb().compassResults.get(callId)) ?? null;
}

/**
 * Every call's results in a session.
 *
 * @param sessionId The session.
 * @returns The results, newest first.
 * Called from: core/review/load.ts, core/askKite/chat.ts; tests
 */
export async function listCompassResults(sessionId: string): Promise<StoredCompassResults[]> {
  const rows = await getDb().compassResults.where('sessionId').equals(sessionId).toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Every call's results on this device (for what earlier calls leave for the next one).
 *
 * @returns The results.
 * Called from: core/compass/memory.ts; tests
 */
export async function listAllCompassResults(): Promise<StoredCompassResults[]> {
  return getDb().compassResults.toArray();
}

/**
 * A session's Compass documents, oldest first.
 *
 * @param sessionId The session.
 * @returns The documents.
 * Called from: core/compass/digest.ts, features/compass/setup/*; tests
 */
export async function listCompassDocuments(sessionId: string): Promise<StoredCompassDocument[]> {
  const rows = await getDb().compassDocuments.where('sessionId').equals(sessionId).toArray();
  return rows.sort((a, b) => a.addedAt - b.addedAt);
}

/** A Compass document to add. */
export interface CompassDocumentInput {
  /** Its name. */
  name: string;
  /** Its text. Never logged. */
  text: string;
}

/**
 * Saves a session's Compass setup with its documents, in one transaction: documents no longer named are
 * removed, new ones added, and the setup names what is left.
 *
 * @param sessionId The session.
 * @param setup     The setup (its docIds are replaced).
 * @param keepIds   Documents to keep.
 * @param add       Documents to add.
 * @param now       The clock (Unix ms).
 * @returns The setup as saved.
 * @throws Error('SESSION_NOT_FOUND') when there is no such session.
 * Called from: features/session-setup/SessionWizard.tsx; tests
 */
export async function saveCompassSetup(
  sessionId: string,
  setup: CompassSetup,
  keepIds: readonly string[],
  add: readonly CompassDocumentInput[],
  now = Date.now(),
): Promise<CompassSetup> {
  const db = getDb();
  return db.transaction('rw', db.sessions, db.compassDocuments, async () => {
    const session = await db.sessions.get(sessionId);
    if (!session) throw new Error('SESSION_NOT_FOUND');
    const rows = await db.compassDocuments.where('sessionId').equals(sessionId).toArray();
    const keep = rows.filter((row) => keepIds.includes(row.id));
    await db.compassDocuments.bulkDelete(
      rows.filter((row) => !keepIds.includes(row.id)).map((row) => row.id),
    );
    const added: StoredCompassDocument[] = add
      .slice(0, Math.max(0, COMPASS_LIMITS.documents - keep.length))
      .map((document, index) => {
        const text = document.text.slice(0, COMPASS_LIMITS.documentChars);
        return {
          id: crypto.randomUUID(),
          sessionId,
          name: document.name,
          text,
          chars: text.length,
          addedAt: now + index,
        };
      });
    await db.compassDocuments.bulkAdd(added);
    const saved: CompassSetup = {
      ...setup,
      docIds: [...keep, ...added].map((document) => document.id),
    };
    await db.sessions.put({ ...session, compass: saved });
    return saved;
  });
}

/**
 * The personal templates, by name.
 *
 * @returns The templates.
 * Called from: features/compass/*; core/compass/brief.ts; tests
 */
export async function listCompassTemplates(): Promise<StoredCompassTemplate[]> {
  const rows = await getDb().compassTemplates.toArray();
  // Templates of the first version are read in today's format.
  return rows.map(normaliseTemplate).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Saves a personal template; saving one that exists raises its version.
 *
 * @param template The template (a new one has no id yet: pass '').
 * @param now      The clock (Unix ms).
 * @returns The template as saved.
 * Called from: features/compass/*; tests
 */
export async function saveCompassTemplate(
  template: Omit<CompassTemplate, 'id' | 'scope' | 'version'> & {
    /** Its id, or '' for a new one. */
    id: string;
  },
  now = Date.now(),
): Promise<StoredCompassTemplate> {
  const db = getDb();
  const before = template.id ? await db.compassTemplates.get(template.id) : undefined;
  const row: StoredCompassTemplate = {
    ...template,
    id: before?.id ?? `personal:${crypto.randomUUID()}`,
    scope: 'personal',
    version: (before?.version ?? 0) + 1,
    updatedAt: now,
  };
  await db.compassTemplates.put(row);
  return row;
}

/**
 * Deletes a personal template (sessions made from it keep their own goals).
 *
 * @param id The template.
 * @returns When deleted.
 * Called from: features/compass/*; tests
 */
export async function deleteCompassTemplate(id: string): Promise<void> {
  await getDb().compassTemplates.delete(id);
}
