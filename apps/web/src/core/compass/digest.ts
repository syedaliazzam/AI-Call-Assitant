/**
 * File: apps/web/src/core/compass/digest.ts
 * Purpose: The digest of a session's Compass documents (ADR-0164): written once by OpenAI for a set of documents
 *          (POST /api/compass/digest), kept on the session, and written again only when they change. In an
 *          interview the CV is part of it. The answers' documents summary (/api/summary) is never used for this.
 * Used by: src/features/live/useCompass.ts (when a call page with Compass opens)
 * Depends on: src/core/storage (compass, documents, sessions), ./client.ts
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md
 *
 * Text is never logged.
 */
import { COMPASS_LIMITS, type CompassDocumentText } from '@kite/shared';
import { listCompassDocuments } from '../storage/compass';
import { listDocuments } from '../storage/documents';
import { getSession, updateSession } from '../storage/sessions';
import type { Session } from '../storage/types';
import { requestDigest } from './client';

/** The most characters of a CV that go into the digest. */
const MAX_CV_CHARS = 60_000;

/** What ensureCompassDigest() uses (tests replace them). */
export interface CompassDigestDeps {
  /** Asks for the digest. */
  request: typeof requestDigest;
  /** Reads the session's Compass documents. */
  compassDocuments: typeof listCompassDocuments;
  /** Reads the session's documents (only the CV is used, in interviews). */
  documents: typeof listDocuments;
  /** Reads the session as stored now. */
  session: typeof getSession;
  /** Keeps the digest on the session. */
  update: typeof updateSession;
  /** The clock (Unix ms). */
  now: () => number;
}

/** The real ones. */
const DEPS: CompassDigestDeps = {
  request: requestDigest,
  compassDocuments: listCompassDocuments,
  documents: listDocuments,
  session: getSession,
  update: updateSession,
  now: () => Date.now(),
};

/** Digests being written now, by fingerprint, so two callers never pay twice. */
const running = new Map<string, Promise<string>>();

/**
 * The SHA-256 of the documents' names and texts (hex).
 *
 * @param documents The documents, in order.
 * @returns 64 hex characters.
 * Called from: ensureCompassDigest(); tests
 */
export async function compassFingerprint(
  documents: readonly CompassDocumentText[],
): Promise<string> {
  const json = JSON.stringify(documents.map(({ name, text }) => [name, text]));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The documents the digest covers: the session's Compass documents, and in an interview (as the candidate) the CV.
 *
 * @param session The session.
 * @param deps    What it uses.
 * @returns The documents.
 * Called from: ensureCompassDigest()
 */
async function digestedDocuments(
  session: Session,
  deps: CompassDigestDeps,
): Promise<CompassDocumentText[]> {
  const own = (await deps.compassDocuments(session.id))
    .slice(0, COMPASS_LIMITS.documents)
    .map(({ name, text }) => ({ name, text }));
  if (session.compass?.meetingType !== 'interview-candidate') return own;
  const cv = (await deps.documents(session.id)).find((document) => document.kind === 'resume');
  return cv
    ? [{ name: cv.name, text: cv.text.slice(0, MAX_CV_CHARS), kind: 'resume' as const }, ...own]
    : own;
}

/**
 * The digest of a session's Compass documents, written when there is none for these documents yet.
 *
 * @param session The session.
 * @param deps    What it uses (tests replace parts).
 * @returns The digest ('' when there is nothing to digest, or it could not be written). Never rejects.
 * Called from: features/live/useCompass.ts; tests
 */
export async function ensureCompassDigest(
  session: Session,
  deps: Partial<CompassDigestDeps> = {},
): Promise<string> {
  const used = { ...DEPS, ...deps };
  try {
    const documents = await digestedDocuments(session, used);
    if (documents.length === 0) return '';
    const fingerprint = await compassFingerprint(documents);
    const stored = (await used.session(session.id))?.compassDigest;
    if (stored?.fingerprint === fingerprint) return stored.text;
    const before = running.get(fingerprint);
    if (before) return await before;
    const write = (async () => {
      const reply = await used.request({
        documents,
        meetingType: session.compass?.meetingType ?? 'general',
      });
      if (!reply.ok) return '';
      await used.update(session.id, {
        compassDigest: { fingerprint, text: reply.data.digest, createdAt: used.now() },
      });
      return reply.data.digest;
    })().finally(() => running.delete(fingerprint));
    running.set(fingerprint, write);
    return await write;
  } catch {
    return '';
  }
}
