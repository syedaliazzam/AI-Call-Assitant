/**
 * Tests for apps/web/src/server/compass/company.ts and usage.ts (ADR-0167), against a real Postgres in memory
 * (PGlite) with the committed migrations, and against one where migration 0012 has not run:
 * - instructions and templates are versions: a save adds one, nothing is changed or deleted; the newest is in
 *   force; archiving takes a template off the list but an older version is still found;
 * - only admins may save; over-long text is refused;
 * - without the tables every read is empty and never throws, and a save says TABLES_MISSING;
 * - runs are counted per account and day in compass_usage_day only (usage_day is never touched), refused over
 *   the daily cap, and counted in memory without the table; tokens and cost add up. Invented data only.
 */
import { COMPASS_LIMITS, type AnswerUsage } from '@kite/shared';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALICE, BOB, createTestDb, type TestDb } from '../calldata/pgliteDb';

// The app's real database module needs production settings; these tests pass their own database.
vi.mock('@/server/db', () => ({ db: {} }));

const company = await import('@/server/compass/company');
const usage = await import('@/server/compass/usage');

/** An admin (Alice) and an ordinary account (Bob), both invented. */
const ADMIN = { id: ALICE, role: 'admin' };
/** An ordinary account. */
const USER = { id: BOB, role: 'user' };

/** A valid invented template. */
const TEMPLATE = {
  name: 'Harbour discovery',
  meetingType: 'sales' as const,
  goal: 'Learn what they need',
  goals: [{ id: 'need', label: 'Need', kind: 'learn' as const, priority: 0 }],
  playbook: 'Ask about the harbour.',
  plannedMinutes: 20,
};

/** Token counts of one run. */
const USAGE: AnswerUsage = {
  input_tokens: 1_000_000,
  output_tokens: 1_000_000,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 1_000_000,
};

let full: TestDb;
let empty: TestDb;

beforeAll(async () => {
  full = await createTestDb();
  empty = await createTestDb();
  // As production before the developer runs migration 0012.
  await empty.pg.exec(
    'DROP TABLE compass_instructions; DROP TABLE compass_templates; DROP TABLE compass_usage_day;',
  );
}, 120_000);

