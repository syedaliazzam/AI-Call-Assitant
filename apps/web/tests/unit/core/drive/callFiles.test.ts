/**
 * Tests for apps/web/src/core/drive/callFiles.ts, queue.ts and reasons.ts (ADR-0072):
 * - a call's slice keeps only its own lines and answers; the notes PDF has the summary, questions, next
 *   steps and unclear parts but not the proposed lessons; with "Save transcript" off only notes are made;
 *   ADR-0121: notes cut off at the length limit end with the "stop early" line;
 * - ADR-0080: both builders make only the transcript PDF and the notes PDF (no transcript TXT);
 * - a call is queued only when the account saves to Drive (and, offline, when it did last time);
 * - a live call is seen through the call lock;
 * - the reason words, and which need Settings.
 * All values are invented.
 */
import 'fake-indexeddb/auto';
import type { CallNotes, CompassGoal, DriveStatusResponse } from '@kite/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCallFiles,
  buildCallViewFiles,
  callSlice,
  notesParagraphs,
} from '@/core/drive/callFiles';
import { callIsLive, driveSavesNow, savesToDrive } from '@/core/drive/queue';
import { driveReasonNeedsSettings, driveReasonText } from '@/core/drive/reasons';
import { CALL_LOCK_NAME } from '@/core/live/callLock';
import { NOTES_CUT_OFF_TEXT } from '@/core/notes/cutOff';
import { saveNotes } from '@/core/storage/notes';
import { saveUtterance } from '@/core/storage/utterances';
import type {
  Session,
  StoredAnswer,
  StoredCompassResults,
  StoredUtterance,
} from '@/core/storage/types';
import { resetDb } from '../storage/helpers';

beforeEach(resetDb);

/** Invented notes. */
const NOTES: CallNotes = {
  summary: ['Discussed the plan'],
  questions: [{ question: 'Start date?', at: 65, answered: 'yes', rating: null }],
  nextSteps: [{ step: 'Send the offer', owner: 'Sam' }],
  unclear: [{ from: 120, to: 130, reason: 'crosstalk' }],
  lessons: [{ text: 'A PRIVATE LESSON', evidence: 'x' }],
};

describe('ADR-0168: Compass results in the notes PDF', () => {
  /** Invented results. */
  const COMPASS = {
    callId: 'c1',
    sessionId: 's1',
    // As the first version saved them: still read.
    goals: [
      { id: 'b', label: 'Budget range', kind: 'learn', priority: 0 },
    ] as unknown as CompassGoal[],
    results: {
      scorecard: [{ goalId: 'b', status: 'achieved', evidence: [], note: '' }],
      facts: [],
      missing: [],
      followUps: [],
      nextSteps: [],
      summary: 'Short call.',
      practice: false,
    },
    log: [],
    minutesUsed: 4,
    createdAt: 1,
  } as StoredCompassResults;

  /**
   * The text of the only file.
   *
   * @param call The call's notes and results.
   * @returns Its kinds and the PDF's bytes as text.
   */
  async function files(call: Parameters<typeof buildCallViewFiles>[1]) {
    const session = { id: 's1', type: 'regular', saveTranscript: false } as Session;
    const made = await buildCallViewFiles(session, call, 'Acme', null);
    return { kinds: made.map((file) => file.kind), text: (await made[0]?.blob.text()) ?? '' };
  }

  it('follow the notes in the same file', async () => {
    const { kinds, text } = await files({
      lines: [],
      answers: [],
      notes: { notes: NOTES, callStartedAt: 1, createdAt: 2 },
      compass: COMPASS,
    });
    expect(kinds).toEqual(['notes-pdf']);
    expect(text.indexOf('Discussed the plan')).toBeGreaterThan(0);
    expect(text.indexOf('Compass results')).toBeGreaterThan(text.indexOf('Discussed the plan'));
    expect(text).toContain('Achieved: Budget range');
  });

  it('make the file on their own, and nothing changes without them', async () => {
    const alone = await files({ lines: [], answers: [], notes: null, compass: COMPASS });
    expect(alone.kinds).toEqual(['notes-pdf']);
    expect(alone.text).toContain('Compass results');
    const none = await files({ lines: [], answers: [], notes: null, compass: null });
    expect(none.kinds).toEqual([]);
  });
});

