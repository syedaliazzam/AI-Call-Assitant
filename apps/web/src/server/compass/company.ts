/**
 * File: apps/web/src/server/compass/company.ts
 * Purpose: The company's Compass instructions and templates (ADR-0167), kept in the accounts database as
 *          versions that never change: the instructions in force and their history, the newest version of
 *          each template, and saving or archiving (admins only; each a new version). Compass works without
 *          these tables: until migration 0012 runs, every read is empty and a save says TABLES_MISSING.
 * Used by: src/server/compass/prompt.ts, app/api/compass/templates/route.ts, app/(app)/admin/compass/*
 * Depends on: drizzle-orm, src/server/db.ts, src/server/schema.ts (compassInstructions, compassTemplates, user),
 *             src/server/calldata/store.ts (the database type), zod, @kite/shared
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md; ADR-0050 (additive migrations)
 *
 * Logs carry an error's name only: never the text, an id or a person.
 */
import 'server-only';
import {
  COMPASS_LIMITS,
  COMPASS_MODES,
  COMPASS_STAGE_IDS,
  MEETING_TYPES,
  normaliseTemplate,
  type CompassTemplate,
  type MeetingType,
} from '@kite/shared';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { CallDataDb } from '../calldata/store';
import { db as appDb } from '../db';
import { compassInstructions, compassTemplates, user } from '../schema';

/** The app's Neon client has the common Drizzle Postgres shape (PGlite in tests). */
const APP_DB = appDb as unknown as CallDataDb;

/** How long the instructions in force and the templates are kept in memory, ms. */
export const COMPANY_CACHE_MS = 60_000;

/** How many versions of the instructions the admin page lists. */
export const INSTRUCTIONS_HISTORY = 30;

/** The longest note on a version of the instructions, in characters. */
export const INSTRUCTIONS_NOTE_CHARS = 200;

/** Who is asking, for the admin-only functions. */
export interface CompassCaller {
  /** The account's id. */
  id: string;
  /** Only 'admin' may change anything. */
  role?: string | null;
}

/** A save that could not be made because migration 0012 has not run. */
export class CompassTablesMissingError extends Error {
  /** Builds the error (its message is the code). */
  constructor() {
    super('TABLES_MISSING');
    this.name = 'CompassTablesMissingError';
  }
}

/** The instructions read last, and when (per server instance). */
let instructionsCache: { at: number; text: string } | null = null;

/** The templates read last, and when. */
let templatesCache: { at: number; list: CompassTemplate[] } | null = null;

/** True once the "could not be read" warning was written (one line per server instance). */
let warned = false;

/**
 * Whether a database error means a table does not exist yet (Postgres 42P01), also inside Drizzle's wrapper.
 *
 * @param error What was thrown.
 * @returns True for a missing table.
 * Called from: the functions here, src/server/compass/usage.ts; tests
 */
export function isMissingTable(error: unknown): boolean {
  const codeOf = (value: unknown) => (value as { code?: unknown } | null | undefined)?.code;
  return codeOf(error) === '42P01' || codeOf((error as { cause?: unknown })?.cause) === '42P01';
}

/**
 * Notes, once, that the tables could not be read (their names and an error name only).
 *
 * @param error What was thrown.
 * Called from: the reads below
 */
function warnOnce(error: unknown): void {
  if (warned) return;
  warned = true;
  console.warn('compass: company tables not read', {
    missing: isMissingTable(error),
    reason: error instanceof Error ? error.name : 'unknown',
  });
}

/**
 * Throws unless the caller is an admin.
 *
 * @param caller Who is asking.
 * @throws Error('FORBIDDEN').
 * Called from: the save functions
 */
function assertAdmin(caller: CompassCaller): void {
  if (caller.role !== 'admin') throw new Error('FORBIDDEN');
}

