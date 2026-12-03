/**
 * File: apps/web/src/core/storage/sessions.ts
 * Purpose: Create, read, list (search and type filter), update and delete call sessions on
 *          this device, and work out the status the dashboard shows (a 'live' session with no
 *          activity for 12 hours is shown as 'ended').
 * Used by: the dashboard, the Create/Edit session wizard and the live screen (Day 3 Stages 3–4; ADR-0094:
 *          the model and answer preferences changed during a call)
 * Depends on: src/core/storage/db.ts, src/core/storage/types.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §7.4, §8.1; day-03-sessions.md
 *               Stage 1
 *
 * Session text (company, role, description, instructions, key terms) is the user's content and
 * is never logged.
 */
import { liveQuery } from 'dexie';
import { getDb } from './db';
import type {
  LibraryKind,
  Session,
  SessionPreferences,
  SessionStatus,
  SessionType,
  StoredDocument,
} from './types';
import { joinDocumentParts, rowIdsOf, splitDocumentText } from '../documents/parts';

/**
 * How long a 'live' session may go without activity before the dashboard shows it as 'ended':
 * 12 hours. A crash, a closed window or a lost connection never runs the "end call" step, so
 * without this a session would stay "live" forever. 12 hours is longer than any real call.
 */
export const STALE_LIVE_MS = 12 * 60 * 60 * 1000;

/** What createSession() needs: everything the wizard collects. */
export type NewSessionInput = Omit<Session, 'id' | 'createdAt' | 'status' | 'lastActiveAt'>;

/** Fields updateSession() may change (the id and creation time never change). */
export type SessionChanges = Partial<Omit<Session, 'id' | 'createdAt'>>;

/** Filters for listSessions(). */
export interface SessionFilter {
  /**
   * Text to look for in company and role, ignoring case and surrounding spaces (undefined or
   * '' = no search).
   */
  search?: string;
  /** Only sessions of this type (undefined = all types). */
  type?: SessionType;
}

/** How many rows deleteSession() removed besides the session itself. */
export interface DeletedSessionData {
  /** Documents removed. */
  documents: number;
  /** Saved transcript lines removed. */
  utterances: number;
  /** Answers removed. */
  answers: number;
  /** Notes removed (0 or 1). */
  notes: number;
  /**
   * Rejected lesson decisions removed (Day 5 Stage 7). Approved lessons from the session stay:
   * they are the user's preferences now, managed in Settings.
   */
  rejectedLessons: number;
  /** Question banks removed (0 or 1). */
  questionBanks: number;
}

/**
 * Creates and stores a new session (status 'not-started').
 *
 * @param input Everything the wizard collected.
 * @param now   Creation time in Unix ms (tests pass a fixed time).
 * @returns The stored session, with its new id.
 * Called from: the Create session wizard (Day 3 Stage 3); tests
 */
export async function createSession(input: NewSessionInput, now = Date.now()): Promise<Session> {
  const session: Session = {
    ...input,
    id: crypto.randomUUID(),
    createdAt: now,
    status: 'not-started',
    lastActiveAt: null,
  };
  await getDb().sessions.add(session);
  return session;
}

/**
 * Reads one session.
 *
 * @param id The session id.
 * @returns The session, or null when there is none with this id (deleted, or created in another
 *          browser or in the desktop app, which have their own data).
 * Called from: the live screen and the Edit wizard (Day 3 Stages 3–4); tests
 */
export async function getSession(id: string): Promise<Session | null> {
  return (await getDb().sessions.get(id)) ?? null;
}

/**
 * Lists sessions, newest first, optionally filtered by type and a search text.
 * The search runs in memory over the (few) sessions of one person; no text index is needed.
 *
 * @param filter Optional search text and type.
 * @returns The matching sessions, newest first.
 * Called from: the dashboard (Day 3 Stage 3); tests
 */
