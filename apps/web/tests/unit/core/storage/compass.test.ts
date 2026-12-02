/**
 * Tests for apps/web/src/core/storage/compass.ts (ADR-0164, ADR-0168) on a fake IndexedDB: states, results,
 * documents (limits, keep and remove) and personal templates (versions); and the Compass side of the session
 * functions: Duplicate copies the setup and its documents under new ids, deleting a session removes its Compass
 * records, clearing a transcript empties the quotes, an export round-trips them, and syncing knows which belong
 * to a session (states never sync). All content is invented.
 */
import 'fake-indexeddb/auto';
import { builtInTemplate, COMPASS_LIMITS, type CompassSetup } from '@kite/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  deleteCompassTemplate,
  getCompassResults,
  getCompassState,
  latestCompassState,
  listCompassDocuments,
  listCompassResults,
  listCompassTemplates,
  saveCompassResults,
  saveCompassSetup,
  saveCompassState,
  saveCompassTemplate,
} from '@/core/storage/compass';
import { getDb } from '@/core/storage/db';
import { exportData, importData, parseExport } from '@/core/storage/exportData';
import {
  createSession,
  deleteSession,
  duplicateSession,
  getSession,
} from '@/core/storage/sessions';
import type { StoredCompassResults, StoredCompassState } from '@/core/storage/types';
import { clearTranscript } from '@/core/storage/utterances';
import { isSyncedStore, sessionIdOf } from '@/core/sync/mapping';
import { goal } from '../compass/helpers';
import { resetDb, sessionInput } from './helpers';

beforeEach(resetDb);

/** An invented setup. */
const SETUP: CompassSetup = {
  enabled: true,
  meetingType: 'sales',
  goal: 'Agree a pilot',
  goals: [goal('budget', 'Budget')],
  docIds: [],
  plannedMinutes: 30,
};

/**
 * An invented state.
 *
 * @param callId    The call.
 * @param sessionId The session.
 * @param updatedAt When it was saved.
 * @returns The state.
 */
function state(callId: string, sessionId: string, updatedAt: number): StoredCompassState {
  return {
    callId,
    sessionId,
    state: {
      callId,
      run: 1,
      lastLineId: 'u1',
      minutesUsed: 3,
      goals: [
        { id: 'budget', status: 'partial', evidence: [{ lineId: 'u1', quote: 'forty thousand' }] },
      ],
      facts: [
        {
          key: 'Budget',
          value: '40k',
          evidence: { lineId: 'u1', quote: 'forty thousand' },
          updatedAt: 1,
        },
      ],
      pointsNotMade: [],
      askNext: null,
      warning: null,
      summary: '',
      log: [],
      added: [],
      demoted: [],
      say: { pointId: 'p1', evidence: { lineId: 'u1', quote: 'forty thousand' }, shownAt: 1 },
      people: [
        {
          name: 'Sam',
          update: true,
          blocker: '',
          actions: [
            {
              text: 'Check',
              owner: '',
              due: '',
              evidence: { lineId: 'u1', quote: 'forty thousand' },
            },
          ],
        },
      ],
    },
    practice: false,
    updatedAt,
  };
}

/**
 * Invented results.
 *
 * @param callId    The call.
 * @param sessionId The session.
 * @param createdAt When they were written.
 * @returns The results.
 */
function results(callId: string, sessionId: string, createdAt = 1): StoredCompassResults {
  return {
    callId,
    sessionId,
    goals: SETUP.goals,
    results: {
      scorecard: [
        {
          goalId: 'budget',
          status: 'achieved',
          evidence: [{ lineId: 'l1', quote: 'forty thousand' }],
          note: '',
        },
      ],
      facts: [{ key: 'Budget', value: '40k', evidence: { lineId: 'l1', quote: 'forty thousand' } }],
      missing: [],
      followUps: [],
      nextSteps: [],
      summary: 'Fine',
      practice: false,
    },
    log: [],
    minutesUsed: 3,
    createdAt,
  };
}

/**
 * Stores a session with a setup, two documents, a state and results.
 *
 * @returns The session's id.
 */
async function full(): Promise<string> {
  const session = await createSession(sessionInput());
  await saveCompassSetup(
    session.id,
    SETUP,
    [],
    [
      { name: 'a.txt', text: 'Invented A' },
      { name: 'b.txt', text: 'Invented B' },
    ],
  );
  await saveCompassState(state('c1', session.id, 5));
  await saveCompassResults(results('c1', session.id));
  return session.id;
}

describe('states and results', () => {
  it('keeps one per call, and finds the newest of a session', async () => {
    await saveCompassState(state('c1', 's', 5));
    await saveCompassState(state('c2', 's', 9));
    await saveCompassState(state('c3', 'other', 99));
    expect((await getCompassState('c1'))?.updatedAt).toBe(5);
    expect((await latestCompassState('s'))?.callId).toBe('c2');
    expect(await latestCompassState('none')).toBeNull();
    await saveCompassResults(results('c1', 's', 1));
    await saveCompassResults(results('c2', 's', 2));
    expect((await listCompassResults('s')).map((row) => row.callId)).toEqual(['c2', 'c1']);
    expect(await getCompassResults('nope')).toBeNull();
  });
});