/**
 * Runs a write, turning a missing table into CompassTablesMissingError.
 *
 * @param write The write.
 * @returns Its result.
 * @throws CompassTablesMissingError, or the database's error.
 * Called from: the save functions
 */
async function writing<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isMissingTable(error)) throw new CompassTablesMissingError();
    throw error;
  }
}

/**
 * Whether the Compass tables exist (the admin page shows the migration notice when not).
 *
 * @param database The database (tests pass PGlite).
 * @returns True when they can be read.
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export async function compassTablesReady(database: CallDataDb = APP_DB): Promise<boolean> {
  try {
    await database.select({ id: compassInstructions.id }).from(compassInstructions).limit(1);
    return true;
  } catch (error) {
    warnOnce(error);
    return false;
  }
}

/**
 * The company's Compass instructions in force ('' when none, or when the table cannot be read).
 *
 * @param database The database (tests pass PGlite).
 * @param now      Clock in ms.
 * @returns The text.
 * Called from: src/server/compass/prompt.ts (through the routes); tests
 */
export async function getCompanyInstructions(
  database: CallDataDb = APP_DB,
  now: number = Date.now(),
): Promise<string> {
  if (instructionsCache && now - instructionsCache.at < COMPANY_CACHE_MS) {
    return instructionsCache.text;
  }
  try {
    const rows = await database
      .select({ text: compassInstructions.text })
      .from(compassInstructions)
      .orderBy(desc(compassInstructions.createdAt))
      .limit(1);
    instructionsCache = { at: now, text: rows[0]?.text ?? '' };
  } catch (error) {
    warnOnce(error);
    // Kept for a while too, so a run never waits for a table that is not there.
    instructionsCache = { at: now, text: instructionsCache?.text ?? '' };
  }
  return instructionsCache.text;
}

/** One version of the instructions, as the admin page lists it. */
export interface CompassInstructionsVersion {
  /** Its id. */
  id: string;
  /** The text. */
  text: string;
  /** The admin's note, or null. */
  note: string | null;
  /** The author's display name, or null when that account was deleted. */
  authorName: string | null;
  /** When it was saved (ISO 8601). */
  createdAt: string;
}

/**
 * The instructions' versions, newest first.
 *
 * @param database The database (tests pass PGlite).
 * @returns At most INSTRUCTIONS_HISTORY versions (none when the table cannot be read).
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export async function listInstructionVersions(
  database: CallDataDb = APP_DB,
): Promise<CompassInstructionsVersion[]> {
  try {
    const rows = await database
      .select({
        id: compassInstructions.id,
        text: compassInstructions.text,
        note: compassInstructions.note,
        authorName: user.name,
        createdAt: compassInstructions.createdAt,
      })
      .from(compassInstructions)
      .leftJoin(user, eq(user.id, compassInstructions.createdBy))
      .orderBy(desc(compassInstructions.createdAt))
      .limit(INSTRUCTIONS_HISTORY);
    return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  } catch (error) {
    warnOnce(error);
    return [];
  }
}

/**
 * Saves the instructions as a new version, in force at once on this instance and within COMPANY_CACHE_MS on
 * the others (a running call reads them again at each run, so it may change mid-call).
 *
 * @param caller   The admin.
 * @param text     The text ('' for none).
 * @param note     A short note, or ''.
 * @param database The database (tests pass PGlite).
 * @param now      The time.
 * @returns Nothing.
 * @throws Error('FORBIDDEN'), Error('TOO_LONG'), CompassTablesMissingError, or the database's error.
 * Called from: app/(app)/admin/compass/actions.ts; tests
 */
export async function saveCompanyInstructions(
  caller: CompassCaller,
  text: string,
  note: string,
  database: CallDataDb = APP_DB,
  now: Date = new Date(),
): Promise<void> {
  assertAdmin(caller);
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (clean.length > COMPASS_LIMITS.companyInstructions) throw new Error('TOO_LONG');
  const shortNote = note.trim().slice(0, INSTRUCTIONS_NOTE_CHARS);
  await writing(() =>
    database.insert(compassInstructions).values({
      id: crypto.randomUUID(),
      text: clean,
      note: shortNote === '' ? null : shortNote,
      createdBy: caller.id,
      createdAt: now,
    }),
  );
  instructionsCache = null;
}

