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
const { isPriced } = await import('@/server/compass/prices');
const signals = await import('@/server/compass/signals');

/** An admin (Alice) and an ordinary account (Bob), both invented. */
const ADMIN = { id: ALICE, role: 'admin' };
/** An ordinary account. */
const USER = { id: BOB, role: 'user' };

/** A valid invented template. */
const TEMPLATE = {
  name: 'Harbour discovery',
  meetingType: 'sales' as const,
  mode: 'lead' as const,
  goal: 'Learn what they need',
  goals: [
    {
      id: 'need',
      title: 'Need',
      kind: 'learn' as const,
      doneWhen: 'They describe what they need.',
      completedBy: 'them' as const,
      questions: ['What do you need?'],
      priority: 0,
    },
  ],
  playbook: 'Ask about the harbour.',
  questionStyle: 'Short.',
  triggers: 'They ask about the harbour.',
  stages: [
    { id: 'opening' as const, title: 'Hello', until: 0.2 },
    { id: 'closing' as const, title: 'Goodbye', until: 1 },
  ],
  wrapUpCues: ['time to go'],
  closingGoalIds: ['need'],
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
    'DROP TABLE compass_instructions; DROP TABLE compass_templates; DROP TABLE compass_usage_day; DROP TABLE compass_signal;',
  );
}, 120_000);

beforeEach(async () => {
  await full.pg.exec(
    'DELETE FROM compass_instructions; DELETE FROM compass_templates; DELETE FROM compass_usage_day; DELETE FROM compass_signal;',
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

  it('keeps every part of a playbook in the first version’s columns', async () => {
    const { id } = await company.saveCompanyTemplate(ADMIN, TEMPLATE, full.db);
    const read = (await company.companyTemplate(id, 1, full.db))!;
    const { goals, ...rest } = TEMPLATE;
    expect(read).toMatchObject(rest);
    expect(read.goals[0]).toMatchObject({ ...goals[0], source: { kind: 'playbook' } });
  });

  it('has one playbook per meeting type: saving it again is its next version', async () => {
    const first = await company.saveCompanyTemplate(ADMIN, { ...TEMPLATE, forType: true }, full.db);
    const again = await company.saveCompanyTemplate(ADMIN, { ...TEMPLATE, forType: true }, full.db);
    expect(again).toEqual({ id: first.id, version: 2 });
    const extra = await company.saveCompanyTemplate(ADMIN, TEMPLATE, full.db);
    expect(extra.id).not.toBe(first.id);
    const list = await company.listCompanyTemplates(full.db);
    expect(list.filter((one) => one.forType).map((one) => one.version)).toEqual([2]);
  });

  it('still reads a template of the first version', async () => {
    await full.pg.query(
      'INSERT INTO compass_templates (template_id, version, name, meeting_type, goal, goals, playbook) VALUES ($1, 1, $2, $3, $4, $5, $6)',
      [
        crypto.randomUUID(),
        'Old',
        'technical',
        'G',
        JSON.stringify([{ id: 'risk', label: 'Risks', kind: 'learn', priority: 0 }]),
        'P',
      ],
    );
    expect(await company.listCompanyTemplates(full.db)).toMatchObject([
      { name: 'Old', meetingType: 'project', mode: 'tracker', goals: [{ title: 'Risks' }] },
    ]);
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
    expect(await signals.signalReport(empty.db)).toBeNull();
    expect(
      await signals.recordSignals(
        { playbook: 'personal', meetingType: 'sales', signals: [] },
        empty.db,
      ),
    ).toBe(true);
    expect(
      await signals.recordSignals(
        {
          playbook: 'personal',
          meetingType: 'sales',
          signals: [{ goal: 'budget', kind: 'skip', count: 1 }],
        },
        empty.db,
      ),
    ).toBe(false);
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
    // 2 + 0.20 + 12 dollars per million.
    expect(usage.compassCostMicros('gpt-5.6-terra', USAGE)).toBe(14_200_000);
    expect(isPriced('gpt-5.6-luna') && isPriced('gpt-5.6-terra')).toBe(true);
    // ADR-0200: the side chat's new Claude models are priced too.
    expect(isPriced('claude-opus-5-6') && isPriced('claude-sonnet-5-6')).toBe(true);
    expect(isPriced('some-other-model')).toBe(false);
  });
});

describe('learning signals', () => {
  it('add up per playbook goal; any other id counts as a person’s own goal, so no words are kept', async () => {
    const call = {
      playbook: 'built-in:sales',
      meetingType: 'sales' as const,
      signals: [
        { goal: 'budget', kind: 'skip' as const, count: 2 },
        { goal: '(document)', kind: 'used' as const, count: 1 },
        { goal: 'ask-dana-about-the-harbour', kind: 'tick' as const, count: 1 },
      ],
    };
    expect(await signals.recordSignals(call, full.db)).toBe(true);
    expect(await signals.recordSignals(call, full.db)).toBe(true);
    expect(await signals.signalReport(full.db)).toEqual([
      { playbook: 'built-in:sales', goal: '(document)', kind: 'used', count: 2 },
      { playbook: 'built-in:sales', goal: '(user)', kind: 'tick', count: 2 },
      { playbook: 'built-in:sales', goal: 'budget', kind: 'skip', count: 4 },
    ]);
  });
});