beforeEach(async () => {
  await full.pg.exec(
    'DELETE FROM compass_instructions; DELETE FROM compass_templates; DELETE FROM compass_usage_day;',
  );
  company.resetCompanyCache();
  usage.resetCompassUsage();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('company instructions', () => {
  it('keeps every version, with the newest in force', async () => {
    expect(await company.getCompanyInstructions(full.db)).toBe('');
    company.resetCompanyCache();
    await company.saveCompanyInstructions(ADMIN, 'First.', 'a', full.db, new Date(1_000));
    await company.saveCompanyInstructions(ADMIN, 'Second.', '', full.db, new Date(2_000));
    expect(await company.getCompanyInstructions(full.db)).toBe('Second.');
    const versions = await company.listInstructionVersions(full.db);
    expect(versions.map((version) => [version.text, version.note])).toEqual([
      ['Second.', null],
      ['First.', 'a'],
    ]);
  });

  it('refuses a non-admin and over-long text', async () => {
    await expect(company.saveCompanyInstructions(USER, 'x', '', full.db)).rejects.toThrow(
      'FORBIDDEN',
    );
    await expect(
      company.saveCompanyInstructions(
        ADMIN,
        'x'.repeat(COMPASS_LIMITS.companyInstructions + 1),
        '',
        full.db,
      ),
    ).rejects.toThrow('TOO_LONG');
  });
});

describe('company templates', () => {
  it('saves versions, lists the newest, and archives without deleting', async () => {
    const first = await company.saveCompanyTemplate(ADMIN, TEMPLATE, full.db);
    expect(first.version).toBe(1);
    const second = await company.saveCompanyTemplate(
      ADMIN,
      { ...TEMPLATE, id: first.id, name: 'Harbour discovery 2' },
      full.db,
    );
    expect(second).toEqual({ id: first.id, version: 2 });
    const list = await company.listCompanyTemplates(full.db);
    expect(list).toMatchObject([{ id: first.id, version: 2, name: 'Harbour discovery 2' }]);
    expect((await company.companyTemplate(first.id, 1, full.db))?.name).toBe('Harbour discovery');
    await company.archiveCompanyTemplate(ADMIN, first.id, full.db);
    expect(await company.listCompanyTemplates(full.db)).toEqual([]);
    expect((await company.companyTemplate(first.id, 2, full.db))?.goal).toBe(TEMPLATE.goal);
  });

  it('refuses a non-admin, a bad template and an unknown one', async () => {
    await expect(company.saveCompanyTemplate(USER, TEMPLATE, full.db)).rejects.toThrow('FORBIDDEN');
    await expect(
      company.saveCompanyTemplate(ADMIN, { ...TEMPLATE, name: '' }, full.db),
    ).rejects.toThrow('INVALID');
    await expect(
      company.archiveCompanyTemplate(ADMIN, `company:${crypto.randomUUID()}`, full.db),
    ).rejects.toThrow('NOT_FOUND');
    expect(await company.companyTemplate('built-in:sales', undefined, full.db)).toBeNull();
  });
});

describe('without the tables', () => {
  it('reads as empty, never throws, and a save says TABLES_MISSING', async () => {
    expect(await company.compassTablesReady(empty.db)).toBe(false);
    expect(await company.getCompanyInstructions(empty.db)).toBe('');
    expect(await company.listInstructionVersions(empty.db)).toEqual([]);
    expect(await company.listCompanyTemplates(empty.db)).toEqual([]);
    expect(await company.companyTemplate(`company:${crypto.randomUUID()}`, 1, empty.db)).toBeNull();
    expect(await usage.compassUsageReport(7, empty.db)).toBeNull();
    await expect(company.saveCompanyInstructions(ADMIN, 'x', '', empty.db)).rejects.toThrow(
      'TABLES_MISSING',
    );
    await expect(company.saveCompanyTemplate(ADMIN, TEMPLATE, empty.db)).rejects.toThrow(
      'TABLES_MISSING',
    );
  });

  it('counts runs in memory, up to the cap', async () => {
    let last = { allowed: true };
    for (let run = 0; run < COMPASS_LIMITS.runsPerDay; run += 1) {
      last = await usage.countCompassRun(ALICE, 'live', { insert: () => ({}) } as never);
    }
    expect(last.allowed).toBe(true);
    const over = await usage.countCompassRun(ALICE, 'live', { insert: () => ({}) } as never);
    expect(over.allowed).toBe(false);
    // Recording what a run cost never throws either.
    await expect(
      usage.recordCompassUsage(ALICE, 'gpt-5.6-luna', USAGE, empty.db),
    ).resolves.toBeUndefined();
  });
});

describe('usage', () => {
  it('counts runs per account and day in its own table only', async () => {
    const now = new Date('2026-12-02T10:00:00Z');
    await usage.countCompassRun(ALICE, 'live', full.db, now);
    await usage.countCompassRun(ALICE, 'live', full.db, now);
    await usage.countCompassRun(ALICE, 'other', full.db, now);
    await usage.countCompassRun(BOB, 'other', full.db, now);
    await usage.recordCompassUsage(ALICE, 'gpt-5.6-luna', USAGE, full.db, now);
    await usage.recordCompassUsage(ALICE, 'gpt-5.6-luna', USAGE, full.db, now);
    const report = await usage.compassUsageReport(7, full.db, now);
    const alice = report?.find((row) => row.name === ALICE);
    expect(alice).toMatchObject({ liveRuns: 2, otherRuns: 1, inputTokens: 2_000_000 });
    // 0.20 + 0.02 + 1.20 dollars per million, twice.
    expect(alice?.dollars).toBeCloseTo(2.84, 6);
    expect(report).toHaveLength(2);
    const answers = await full.pg.query<{ n: number }>('SELECT count(*)::int AS n FROM usage_day');
    expect(answers.rows[0]!.n).toBe(0);
  });

  it('refuses a run over the daily cap', async () => {
    const now = new Date('2026-12-02T10:00:00Z');
    await full.pg.query(
      'INSERT INTO compass_usage_day (user_id, day, live_runs) VALUES ($1, $2, $3)',
      [ALICE, '2026-12-02', COMPASS_LIMITS.runsPerDay],
    );
    expect(await usage.countCompassRun(ALICE, 'live', full.db, now)).toEqual({ allowed: false });
  });

  it('prices a known model and counts an unknown one as 0', () => {
    expect(usage.compassCostMicros('gpt-5.6-luna', USAGE)).toBe(1_420_000);
    expect(usage.compassCostMicros('some-other-model', USAGE)).toBe(0);
    expect(usage.isPriced('gpt-5.6-luna')).toBe(true);
  });
});