/** A goal as received (ADR-0169; its source is set when it is read). */
const goalSchema = z
  .object({
    id: z.string().min(1).max(80),
    title: z.string().trim().min(1).max(COMPASS_LIMITS.title),
    kind: z.enum(['learn', 'say', 'agree']),
    doneWhen: z.string().trim().min(COMPASS_LIMITS.doneWhenMin).max(COMPASS_LIMITS.doneWhen),
    completedBy: z.enum(['them', 'you', 'either']),
    notCount: z
      .array(z.string().max(COMPASS_LIMITS.notCountText))
      .max(COMPASS_LIMITS.notCount)
      .optional(),
    questions: z
      .array(z.string().max(COMPASS_LIMITS.readyQuestion))
      .max(COMPASS_LIMITS.questions)
      .optional(),
    priority: z.number().int().min(0).max(100),
    nice: z.boolean().optional(),
  })
  .refine((goal) => goal.kind !== 'say' || (goal.questions ?? []).length === 0);

/** A stage as received. */
const stageSchema = z.object({
  id: z.enum(COMPASS_STAGE_IDS),
  title: z.string().trim().min(1).max(40),
  until: z.number().gt(0).max(1),
});

/** A company template as the admin page sends it (a new one has no id). */
export const companyTemplateInput = z.object({
  id: z
    .string()
    .regex(/^company:[0-9a-f-]{36}$/)
    .optional(),
  name: z.string().trim().min(1).max(COMPASS_LIMITS.templateName),
  meetingType: z.enum(MEETING_TYPES),
  mode: z.enum(COMPASS_MODES),
  goal: z.string().trim().max(COMPASS_LIMITS.goal),
  goals: z.array(goalSchema).max(COMPASS_LIMITS.goals),
  playbook: z.string().trim().max(COMPASS_LIMITS.playbook),
  questionStyle: z.string().trim().max(COMPASS_LIMITS.style),
  triggers: z.string().trim().max(COMPASS_LIMITS.style),
  stages: z.array(stageSchema).min(1).max(COMPASS_STAGE_IDS.length),
  wrapUpCues: z.array(z.string().trim().min(1).max(COMPASS_LIMITS.cue)).max(COMPASS_LIMITS.cues),
  closingGoalIds: z.array(z.string().max(80)).max(COMPASS_LIMITS.goals),
  /** It is the playbook of its whole meeting type (in place of the built-in one). */
  forType: z.boolean().optional(),
  plannedMinutes: z
    .number()
    .int()
    .min(COMPASS_LIMITS.minMinutes)
    .max(COMPASS_LIMITS.maxMinutes)
    .optional(),
});

/** A company template as the admin page sends it. */
export type CompanyTemplateInput = z.infer<typeof companyTemplateInput>;

/** What the goals column holds besides the goals (ADR-0169: it all fits the first version's table). */
interface StoredPlaybook extends Partial<
  Pick<
    CompassTemplate,
    'mode' | 'stages' | 'questionStyle' | 'triggers' | 'wrapUpCues' | 'closingGoalIds' | 'forType'
  >
> {
  /** The goals. */
  goals: unknown[];
}

/** A stored template row. */
type TemplateRow = typeof compassTemplates.$inferSelect;

/**
 * A stored row as a template; null when its JSON or meeting type cannot be read (a newer app's).
 *
 * @param row The row.
 * @returns The template, or null.
 * Called from: listCompanyTemplates(), companyTemplate()
 */