describe('call files', () => {
  it('slices one call out of the session', () => {
    const line = (tStart: number) => ({ id: String(tStart), tStart }) as StoredUtterance;
    const answer = (createdAt: number, callStartedAt?: number) =>
      ({ id: String(createdAt), createdAt, callStartedAt }) as StoredAnswer;
    const slice = callSlice(
      [line(500), line(10_000), line(999_999_999)],
      [answer(10_500, 10_000), answer(10_600, 1), answer(10_700)],
      { startedAt: 10_000, endedAt: 20_000 },
    );
    expect(slice.lines.map((l) => l.tStart)).toEqual([10_000]);
    expect(slice.answers.map((a) => a.createdAt)).toEqual([10_500, 10_700]);
  });

  it('writes the notes without the proposed lessons', () => {
    const text = notesParagraphs('Acme', NOTES).map((line) => line.text);
    expect(text).toContain('- Discussed the plan');
    expect(text).toContain('- 1:05  Start date? (answered)');
    expect(text).toContain('- Send the offer (Sam)');
    expect(text).toContain('- 2:00–2:10: crosstalk');
    expect(text.join('\n')).not.toContain('A PRIVATE LESSON');
    // ADR-0121: complete notes say nothing about stopping early.
    expect(text).not.toContain(NOTES_CUT_OFF_TEXT);
  });

  it('ADR-0121: notes cut off at the length limit end with the "stop early" line', () => {
    const text = notesParagraphs('Acme', { ...NOTES, cutOff: true }).map((line) => line.text);
    expect(text.at(-1)).toBe(NOTES_CUT_OFF_TEXT);
  });

  it('makes only the notes when "Save transcript" is off, and nothing for another call', async () => {
    await saveNotes({ sessionId: 's1', notes: NOTES, callStartedAt: 1_000, createdAt: 2_000 });
    const session = {
      id: 's1',
      saveTranscript: false,
      company: 'Acme',
      preferences: { keyTerms: '' },
    } as unknown as Session;
    const files = await buildCallFiles(session, { startedAt: 1_000, endedAt: 1_500 }, 'Acme', null);
    expect(files.map((file) => file.kind)).toEqual(['notes-pdf']);
    expect(
      await buildCallFiles(session, { startedAt: 9_000, endedAt: 9_500 }, 'Acme', null),
    ).toEqual([]);
  });

  it('ADR-0080: both builders make exactly the transcript PDF and the notes PDF (no TXT)', async () => {
    const session = {
      id: 's1',
      saveTranscript: true,
      company: 'Acme',
      role: 'Analyst',
      preferences: { keyTerms: '' },
    } as unknown as Session;
    const line: StoredUtterance = {
      id: 'l1',
      sessionId: 's1',
      speaker: 'them',
      text: 'Hello there',
      tStart: 1_100,
      tEnd: 1_200,
    };
    await saveUtterance(line);
    await saveNotes({ sessionId: 's1', notes: NOTES, callStartedAt: 1_000, createdAt: 2_000 });
    const perSession = await buildCallFiles(
      session,
      { startedAt: 1_000, endedAt: 1_500 },
      'Acme',
      null,
    );
    expect(perSession.map((file) => file.kind)).toEqual(['transcript-pdf', 'notes-pdf']);
    const perCall = await buildCallViewFiles(
      session,
      {
        lines: [line],
        answers: [],
        notes: { notes: NOTES, callStartedAt: 1_000, createdAt: 2_000 },
      },
      'Acme',
      null,
    );
    expect(perCall.map((file) => file.kind)).toEqual(['transcript-pdf', 'notes-pdf']);
    expect(perCall.every((file) => file.blob.type === 'application/pdf')).toBe(true);
  });
});

describe('driveSavesNow', () => {
  const status = (changes: Partial<DriveStatusResponse>): DriveStatusResponse => ({
    configured: true,
    status: 'connected',
    folder: null,
    admin: false,
    account: null,
    saveEnabled: true,
    email: { configured: false, enabled: true, alsoNotify: [] },
    ...changes,
  });

  it('says yes only when the account saves to Drive; offline, the last answer decides', async () => {
    expect(savesToDrive(status({}))).toBe(true);
    expect(savesToDrive(status({ status: 'reconnect' }))).toBe(true);
    expect(savesToDrive(status({ saveEnabled: false }))).toBe(false);
    expect(savesToDrive(status({ status: 'not-connected' }))).toBe(false);
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    });
    vi.stubGlobal('fetch', async () => Response.json(status({ status: 'not-connected' })));
    expect(await driveSavesNow()).toBe(false);
    vi.stubGlobal('fetch', async () => Response.json(status({})));
    expect(await driveSavesNow()).toBe(true);
    // Offline: the answer remembered last time.
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    expect(await driveSavesNow()).toBe(true);
  });
});

describe('callIsLive', () => {
  it('reads the call lock', async () => {
    vi.stubGlobal('navigator', {
      locks: { query: async () => ({ held: [{ name: CALL_LOCK_NAME }] }) },
    });
    expect(await callIsLive()).toBe(true);
    vi.stubGlobal('navigator', { locks: { query: async () => ({ held: [] }) } });
    expect(await callIsLive()).toBe(false);
  });
});

describe('reasons', () => {
  it('has words for every code and says which need Settings', () => {
    // ADR-0074: an admin reconnects the company account.
    expect(driveReasonText('reconnect')).toMatch(/admin to reconnect/);
    expect(driveReasonText('update-desktop')).toMatch(/Update Paramount AI/);
    expect(driveReasonNeedsSettings('update-desktop')).toBe(false);
    expect(driveReasonText('unknown-code')).toMatch(/Retry/);
    expect(driveReasonNeedsSettings('no-folder')).toBe(true);
    expect(driveReasonNeedsSettings('network')).toBe(false);
  });
});
