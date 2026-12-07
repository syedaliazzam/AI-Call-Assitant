/**
 * Tests apps/web/src/server/compass/coach.ts (ADR-0182, C-09) against a real Postgres in memory (PGlite) with the
 * committed migrations (0014 adds compass_coach_instruction), and against one where 0014 has not run:
 * - with no coach row the built-in default is in force, even when old company instructions exist (nothing copied);
 * - every save is a new version and the newest is in force; Reset saves the default as a new version;
 * - coach and company instructions are independent both ways;
 * - the 60 s cache; admins only; over-long or blank text refused;
 * - without the table every read gives the default or nothing, never throws, and a save says TABLES_MISSING.
 * Invented data only.
 */
import { COMPASS_LIMITS, DEFAULT_COMPASS_CHAT_INSTRUCTION } from '@kite/shared';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALICE, BOB, createTestDb, type TestDb } from '../calldata/pgliteDb';

// The app's real database module needs production settings; these tests pass their own database.
vi.mock('@/server/db', () => ({ db: {} }));

const coach = await import('@/server/compass/coach');
const company = await import('@/server/compass/company');

/** An admin (Alice) and an ordinary account (Bob), both invented. */
const ADMIN = { id: ALICE, role: 'admin' };
/** An ordinary account. */
const USER = { id: BOB, role: 'user' };

let full: TestDb;
let missing: TestDb;

beforeAll(async () => {
  full = await createTestDb();
  missing = await createTestDb();
  // As production before the developer runs migration 0014.
  await missing.pg.exec('DROP TABLE compass_coach_instruction;');
}, 120_000);

beforeEach(async () => {
  await full.pg.exec('DELETE FROM compass_coach_instruction; DELETE FROM compass_instructions;');
  coach.resetCoachCache();
  company.resetCompanyCache();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('the coach instruction in force', () => {
  it('is the built-in default when none is saved, even with an old company instruction stored', async () => {
    await company.saveCompanyInstructions(ADMIN, 'Old v2 company rule.', '', full.db);
    expect(await coach.getCoachInstruction(full.db)).toBe(DEFAULT_COMPASS_CHAT_INSTRUCTION);
    // Nothing was copied into the coach table.
    expect(await coach.listCoachInstructionVersions(full.db)).toEqual([]);
  });

  it('is the newest saved version; every save is kept', async () => {
    await coach.saveCoachInstruction(ADMIN, 'First.', 'a', full.db, new Date(1_000));
    await coach.saveCoachInstruction(ADMIN, ' Second.\r\n', '', full.db, new Date(2_000));
    expect(await coach.getCoachInstruction(full.db)).toBe('Second.');
    const versions = await coach.listCoachInstructionVersions(full.db);
    expect(versions.map((version) => [version.text, version.note])).toEqual([
      ['Second.', null],
      ['First.', 'a'],
    ]);
    expect(versions[0]!.authorName).not.toBeNull();
  });

  it('Reset saves the built-in default as a new version', async () => {
    await coach.saveCoachInstruction(ADMIN, 'Custom.', '', full.db, new Date(1_000));
    await coach.saveCoachInstruction(
      ADMIN,
      DEFAULT_COMPASS_CHAT_INSTRUCTION,
      'Reset to built-in default',
      full.db,
      new Date(2_000),
    );
    expect(await coach.getCoachInstruction(full.db)).toBe(DEFAULT_COMPASS_CHAT_INSTRUCTION);
    expect(await coach.listCoachInstructionVersions(full.db)).toHaveLength(2);
  });

  it('is kept for 60 s on this instance, and a save here applies at once', async () => {
    await coach.saveCoachInstruction(ADMIN, 'One.', '', full.db, new Date(1_000));
    expect(await coach.getCoachInstruction(full.db, 10_000)).toBe('One.');
    // Another instance's save (straight into the table) is seen only after the cache time.
    await full.pg.exec(
      `INSERT INTO compass_coach_instruction (id, text, created_at) VALUES ('x', 'Two.', now() + interval '1 day')`,
    );
    expect(await coach.getCoachInstruction(full.db, 10_000 + 59_000)).toBe('One.');
    expect(await coach.getCoachInstruction(full.db, 10_000 + 60_000)).toBe('Two.');
  });
});

describe('independence from the old company instructions', () => {
  it('saving the coach text leaves the company instructions (old Compass prompts) unchanged', async () => {
    await company.saveCompanyInstructions(ADMIN, 'Company rule.', '', full.db, new Date(1_000));
    await coach.saveCoachInstruction(ADMIN, 'Coach rule.', '', full.db, new Date(2_000));
    company.resetCompanyCache();
    expect(await company.getCompanyInstructions(full.db)).toBe('Company rule.');
    expect(await coach.getCoachInstruction(full.db)).toBe('Coach rule.');
  });

  it('a newer company instruction never replaces the coach text', async () => {
    await coach.saveCoachInstruction(ADMIN, 'Coach rule.', '', full.db, new Date(1_000));
    await company.saveCompanyInstructions(ADMIN, 'Newer company.', '', full.db, new Date(9_000));
    coach.resetCoachCache();
    expect(await coach.getCoachInstruction(full.db)).toBe('Coach rule.');
  });
});

describe('who and what may be saved', () => {
  it('admins only; over-long or blank text is refused', async () => {
    await expect(coach.saveCoachInstruction(USER, 'x', '', full.db)).rejects.toThrow('FORBIDDEN');
    await expect(
      coach.saveCoachInstruction(
        ADMIN,
        'x'.repeat(COMPASS_LIMITS.coachInstruction + 1),
        '',
        full.db,
      ),
    ).rejects.toThrow('TOO_LONG');
    await expect(coach.saveCoachInstruction(ADMIN, '  ', '', full.db)).rejects.toThrow('INVALID');
    // The full limit fits the database's own check.
    await coach.saveCoachInstruction(
      ADMIN,
      'y'.repeat(COMPASS_LIMITS.coachInstruction),
      '',
      full.db,
    );
    expect(await coach.listCoachInstructionVersions(full.db)).toHaveLength(1);
  });
});

describe('before migration 0014', () => {
  it('reads give the default or nothing, never throw; a save says TABLES_MISSING', async () => {
    expect(await coach.coachTableReady(missing.db)).toBe(false);
    expect(await coach.getCoachInstruction(missing.db)).toBe(DEFAULT_COMPASS_CHAT_INSTRUCTION);
    expect(await coach.listCoachInstructionVersions(missing.db)).toEqual([]);
    await expect(coach.saveCoachInstruction(ADMIN, 'x', '', missing.db)).rejects.toThrow(
      'TABLES_MISSING',
    );
    expect(await coach.coachTableReady(full.db)).toBe(true);
  });
});