function toTemplate(row: TemplateRow): CompassTemplate | null {
  // The goals column holds the goals' list (first version) or an object with the playbook's other parts too.
  let stored: StoredPlaybook;
  try {
    const parsed = JSON.parse(row.goals) as unknown;
    stored = Array.isArray(parsed) ? { goals: parsed } : (parsed as StoredPlaybook);
  } catch {
    return null;
  }
  if (!stored || !Array.isArray(stored.goals)) return null;
  // 'technical' is the first version's name of 'project'.
  if (row.meetingType !== 'technical' && !MEETING_TYPES.some((type) => type === row.meetingType)) {
    return null;
  }
  return normaliseTemplate({
    id: `company:${row.templateId}`,
    scope: 'company',
    version: row.version,
    name: row.name,
    meetingType: row.meetingType as MeetingType,
    goal: row.goal,
    playbook: row.playbook,
    ...(row.plannedMinutes === null ? {} : { plannedMinutes: row.plannedMinutes }),
    ...stored,
  } as CompassTemplate);
}

/**
 * The id stored in the table, from a template's id.
 *
 * @param id 'company:<uuid>'.
 * @returns The uuid, or null for any other id.
 * Called from: companyTemplate(), saveCompanyTemplate(), archiveCompanyTemplate()
 */
function bareId(id: string): string | null {
  return id.startsWith('company:') ? id.slice('company:'.length) : null;
}

/**
 * One version of a company template (the newest when no version is given), archived ones too: a session made
 * from it keeps its playbook.
 *
 * @param id       'company:<uuid>'.
 * @param version  The version, or undefined for the newest.
 * @param database The database (tests pass PGlite).
 * @returns The template, or null (unknown, or the table cannot be read).
 * Called from: src/server/compass/prompt.ts (through the routes); tests
 */
export async function companyTemplate(
  id: string,
  version?: number,
  database: CallDataDb = APP_DB,
): Promise<CompassTemplate | null> {
  const bare = bareId(id);
  if (bare === null) return null;
  // The newest versions are usually in memory already.
  const known = templatesCache?.list.find(
    (template) => template.id === id && (version === undefined || template.version === version),
  );
  if (known && Date.now() - templatesCache!.at < COMPANY_CACHE_MS) return known;
  try {
    const rows = await database
      .select()
      .from(compassTemplates)
      .where(
        version === undefined
          ? eq(compassTemplates.templateId, bare)
          : and(eq(compassTemplates.templateId, bare), eq(compassTemplates.version, version)),
      )
      .orderBy(desc(compassTemplates.version))
      .limit(1);
    return rows[0] ? toTemplate(rows[0]) : null;
  } catch (error) {
    warnOnce(error);
    return null;
  }
}

/**
 * The newest version of each company template that is not archived, by name.
 *
 * @param database The database (tests pass PGlite).
 * @param now      Clock in ms.
 * @returns The templates (none when the table cannot be read).
 * Called from: app/api/compass/templates/route.ts, app/(app)/admin/compass/page.tsx; tests
 */
export async function listCompanyTemplates(
  database: CallDataDb = APP_DB,
  now: number = Date.now(),
): Promise<CompassTemplate[]> {
  if (templatesCache && now - templatesCache.at < COMPANY_CACHE_MS) return templatesCache.list;
  try {
    const rows = await database
      .select()
      .from(compassTemplates)
      .orderBy(desc(compassTemplates.version));
    const newest = new Map<string, TemplateRow>();
    for (const row of rows) {
      const before = newest.get(row.templateId);
      if (!before || row.version > before.version) newest.set(row.templateId, row);
    }
    const list = [...newest.values()]
      .filter((row) => !row.archived)
      .flatMap((row) => toTemplate(row) ?? [])
      .sort((a, b) => a.name.localeCompare(b.name));
    templatesCache = { at: now, list };
  } catch (error) {
    warnOnce(error);
    templatesCache = { at: now, list: templatesCache?.list ?? [] };
  }
  return templatesCache.list;
}