export async function listSessions(filter: SessionFilter = {}): Promise<Session[]> {
  const rows = await getDb().sessions.toArray();
  return filterSessions(rows, filter).sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Keeps a list of this device's sessions up to date (v1.1.0, the home panel). Dexie reports a change
 * made in any window of this browser profile, so a session created in the main window shows at once.
 *
 * @param onSessions Called with the sessions, newest first, now and after every change.
 * @param onError    Called when they cannot be read.
 * @returns A function that stops watching.
 * Called from: HomePanel.tsx; tests
 */
export function watchSessions(
  onSessions: (sessions: Session[]) => void,
  onError: () => void,
): () => void {
  const subscription = liveQuery(() => listSessions()).subscribe({
    next: onSessions,
    error: onError,
  });
  return () => subscription.unsubscribe();
}

/**
 * Picks the sessions that match a type and a search text.
 *
 * @param sessions The sessions.
 * @param filter   Optional search text and type.
 * @returns The matching sessions, in the same order.
 * Called from: listSessions(); the dashboard; tests
 */
export function filterSessions(sessions: readonly Session[], filter: SessionFilter): Session[] {
  const search = filter.search?.trim().toLowerCase() ?? '';
  return sessions.filter(
    (session) =>
      (!filter.type || session.type === filter.type) &&
      (search === '' ||
        [session.company, session.role].some((field) => field.toLowerCase().includes(search))),
  );
}

/**
 * Changes some fields of a session.
 *
 * @param id      The session id.
 * @param changes The fields to change.
 * @returns The session after the change.
 * @throws Error('SESSION_NOT_FOUND') when there is no session with this id.
 * Called from: the Edit wizard (Stage 3), the live screen (Stage 4); markSessionActive(); tests
 */
export async function updateSession(id: string, changes: SessionChanges): Promise<Session> {
  const db = getDb();
  return db.transaction('rw', db.sessions, async () => {
    const current = await db.sessions.get(id);
    if (!current) throw new Error('SESSION_NOT_FOUND');
    // A domain belongs to the name it was picked with: a new name must not keep the old logo.
    const renamed =
      changes.company !== undefined &&
      changes.company !== current.company &&
      changes.companyDomain === undefined;
    const { companyDomain: _kept, ...withoutDomain } = current;
    const next: Session = {
      ...(renamed ? withoutDomain : current),
      ...changes,
      id: current.id,
      createdAt: current.createdAt,
    };
    // ADR-0129: a field changed to undefined is removed (Rename clears a copy's name), not stored as undefined.
    for (const [field, value] of Object.entries(changes)) {
      if (value === undefined) delete (next as unknown as Record<string, unknown>)[field];
    }
    await db.sessions.put(next);
    return next;
  });
}

/**
 * Changes some of a session's preferences, keeping the others as they are stored now (ADR-0094). Read
 * and written in one transaction, so two changes made during a call (the model from the overlay, the
 * answer preferences) never put back each other's old value, as spreading a preferences object read
 * when the call started would.
 *
 * @param id      The session id.
 * @param changes The preferences to change (for example { model: 'smart' }).
 * @returns The session after the change.
 * @throws Error('SESSION_NOT_FOUND') when there is no session with this id.
 * Called from: LiveAnswers.tsx (the overlay's model and answer-preference changes); tests
 */
export async function updateSessionPreferences(
  id: string,
  changes: Partial<SessionPreferences>,
): Promise<Session> {
  const db = getDb();
  return db.transaction('rw', db.sessions, async () => {
    const current = await db.sessions.get(id);
    if (!current) throw new Error('SESSION_NOT_FOUND');
    const next: Session = { ...current, preferences: { ...current.preferences, ...changes } };
    await db.sessions.put(next);
    return next;
  });
}

/**
 * Records that a session's call is running now: status 'live' and lastActiveAt = now.
 *
 * @param id  The session id.
 * @param now Current time in Unix ms.
 * @returns The updated session.
 * @throws Error('SESSION_NOT_FOUND') when there is no session with this id.
 * Called from: the live screen on Connect and while the call runs (Day 3 Stage 4); tests
 */
export async function markSessionActive(id: string, now = Date.now()): Promise<Session> {
  return updateSession(id, { status: 'live', lastActiveAt: now });
}

/**
 * The status to show for a session. A 'live' session whose last activity (or creation, if it
 * never connected) is more than STALE_LIVE_MS ago is shown as 'ended': the call cannot still be
 * running, its window was probably closed or crashed. The stored status is not changed.
 *
 * @param session The session.
 * @param now     Current time in Unix ms.
 * @returns The status for display.
 * Called from: the dashboard's session cards (Day 3 Stage 3); tests
 */
export function shownStatus(session: Session, now = Date.now()): SessionStatus {
  if (session.status !== 'live') return session.status;
  const lastActive = session.lastActiveAt ?? session.createdAt;
  return now - lastActive > STALE_LIVE_MS ? 'ended' : 'live';
}

/** A document to store with a session: its file name and extracted text. */
export interface DocumentText {
  /** Original file name, for example 'pricing.pdf'. */
  name: string;
  /** The extracted plain text. */
  text: string;
  /** 'resume' for the session's resume; absent or 'document' otherwise. */
  kind?: LibraryKind;
  /** The library item this is a copy of, if any. */
  sourceId?: string;
}

/**
 * The stored row for a session's document. Its text is a copy, so it stays when the library item
 * it came from is deleted.
 *
 * @param document  The document's name, text and where it came from.
 * @param sessionId The session.
 * @param addedAt   Time added, in Unix ms.
 * @returns The row.
 * Called from: createSessionWithDocuments(), updateSessionWithDocuments()
 */
function documentRows(
  document: DocumentText,
  sessionId: string,
  addedAt: number,
): StoredDocument[] {
  // 1.5.1 (ADR-0069): a document longer than one row holds is stored as parts (core/documents/parts.ts).
  const texts = splitDocumentText(document.text);
  const group = crypto.randomUUID();
  return texts.map((text, index) => ({
    id: index === 0 ? group : crypto.randomUUID(),
    sessionId,
    name: document.name,
    text,
    chars: text.length,
    addedAt,
    ...(document.kind ? { kind: document.kind } : {}),
    ...(document.sourceId ? { sourceId: document.sourceId } : {}),
    ...(texts.length > 1 ? { part: { group, index, count: texts.length } } : {}),
  }));
}

/**
 * Creates a session together with its documents in one transaction: either everything is
 * stored or nothing is (a half-created session would show up on the dashboard without its
 * documents).
 *
 * @param input     Everything the wizard collected.
 * @param documents The documents' names and extracted texts, in the order added.
 * @param now       Creation time in Unix ms (tests pass a fixed time).
 * @returns The stored session.
 * Called from: the Create session wizard (Day 3 Stage 3); tests
 */
export async function createSessionWithDocuments(
  input: NewSessionInput,
  documents: readonly DocumentText[],
  now = Date.now(),
): Promise<Session> {
  const db = getDb();
  return db.transaction('rw', db.sessions, db.documents, async () => {
    const session = await createSession(input, now);
    // One millisecond apart, so the documents keep the order they were added in.
    await db.documents.bulkAdd(
      documents.flatMap((document, i) => documentRows(document, session.id, now + i)),
    );
    return session;
  });
}

/**
 * Saves the Edit wizard's changes in one transaction: the session's fields, new documents and
 * removed documents.
 *
 * @param id        The session id.
 * @param changes   Fields to change.
 * @param add       Documents added in the wizard, in the order added.
 * @param removeIds Ids of the session's documents the user removed.
 * @param now       Time of the change in Unix ms (new documents' addedAt).
 * @returns The session after the change.
 * @throws Error('SESSION_NOT_FOUND') when there is no session with this id (nothing changes).
 * Called from: the Edit session wizard (Day 3 Stage 3); tests
 */
export async function updateSessionWithDocuments(
  id: string,
  changes: SessionChanges,
  add: readonly DocumentText[],
  removeIds: readonly string[],
  now = Date.now(),
): Promise<Session> {
  const db = getDb();
  return db.transaction('rw', db.sessions, db.documents, async () => {
    const session = await updateSession(id, changes);
    // Only this session's documents can be removed, whatever ids are passed in; a long document goes
    // with all its parts (1.5.1).
    const rows = await db.documents.where('sessionId').equals(id).toArray();
    const removable = removeIds.flatMap((removeId) => rowIdsOf(rows, removeId));
    await db.documents.bulkDelete(removable);
    await db.documents.bulkAdd(add.flatMap((document, i) => documentRows(document, id, now + i)));
    return session;
  });
}

/**
 * ADR-0129: what Duplicate does with each field of a session. 'copy': setup, copied as it is; 'new': the copy gets
 * its own (id, creation time, not started, no activity, its name); 'drop': left out, because it belongs to the
 * original's calls or this device (the last call's length, the hand-off time) or is worked out again from the
 * documents (their summary). Every field of Session must be listed (the `satisfies` check), so a field added later
 * cannot be copied, or left out, without a decision.
 */
export const DUPLICATE_FIELDS = {
  id: 'new',
  type: 'copy',
  company: 'copy',
  companyDomain: 'copy',
  role: 'copy',
  description: 'copy',
  preferences: 'copy',
  instructions: 'copy',
  saveTranscript: 'copy',
  autoAnswer: 'copy',
  createdAt: 'new',
  status: 'new',
  lastActiveAt: 'new',
  contactName: 'copy',
  lastCallMs: 'drop',
  handoffAt: 'drop',
  documentsSummary: 'drop',
  driveAlsoNotify: 'copy',
  name: 'new',
  // ADR-0164: the copy keeps the Compass setup and its documents (copied below); the digest describes the same text.
  compass: 'copy',
  compassDigest: 'copy',
  // ADR-0178: the saved answers came from the original's calls; a copy starts with none.
  savedAnswers: 'drop',
} as const satisfies Record<keyof Session, 'copy' | 'new' | 'drop'>;

/** The longest name a copy gets (the Rename dialog's fields hold 200 characters too). */
export const COPY_NAME_MAX = 200;

/** Options for duplicateSession(). */
export interface DuplicateOptions {
  /**
   * ADR-0129: the copy's name on its card ("Copy of Acme"; the caller words it as the card does). Absent: no
   * name, so the card shows the company or topic (a saved mock interview).
   */
  name?: string;
}

/**
 * The setup a copy takes from a session (DUPLICATE_FIELDS 'copy'), as new objects, so changing the copy's
 * preferences or Drive list never changes the original's in memory.
 *
 * @param source The session.
 * @returns Its setup fields.
 * Called from: duplicateSession(); tests
 */
export function sessionSetup(
  source: Session,
): Omit<
  NewSessionInput,
  'lastCallMs' | 'handoffAt' | 'documentsSummary' | 'name' | 'savedAnswers'
> {
  const setup: Record<string, unknown> = {};
  for (const [field, rule] of Object.entries(DUPLICATE_FIELDS)) {
    const value = source[field as keyof Session];
    if (rule === 'copy' && value !== undefined) setup[field] = structuredClone(value);
  }
  return setup as Omit<
    NewSessionInput,
    'lastCallMs' | 'handoffAt' | 'documentsSummary' | 'name' | 'savedAnswers'
  >;
}

/**
 * Copies a session so it can be used again (ADR-0129: the dashboard's, the desktop app's and the session page's
 * Duplicate; and a saved mock interview). The copy takes the setup (DUPLICATE_FIELDS: details, instructions,
 * language, model, answer style, key terms, contact name, Drive list), the documents as copied text (new rows of
 * its own: deleting either session never touches the other's), and the question bank. It starts empty: no
 * transcript, answers, notes, documents summary, calls, recordings or chats, and it has not started. All of it is
 * written in one transaction and reaches the account through sync like any new session.
 *
 * @param id      The session to copy.
 * @param now     Creation time in Unix ms (tests pass a fixed time).
 * @param options The copy's name (see DuplicateOptions).
 * @returns The new session.
 * @throws Error('SESSION_NOT_FOUND') when there is no session with this id (nothing is written).
 * Called from: features/dashboard/duplicate.ts (duplicateAsCopy), core/prepare/mockSession.ts; tests
 */
export async function duplicateSession(
  id: string,
  now = Date.now(),
  options: DuplicateOptions = {},
): Promise<Session> {
  const db = getDb();
  return db.transaction(
    'rw',
    [db.sessions, db.documents, db.questionBanks, db.compassDocuments],
    async () => {
      const source = await db.sessions.get(id);
      if (!source) throw new Error('SESSION_NOT_FOUND');
      const documents = joinDocumentParts(
        await db.documents.where('sessionId').equals(id).sortBy('addedAt'),
      );
      const name = options.name?.trim().slice(0, COPY_NAME_MAX);
      const copy = await createSession({ ...sessionSetup(source), ...(name ? { name } : {}) }, now);
      // Copied text, never the original's rows: each session owns its documents (ADR-0129). A long document is
      // split into parts again (ADR-0069), so the copy holds exactly the original's text and stays within the
      // 500,000-character limit whenever the original is (ADR-0117).
      await db.documents.bulkAdd(
        documents.flatMap((document, i) => documentRows(document, copy.id, now + i)),
      );
      const bank = await db.questionBanks.get(id);
      if (bank) {
        // The bank was written for the same setup, so the copy keeps it (and when it was written).
        await db.questionBanks.add({ ...structuredClone(bank), sessionId: copy.id });
      }
      // ADR-0164: the Compass documents are copied too, under new ids the copy's setup names.
      if (copy.compass) {
        const own = await db.compassDocuments.where('sessionId').equals(id).sortBy('addedAt');
        const ids = new Map(own.map((document) => [document.id, crypto.randomUUID()]));
        await db.compassDocuments.bulkAdd(
          own.map((document, index) => ({
            ...document,
            id: ids.get(document.id)!,
            sessionId: copy.id,
            // One millisecond apart, so the documents keep their order.
            addedAt: now + index,
          })),
        );
        copy.compass = {
          ...copy.compass,
          docIds: copy.compass.docIds.flatMap((docId) => ids.get(docId) ?? []),
        };
        await db.sessions.put(copy);
      }
      return copy;
    },
  );
}

/** How the dashboard can sort its sessions. */
export type SessionSort = 'newest' | 'oldest' | 'company';

/**
 * Sorts sessions for the dashboard.
 *
 * @param sessions The sessions.
 * @param sort     The order.
 * @returns A new, sorted list.
 * Called from: the dashboard; tests
 */
export function sortSessions(sessions: readonly Session[], sort: SessionSort): Session[] {
  return [...sessions].sort((a, b) => {
    if (sort === 'oldest') return a.createdAt - b.createdAt;
    if (sort === 'company') {
      return a.company.localeCompare(b.company, undefined, { sensitivity: 'base' });
    }
    return b.createdAt - a.createdAt;
  });
}

/**
 * Deletes a session and everything stored for it (documents, transcript lines, answers,
 * notes, its question bank, its calls and their notes and Drive uploads (ADR-0077), its recording
 * records (1.5.0, ADR-0068: the records only; the files stay in
 * the Recordings folder of the computer that made them) and its rejected lesson decisions) in one
 * transaction, so a failure part-way leaves nothing half-deleted. Approved lessons it proposed stay
 * (Settings manages them).
 *
 * @param id The session id.
 * @returns How many related rows were removed (all 0 when the session did not exist).
 * Called from: the dashboard's delete button (Day 3 Stage 3); tests
 */
export async function deleteSession(id: string): Promise<DeletedSessionData> {
  const db = getDb();
  return db.transaction(
    'rw',
    [
      db.sessions,
      db.documents,
      db.utterances,
      db.answers,
      db.notes,
      db.lessons,
      db.questionBanks,
      db.recordings,
      // ADR-0077: the session's calls, their notes and their Drive uploads on this device.
      db.calls,
      db.callNotes,
      db.driveCallJobs,
      // ADR-0164: its Compass documents, states and results.
      db.compassDocuments,
      db.compassStates,
      db.compassResults,
    ],
    async () => {
      const documents = await db.documents.where('sessionId').equals(id).delete();
      const utterances = await db.utterances.where('sessionId').equals(id).delete();
      const answers = await db.answers.where('sessionId').equals(id).delete();
      const notes = (await db.notes.get(id)) ? 1 : 0;
      await db.notes.delete(id);
      const rejectedLessons = await db.lessons
        .where('sourceSessionId')
        .equals(id)
        .filter((lesson) => lesson.status === 'rejected')
        .delete();
      const questionBanks = (await db.questionBanks.get(id)) ? 1 : 0;
      await db.questionBanks.delete(id);
      await db.recordings.where('sessionId').equals(id).delete();
      await db.calls.where('sessionId').equals(id).delete();
      await db.callNotes.where('sessionId').equals(id).delete();
      await db.driveCallJobs.where('sessionId').equals(id).delete();
      await db.compassDocuments.where('sessionId').equals(id).delete();
      await db.compassStates.where('sessionId').equals(id).delete();
      await db.compassResults.where('sessionId').equals(id).delete();
      await db.sessions.delete(id);
      return { documents, utterances, answers, notes, rejectedLessons, questionBanks };
    },
  );
}
