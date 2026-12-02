/**
 * File: apps/web/src/server/compass/validate.ts
 * Purpose: Checks the bodies of the /api/compass/* routes (sizes, shapes) before anything is sent to the provider,
 *          and the shape of the provider's whole replies. Messages name fields only, never the submitted text.
 * Used by: src/server/compass/http.ts, app/api/compass/*; tests
 * Depends on: zod, @kite/shared (limits)
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md
 */
import 'server-only';
import {
  COMPASS_LIMITS,
  COMPASS_TRIGGERS,
  MEETING_TYPES,
  type CompassDigestRequest,
  type CompassDraftRequest,
  type CompassGoal,
  type CompassLiveRequest,
  type CompassResults,
  type CompassResultsRequest,
} from '@kite/shared';
import { z } from 'zod';

/** An id the app makes (goals, lines, calls). */
const idSchema = z.string().min(1).max(200);

/** A kind of meeting. */
const meetingTypeSchema = z.enum(MEETING_TYPES);

/** A goal. */
const goalSchema = z
  .object({
    id: idSchema,
    label: z.string().min(1).max(COMPASS_LIMITS.label),
    kind: z.enum(['learn', 'say']),
    description: z.string().max(COMPASS_LIMITS.description).optional(),
    signals: z.array(z.string().max(COMPASS_LIMITS.signal)).max(COMPASS_LIMITS.signals).optional(),
    priority: z.number().min(0).max(1_000),
  })
  .strict();

/** The session brief. */
const briefSchema = z
  .object({
    meetingType: meetingTypeSchema,
    templateId: z.string().max(120).optional(),
    templateVersion: z.number().int().min(1).optional(),
    playbook: z.string().max(COMPASS_LIMITS.playbook).optional(),
    goal: z.string().max(COMPASS_LIMITS.goal),
    goals: z.array(goalSchema).max(COMPASS_LIMITS.goals),
    instructions: z.string().max(COMPASS_LIMITS.instructions),
    plannedMinutes: z
      .number()
      .min(COMPASS_LIMITS.minMinutes)
      .max(COMPASS_LIMITS.maxMinutes)
      .optional(),
    company: z.string().max(200),
    role: z.string().max(200),
    description: z.string().max(1_000),
    themName: z.string().max(60),
    digest: z.string().max(COMPASS_LIMITS.digest),
    sessionSummary: z.string().max(COMPASS_LIMITS.sessionSummary),
  })
  .strict();

/** A transcript line. */
const lineSchema = z
  .object({
    id: idSchema,
    speaker: z.enum(['you', 'them']),
    who: z.string().max(60).optional(),
    text: z.string().max(COMPASS_LIMITS.lineChars),
    at: z.number().min(0),
  })
  .strict();

/** The running state. */
const stateSchema = z
  .object({
    goals: z
      .array(
        z
          .object({
            id: idSchema,
            status: z.enum(['missing', 'partial', 'achieved']),
            note: z.string().max(COMPASS_LIMITS.note).optional(),
          })
          .strict(),
      )
      .max(COMPASS_LIMITS.goals),
    facts: z
      .array(
        z
          .object({
            key: z.string().max(COMPASS_LIMITS.factKey),
            value: z.string().max(COMPASS_LIMITS.factValue),
          })
          .strict(),
      )
      .max(COMPASS_LIMITS.facts),
    askNext: z.string().max(COMPASS_LIMITS.question),
    asked: z.array(z.string().max(COMPASS_LIMITS.question)).max(12),
    skipped: z.array(z.string().max(COMPASS_LIMITS.question)).max(20),
    summary: z.string().max(COMPASS_LIMITS.summary),
  })
  .strict();