/**
 * The newest stored row of a template.
 *
 * @param bare     The stored id.
 * @param database The database.
 * @returns The row, or undefined.
 * Called from: saveCompanyTemplate(), archiveCompanyTemplate()
 */
async function newestRow(bare: string, database: CallDataDb): Promise<TemplateRow | undefined> {
  const rows = await database
    .select()
    .from(compassTemplates)
    .where(eq(compassTemplates.templateId, bare))
    .orderBy(desc(compassTemplates.version))
    .limit(1);
  return rows[0];
}

/**
 * Saves a company template: a new one, or the next version of one that exists.
 *
 * @param caller   The admin.
 * @param input    The template (checked here again).
 * @param database The database (tests pass PGlite).
 * @returns The template's id and version.
 * @throws Error('FORBIDDEN'), Error('INVALID'), Error('NOT_FOUND'), CompassTablesMissingError, or the
 *         database's error.
 * Called from: app/(app)/admin/compass/actions.ts; tests
 */
export async function saveCompanyTemplate(
  caller: CompassCaller,
  input: CompanyTemplateInput,
  database: CallDataDb = APP_DB,
): Promise<{ id: string; version: number }> {
  assertAdmin(caller);
  const checked = companyTemplateInput.safeParse(input);
  if (!checked.success) throw new Error('INVALID');
  const value = checked.data;
  // A playbook for a meeting type is its only one: the next version of the one that exists.
  if (value.forType && !value.id) {
    const before = (await listCompanyTemplates(database)).find(
      (one) => one.forType === true && one.meetingType === value.meetingType,
    );
    if (before) value.id = before.id;
  }
  return writing(async () => {
    let templateId: string = crypto.randomUUID();
    let version = 1;
    if (value.id) {
      const before = await newestRow(bareId(value.id)!, database);
      if (!before) throw new Error('NOT_FOUND');
      templateId = before.templateId;
      version = before.version + 1;
    }
    await database.insert(compassTemplates).values({
      templateId,
      version,
      name: value.name,
      meetingType: value.meetingType,
      goal: value.goal,
      goals: JSON.stringify({
        goals: value.goals,
        mode: value.mode,
        stages: value.stages,
        questionStyle: value.questionStyle,
        triggers: value.triggers,
        wrapUpCues: value.wrapUpCues,
        closingGoalIds: value.closingGoalIds,
        ...(value.forType ? { forType: true } : {}),
      } satisfies StoredPlaybook),
      playbook: value.playbook,
      plannedMinutes: value.plannedMinutes ?? null,
      archived: false,
      createdBy: caller.id,
    });
    templatesCache = null;
    return { id: `company:${templateId}`, version };
  });
}

/**
 * Takes a company template off the lists (a new version marked archived; nothing is deleted).
 *
 * @param caller   The admin.
 * @param id       'company:<uuid>'.
 * @param database The database (tests pass PGlite).
 * @returns Nothing.
 * @throws Error('FORBIDDEN'), Error('NOT_FOUND'), CompassTablesMissingError, or the database's error.
 * Called from: app/(app)/admin/compass/actions.ts; tests
 */
export async function archiveCompanyTemplate(
  caller: CompassCaller,
  id: string,
  database: CallDataDb = APP_DB,
): Promise<void> {
  assertAdmin(caller);
  const bare = bareId(id);
  if (bare === null) throw new Error('NOT_FOUND');
  await writing(async () => {
    const before = await newestRow(bare, database);
    if (!before) throw new Error('NOT_FOUND');
    if (before.archived) return;
    await database.insert(compassTemplates).values({
      ...before,
      version: before.version + 1,
      archived: true,
      createdBy: caller.id,
      createdAt: new Date(),
    });
    templatesCache = null;
  });
}

/**
 * Forgets what is kept in memory (tests).
 *
 * @returns Nothing.
 * Called from: tests
 */
export function resetCompanyCache(): void {
  instructionsCache = null;
  templatesCache = null;
  warned = false;
}
