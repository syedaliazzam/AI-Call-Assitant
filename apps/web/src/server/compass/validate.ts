/**
 * File: apps/web/src/server/compass/validate.ts
 * Purpose: Checks the bodies of the /api/compass/* routes (sizes, shapes) before anything is sent to the provider,
 *          and the shape of the provider's whole replies. Messages name fields only, never the submitted text.
 * Used by: src/server/compass/http.ts, app/api/compass/*; tests
 * Depends on: zod, @kite/shared (limits)
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md; ADR-0196 (the chat's model)
 */
import 'server-only';
import {
  COMPASS_CHAT_MODELS,
  COMPASS_LIMITS,
  COMPASS_MODES,
  COMPASS_SIGNAL_KINDS,
  COMPASS_STAGE_IDS,
  COMPASS_TRIGGERS,
  FOLLOW_UP_KINDS,
  MEETING_TYPES,
  type CompassChatRequest,
  type CompassDigestRequest,
  type CompassLiveRequest,
  type CompassPlanReply,
  type CompassPlanRequest,
  type CompassResults,
  type CompassResultsRequest,
  type CompassSignalsRequest,
  type MeetingType,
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
    title: z.string().min(1).max(COMPASS_LIMITS.title),
    kind: z.enum(['learn', 'say', 'agree']),
    doneWhen: z.string().min(COMPASS_LIMITS.doneWhenMin).max(COMPASS_LIMITS.doneWhen),
    completedBy: z.enum(['them', 'you', 'either']),
    notCount: z
      .array(z.string().max(COMPASS_LIMITS.notCountText))
      .max(COMPASS_LIMITS.notCount)
      .optional(),
    questions: z
      .array(z.string().max(COMPASS_LIMITS.readyQuestion))
      .max(COMPASS_LIMITS.questions)
      .optional(),
    source: z
      .object({
        kind: z.enum(['playbook', 'document', 'last-call', 'suggested', 'user', 'aim']),
        file: z.string().max(300).optional(),
        quote: z.string().max(COMPASS_LIMITS.quote).optional(),
      })
      .strict(),
    priority: z.number().min(0).max(1_000),
    nice: z.boolean().optional(),
    isNew: z.boolean().optional(),
  })
  .strict();

/** A plan's goals: at most 10 of them active. */
const goalsSchema = z
  .array(goalSchema)
  .max(COMPASS_LIMITS.goals)
  .refine((goals) => goals.filter((goal) => !goal.nice).length <= COMPASS_LIMITS.activeGoals, {
    message: `at most ${COMPASS_LIMITS.activeGoals} active goals`,
  });

/** A talking point. */
const talkingPointSchema = z
  .object({
    id: idSchema,
    kind: z.enum(['point', 'objection']),
    text: z.string().max(COMPASS_LIMITS.pointText),
    when: z.string().max(COMPASS_LIMITS.pointWhen),
    file: z.string().max(300),
    quote: z.string().max(COMPASS_LIMITS.quote),
  })
  .strict();

/** The session brief. */
const briefSchema = z
  .object({
    meetingType: meetingTypeSchema,
    templateId: z.string().max(120).optional(),
    templateVersion: z.number().int().min(1).optional(),
    playbook: z.string().max(COMPASS_LIMITS.playbook).optional(),
    mode: z.enum(COMPASS_MODES),
    goal: z.string().max(COMPASS_LIMITS.goal),
    ask: z.string().max(COMPASS_LIMITS.ask),
    goals: goalsSchema,
    talkingPoints: z.array(talkingPointSchema).max(COMPASS_LIMITS.talkingPoints),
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

/** A question of the suggestion log. */
const pastSchema = z
  .object({ text: z.string().max(COMPASS_LIMITS.question), goalId: z.string().max(200) })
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
            answer: z.string().max(COMPASS_LIMITS.answer).optional(),
          })
          .strict(),
      )
      .max(COMPASS_LIMITS.goals + COMPASS_LIMITS.discovered),
    added: z
      .array(
        z
          .object({
            id: idSchema,
            title: z.string().max(COMPASS_LIMITS.title),
            doneWhen: z.string().max(COMPASS_LIMITS.doneWhen),
          })
          .strict(),
      )
      .max(COMPASS_LIMITS.discovered),
    demoted: z.array(idSchema).max(COMPASS_LIMITS.goals + COMPASS_LIMITS.discovered),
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
    shown: z.array(pastSchema).max(12),
    asked: z.array(pastSchema).max(12),
    skipped: z.array(pastSchema).max(20),
    people: z
      .array(
        z
          .object({
            name: z.string().max(COMPASS_LIMITS.person),
            update: z.boolean(),
            blocker: z.string().max(COMPASS_LIMITS.note),
            actions: z
              .array(z.string().max(COMPASS_LIMITS.action + 100))
              .max(COMPASS_LIMITS.actions),
          })
          .strict(),
      )
      .max(COMPASS_LIMITS.people),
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
    stage: z.enum(COMPASS_STAGE_IDS),
    onDevice: z.boolean(),
    practice: z.boolean(),
    // ADR-0176: the goal code chose to ask about (optional: an older page in a running call sends none).
    target: z
      .object({
        goalId: idSchema,
        question: z.string().max(COMPASS_LIMITS.question),
        others: z
          .array(
            z
              .object({ goalId: idSchema, question: z.string().max(COMPASS_LIMITS.question) })
              .strict(),
          )
          .max(2),
      })
      .strict()
      .optional(),
  })
  .strict() satisfies z.ZodType<CompassLiveRequest>;