/** POST /api/compass/live. */
const liveSchema = z
  .object({
    callId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    run: z.number().int().min(1).max(100_000),
    trigger: z.enum(COMPASS_TRIGGERS),
    brief: briefSchema,
    state: stateSchema,
    recent: z.array(lineSchema).max(40),
    lines: z.array(lineSchema).max(COMPASS_LIMITS.liveLines),
    recheck: z.array(lineSchema).max(COMPASS_LIMITS.recheckLines).optional(),
    minutesUsed: z.number().min(0).max(10_000),
    hold: z.boolean(),
    closing: z.boolean(),
    onDevice: z.boolean(),
    practice: z.boolean(),
  })
  .strict() satisfies z.ZodType<CompassLiveRequest>;

/** POST /api/compass/draft. */
const draftSchema = z
  .object({
    meetingType: meetingTypeSchema,
    goal: z.string().max(COMPASS_LIMITS.goal),
    templateGoals: z.array(goalSchema).max(COMPASS_LIMITS.goals),
    about: z.string().max(4_000),
    documents: z.string().max(40_000),
  })
  .strict() satisfies z.ZodType<CompassDraftRequest>;

/** POST /api/compass/digest. */
const digestSchema = z
  .object({
    meetingType: meetingTypeSchema,
    documents: z
      .array(
        z
          .object({
            name: z.string().min(1).max(300),
            text: z.string().max(250_000),
            kind: z.literal('resume').optional(),
          })
          .strict(),
      )
      .min(1)
      .max(COMPASS_LIMITS.documents + 1)
      .refine((documents) => documents.reduce((sum, one) => sum + one.text.length, 0) <= 400_000, {
        message: 'at most 400000 characters in all',
      }),
  })
  .strict() satisfies z.ZodType<CompassDigestRequest>;

/** POST /api/compass/results. */
const resultsSchema = z
  .object({
    callId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    brief: briefSchema,
    state: stateSchema.nullable(),
    log: z
      .array(
        z
          .object({
            text: z.string().max(COMPASS_LIMITS.question),
            goalId: z.string().max(200),
            status: z.enum(['shown', 'used', 'skipped']),
          })
          .strict(),
      )
      .max(COMPASS_LIMITS.log),
    lines: z
      .array(lineSchema)
      .min(1)
      .max(COMPASS_LIMITS.resultsLines)
      .refine(
        (lines) =>
          lines.reduce((sum, line) => sum + line.text.length, 0) <= COMPASS_LIMITS.resultsChars,
        { message: `at most ${COMPASS_LIMITS.resultsChars} characters in all` },
      ),
    minutesUsed: z.number().min(0).max(10_000),
    practice: z.boolean(),
  })
  .strict() satisfies z.ZodType<CompassResultsRequest>;

/** The result of a check. */
export type CompassParsed<T> =
  | {
      /** It is valid. */
      ok: true;
      /** The request. */
      data: T;
    }
  | {
      /** It is not. */
      ok: false;
      /** Which fields are wrong (paths only, never the values). */
      message: string;
    };

/**
 * Checks a body against a schema.
 *
 * @param schema The schema.
 * @param body   The JSON value.
 * @returns The request, or the wrong fields.
 * Called from: the parse functions below
 */
function check<T>(schema: z.ZodType<T>, body: unknown): CompassParsed<T> {
  const result = schema.safeParse(body);
  if (result.success) return { ok: true, data: result.data };
  const fields = result.error.issues.slice(0, 5).map((issue) => issue.path.join('.') || 'body');
  return { ok: false, message: `Invalid: ${[...new Set(fields)].join(', ')}` };
}

/**
 * Checks a live request.
 *
 * @param body The JSON value.
 * @returns The request, or the wrong fields.
 * Called from: app/api/compass/live/route.ts; tests
 */
export const parseCompassLive = (body: unknown): CompassParsed<CompassLiveRequest> =>
  check(liveSchema, body);

/**
 * Checks a draft request.
 *
 * @param body The JSON value.
 * @returns The request, or the wrong fields.
 * Called from: app/api/compass/draft/route.ts; tests
 */
export const parseCompassDraft = (body: unknown): CompassParsed<CompassDraftRequest> =>
  check(draftSchema, body);