describe('saveCompassSetup', () => {
  it('adds, keeps and removes documents, and names what is left', async () => {
    const id = await full();
    const [first, second] = await listCompassDocuments(id);
    const saved = await saveCompassSetup(
      id,
      { ...SETUP, goal: 'New goal' },
      [second!.id],
      [{ name: 'c.txt', text: 'x'.repeat(COMPASS_LIMITS.documentChars + 10) }],
    );
    const left = await listCompassDocuments(id);
    expect(left.map((document) => document.name)).toEqual(['b.txt', 'c.txt']);
    expect(left.some((document) => document.id === first!.id)).toBe(false);
    expect(left[1]?.chars).toBe(COMPASS_LIMITS.documentChars);
    expect(saved.docIds).toEqual(left.map((document) => document.id));
    expect((await getSession(id))?.compass).toEqual(saved);
  });

  it('refuses a session that does not exist and more documents than the limit', async () => {
    await expect(saveCompassSetup('nope', SETUP, [], [])).rejects.toThrow('SESSION_NOT_FOUND');
    const id = (await createSession(sessionInput())).id;
    const many = Array.from({ length: COMPASS_LIMITS.documents + 3 }, (_, index) => ({
      name: `${index}.txt`,
      text: 'x',
    }));
    await saveCompassSetup(id, SETUP, [], many);
    expect(await listCompassDocuments(id)).toHaveLength(COMPASS_LIMITS.documents);
  });
});

describe('personal templates', () => {
  it('saves a new one, raises its version, and deletes it', async () => {
    const { id: _id, scope: _scope, version: _version, ...parts } = builtInTemplate('sales');
    const base = { ...parts, name: 'Mine', goal: '', playbook: '' };
    const first = await saveCompassTemplate({ ...base, goals: [], id: '' });
    expect(first).toMatchObject({ scope: 'personal', version: 1 });
    const again = await saveCompassTemplate({ ...base, goals: [], id: first.id, name: 'Mine 2' });
    expect(again).toMatchObject({ id: first.id, version: 2, name: 'Mine 2' });
    expect(await listCompassTemplates()).toHaveLength(1);
    await deleteCompassTemplate(first.id);
    expect(await listCompassTemplates()).toEqual([]);
  });
});

describe('with the session', () => {
  it('Duplicate copies the setup and its documents under new ids, and no call data', async () => {
    const id = await full();
    const copy = await duplicateSession(id);
    const own = await listCompassDocuments(copy.id);
    expect(own.map((document) => document.text)).toEqual(['Invented A', 'Invented B']);
    const originals = (await listCompassDocuments(id)).map((document) => document.id);
    expect(own.some((document) => originals.includes(document.id))).toBe(false);
    expect([...copy.compass!.docIds].sort()).toEqual(own.map((document) => document.id).sort());
    expect((await getSession(copy.id))?.compass).toEqual(copy.compass);
    expect(await listCompassResults(copy.id)).toEqual([]);
    expect(await latestCompassState(copy.id)).toBeNull();
    // Deleting the copy leaves the original's.
    await deleteSession(copy.id);
    expect(await listCompassDocuments(id)).toHaveLength(2);
  });

  it('deleting it removes its Compass records', async () => {
    const id = await full();
    await deleteSession(id);
    const db = getDb();
    expect(await db.compassDocuments.count()).toBe(0);
    expect(await db.compassStates.count()).toBe(0);
    expect(await db.compassResults.count()).toBe(0);
  });

  it('clearing the transcript empties the quotes and keeps the results', async () => {
    const id = await full();
    await clearTranscript(id);
    const row = (await getCompassResults('c1'))!;
    expect(JSON.stringify(row)).not.toContain('forty thousand');
    expect(row.results.facts[0]?.value).toBe('40k');
    expect(JSON.stringify(await getCompassState('c1'))).not.toContain('forty thousand');
    expect((await getCompassState('c1'))?.state.people[0]?.actions[0]?.text).toBe('Check');
  });
});

describe('export and sync', () => {
  it('exports everything and restores it once', async () => {
    const id = await full();
    const { scope: _scope, version: _version, ...parts } = builtInTemplate('general');
    await saveCompassTemplate({ ...parts, id: '', name: 'Mine' });
    const parsed = parseExport(JSON.stringify(await exportData()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    await resetDb();
    await importData(parsed.file);
    expect((await getSession(id))?.compass).toMatchObject({
      goal: 'Agree a pilot',
      goals: [{ id: 'budget', title: 'Budget', completedBy: 'them' }],
    });
    expect((await listCompassTemplates())[0]).toMatchObject({ mode: 'lead', name: 'Mine' });
    expect(await listCompassDocuments(id)).toHaveLength(2);
    expect((await getCompassResults('c1'))?.results.summary).toBe('Fine');
    expect((await getCompassState('c1'))?.state.run).toBe(1);
    expect(await listCompassTemplates()).toHaveLength(1);
    await importData(parsed.file);
    expect(await getDb().compassDocuments.count()).toBe(2);
  });

  it('syncs documents, results and templates, never the running states', () => {
    expect(isSyncedStore('compassStates')).toBe(false);
    expect(isSyncedStore('compassDocuments')).toBe(true);
    expect(sessionIdOf('compassResults', { sessionId: 's' })).toBe('s');
    expect(sessionIdOf('compassDocuments', { sessionId: 's' })).toBe('s');
    expect(sessionIdOf('compassTemplates', { sessionId: 's' })).toBeUndefined();
  });
});