/**
 * POST /api/compass/chat (ADR-0180). Every limit is a COMPASS_LIMITS.chat* value, the same constants the browser
 * clips to (core/compass/chatRequest.ts), so a request built there always passes here.
 */
const chatSchema = z
  .object({
    callId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    // ADR-0196: the side chat's Claude model; only the offered choices (absent: the default, Opus).
    model: z.enum(COMPASS_CHAT_MODELS).optional(),
    brief: z
      .object({
        meetingType: meetingTypeSchema,
        company: z.string().max(COMPASS_LIMITS.chatCompanyRole),
        role: z.string().max(COMPASS_LIMITS.chatCompanyRole),
        description: z.string().max(COMPASS_LIMITS.chatDescription),
        // 5,000: the session's own limit (server/validate.ts), so the user's instructions are never cut.
        instructions: z.string().max(COMPASS_LIMITS.chatInstructions),
        // ADR-0199: the goals saved in the session's plan; optional, so a page opened before this still works.
        plan: z
          .object({
            goal: z.string().max(COMPASS_LIMITS.goal).optional(),
            ask: z.string().max(COMPASS_LIMITS.ask).optional(),
            goals: z
              .array(
                z
                  .object({
                    title: z.string().min(1).max(COMPASS_LIMITS.title),
                    doneWhen: z.string().max(COMPASS_LIMITS.doneWhen).optional(),
                    nice: z.boolean().optional(),
                  })
                  .strict(),
              )
              .max(COMPASS_LIMITS.goals),
          })
          .strict()
          .optional(),
        contactName: z.string().max(COMPASS_LIMITS.chatContactName).optional(),
        documentsSummary: z.string().max(COMPASS_LIMITS.chatSummary).optional(),
        // ADR-0182 (C-14): the CV's start.
        resume: z.string().max(COMPASS_LIMITS.chatResume).optional(),
      })
      .strict(),
    lines: z
      .array(lineSchema.extend({ text: z.string().max(COMPASS_LIMITS.chatLineChars) }).strict())
      .max(COMPASS_LIMITS.chatLines),
    messages: z
      .array(
        z
          .object({
            role: z.enum(['user', 'assistant']),
            text: z.string().max(COMPASS_LIMITS.chatMessage),
          })
          .strict(),
      )
      .max(COMPASS_LIMITS.chatMessages),
    question: z.string().trim().min(1).max(COMPASS_LIMITS.chatQuestion),
  })
  .strict() satisfies z.ZodType<CompassChatRequest>;

/** POST /api/compass/plan. */
const planSchema = z
  .object({
    meetingType: meetingTypeSchema,
    templateId: z.string().max(120).optional(),
    templateVersion: z.number().int().min(1).optional(),
    playbook: z.string().max(COMPASS_LIMITS.playbook).optional(),
    goals: z.array(goalSchema).max(COMPASS_LIMITS.goals),
    ask: z.string().max(COMPASS_LIMITS.ask),
    company: z.string().max(200),
    role: z.string().max(200),
    about: z.string().max(6_000),
    documents: z
      .array(
        z
          .object({
            name: z.string().min(1).max(300),
            text: z.string().max(COMPASS_LIMITS.planDocumentChars),
            kind: z.literal('resume').optional(),
          })
          .strict(),
      )
      .max(COMPASS_LIMITS.planDocuments)
      .refine(
        (documents) =>
          documents.reduce((sum, one) => sum + one.text.length, 0) <= COMPASS_LIMITS.planChars,
        { message: `at most ${COMPASS_LIMITS.planChars} characters in all` },
      ),
    memory: z
      .object({
        open: z
          .array(
            z
              .object({
                id: idSchema,
                kind: z.enum(['goal', 'action']),
                text: z.string().max(400),
                detail: z.string().max(400),
                goalKind: z.enum(['learn', 'say', 'agree']),
              })
              .strict(),
          )
          .max(COMPASS_LIMITS.carryOver),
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
      })
      .strict(),
    habits: z.string().max(2_000),
    // ADR-0176: "Fix it for me". The plan may be past ten active goals while the user is still choosing (ADR-0175).
    edit: z
      .object({
        instruction: z.string().trim().min(1).max(COMPASS_LIMITS.instruction),
        goals: z.array(goalSchema).max(COMPASS_LIMITS.goals),
      })
      .strict()
      .optional(),
  })
  .strict() satisfies z.ZodType<CompassPlanRequest>;