/**
 * Checks a digest request.
 *
 * @param body The JSON value.
 * @returns The request, or the wrong fields.
 * Called from: app/api/compass/digest/route.ts; tests
 */
export const parseCompassDigest = (body: unknown): CompassParsed<CompassDigestRequest> =>
  check(digestSchema, body);

/**
 * Checks a results request.
 *
 * @param body The JSON value.
 * @returns The request, or the wrong fields.
 * Called from: app/api/compass/results/route.ts; tests
 */
export const parseCompassResults = (body: unknown): CompassParsed<CompassResultsRequest> =>
  check(resultsSchema, body);

/** Evidence in a whole reply. */
const replyEvidence = z.object({ lineId: z.string(), quote: z.string() });

/** The results reply. */
const resultsReply = z.object({
  scorecard: z.array(
    z.object({
      goalId: z.string(),
      status: z.enum(['missing', 'partial', 'achieved']),
      evidence: z.array(replyEvidence),
      note: z.string(),
    }),
  ),
  facts: z.array(z.object({ key: z.string(), value: z.string(), evidence: replyEvidence })),
  missing: z.array(z.string()),
  followUps: z.array(z.string()),
  nextSteps: z.array(z.string()),
  summary: z.string(),
});

/** The draft reply. */
const draftReply = z.object({
  goal: z.string(),
  goals: z.array(
    z.object({
      label: z.string(),
      kind: z.enum(['learn', 'say']),
      description: z.string(),
      signals: z.array(z.string()),
    }),
  ),
});

/**
 * Reads JSON text against a schema.
 *
 * @param schema The schema.
 * @param text   The reply.
 * @returns The value, or null when it is not valid.
 * Called from: the readers below
 */
function read<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * Reads a results reply.
 *
 * @param text     The reply's JSON text.
 * @param practice Whether the call was practice.
 * @returns The results, or null when the reply is not valid.
 * Called from: app/api/compass/results/route.ts; tests
 */
export function readResultsReply(text: string, practice: boolean): CompassResults | null {
  const reply = read(resultsReply, text);
  return reply ? { ...reply, practice } : null;
}

/**
 * Reads a draft reply, cut to the limits, with ids made from the labels.
 *
 * @param text The reply's JSON text.
 * @returns The goal and the goals, or null when the reply is not valid.
 * Called from: app/api/compass/draft/route.ts; tests
 */
export function readDraftReply(text: string): { goal: string; goals: CompassGoal[] } | null {
  const reply = read(draftReply, text);
  if (!reply) return null;
  const used = new Set<string>();
  const goals = reply.goals
    .filter((goal) => goal.label.trim() !== '')
    .slice(0, COMPASS_LIMITS.goals)
    .map((goal, index): CompassGoal => {
      const base =
        goal.label
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || `goal-${index + 1}`;
      let id = base;
      for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
      used.add(id);
      return {
        id,
        label: goal.label.trim().slice(0, COMPASS_LIMITS.label),
        kind: goal.kind,
        description: goal.description.trim().slice(0, COMPASS_LIMITS.description),
        signals: goal.signals
          .map((signal) => signal.trim().slice(0, COMPASS_LIMITS.signal))
          .filter((signal) => signal !== '')
          .slice(0, COMPASS_LIMITS.signals),
        priority: index,
      };
    });
  return { goal: reply.goal.trim().slice(0, COMPASS_LIMITS.goal), goals };
}

/**
 * Reads a digest reply.
 *
 * @param text The reply's JSON text.
 * @returns The digest, cut to the limit, or null when the reply is not valid or empty.
 * Called from: app/api/compass/digest/route.ts; tests
 */
export function readDigestReply(text: string): string | null {
  const reply = read(z.object({ digest: z.string() }), text);
  const digest = reply?.digest.trim() ?? '';
  return digest === '' ? null : digest.slice(0, COMPASS_LIMITS.digest);
}