/** POST /api/compass/signals: counts only. A goal is a playbook goal's id or one of the words in brackets. */
const signalsSchema = z
  .object({
    playbook: z.string().regex(/^(?:built-in:[a-z-]{1,40}|company:[0-9a-f-]{36}|personal)$/),
    meetingType: meetingTypeSchema,
    signals: z
      .array(
        z
          .object({
            goal: z
              .string()
              .regex(/^[A-Za-z0-9_-]{1,80}$|^\((?:document|last-call|suggested|user|new)\)$/),
            kind: z.enum(COMPASS_SIGNAL_KINDS),
            count: z.number().int().min(1).max(200),
          })
          .strict(),
      )
      .max(200),
  })
  .strict() satisfies z.ZodType<CompassSignalsRequest>;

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

/** How a refusal's message starts; the field paths follow, separated by ", ". */
export const INVALID_PREFIX = 'Invalid: ';

/**
 * The field paths named in a refusal's message (paths only, never values), for the log.
 *
 * @param message A CompassParsed refusal's message.
 * @returns The paths, e.g. ['brief.documentsSummary', 'lines.12.text'].
 * Called from: src/server/compass/http.ts (withCompass); tests
 */
export function invalidPaths(message: string): string[] {
  return message.startsWith(INVALID_PREFIX)
    ? message.slice(INVALID_PREFIX.length).split(', ').filter(Boolean)
    : [];
}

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
  return { ok: false, message: `${INVALID_PREFIX}${[...new Set(fields)].join(', ')}` };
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
 * Checks a manual Compass chat request.
 * @param body The JSON value.
 * @returns The request, or the wrong fields.
 * Called from: app/api/compass/chat/route.ts; tests
 */
export const parseCompassChat = (body: unknown): CompassParsed<CompassChatRequest> =>
  check(chatSchema, body);

/**
 * Checks a plan request.
 *
 * @param body The JSON value.
 * @returns The request, or the wrong fields.
 * Called from: app/api/compass/plan/route.ts; tests
 */
export const parseCompassPlan = (body: unknown): CompassParsed<CompassPlanRequest> =>
  check(planSchema, body);

/**
 * Checks a signals request.
 *
 * @param body The JSON value.
 * @returns The request, or the wrong fields.
 * Called from: app/api/compass/signals/route.ts; tests
 */
export const parseCompassSignals = (body: unknown): CompassParsed<CompassSignalsRequest> =>
  check(signalsSchema, body);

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
      answer: z.string(),
    }),
  ),
  facts: z.array(z.object({ key: z.string(), value: z.string(), evidence: replyEvidence })),
  missing: z.array(z.string()),
  followUps: z.array(z.string()),
  nextSteps: z.array(z.string()),
  actions: z.array(
    z.object({
      text: z.string(),
      owner: z.string(),
      due: z.string(),
      evidence: replyEvidence,
    }),
  ),
  followUp: z.object({ subject: z.string(), body: z.string() }),
  summary: z.string(),
});

/** The planner's reply. */
const planReply = z.object({
  goal: z.string(),
  goals: z.array(
    z.object({
      fromId: z.string(),
      title: z.string(),
      kind: z.enum(['learn', 'say', 'agree']),
      doneWhen: z.string(),
      completedBy: z.enum(['them', 'you', 'either']),
      notCount: z.array(z.string()),
      questions: z.array(z.string()),
      source: z.enum(['playbook', 'document', 'last-call', 'suggested', 'user', 'aim']),
      file: z.string(),
      quote: z.string(),
      // ADR-0176: always written under the strict schema; '' when a reply from before it has none.
      sameAs: z.string().default(''),
      nice: z.boolean().default(false),
    }),
  ),
  talkingPoints: z.array(
    z.object({
      kind: z.enum(['point', 'objection']),
      text: z.string(),
      when: z.string(),
      file: z.string(),
      quote: z.string(),
    }),
  ),
  keyTerms: z.array(z.string()),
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
 * @param text        The reply's JSON text.
 * @param practice    Whether the call was practice.
 * @param meetingType The kind of meeting (an email or a team message).
 * @returns The results, or null when the reply is not valid.
 * Called from: app/api/compass/results/route.ts; tests
 */
export function readResultsReply(
  text: string,
  practice: boolean,
  meetingType: MeetingType,
): CompassResults | null {
  const reply = read(resultsReply, text);
  if (!reply) return null;
  return {
    ...reply,
    followUp: { kind: FOLLOW_UP_KINDS[meetingType], ...reply.followUp },
    practice,
  };
}

/**
 * Reads a plan reply (its shape only; the device checks what it says against the documents).
 *
 * @param text The reply's JSON text.
 * @returns The plan as written, or null when the reply is not valid.
 * Called from: app/api/compass/plan/route.ts; tests
 */
export function readPlanReply(text: string): CompassPlanReply | null {
  return read(planReply, text);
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
