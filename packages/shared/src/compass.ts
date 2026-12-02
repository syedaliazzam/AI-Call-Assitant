/**
 * File: packages/shared/src/compass.ts
 * Purpose: The types, limits and strict JSON schemas of Compass (the Brain): the optional second AI that reads a
 *          live conversation and keeps the user on course (goals, facts, the next question, warnings, results).
 *          Shared by the server routes (/api/compass/*) and the browser, so both agree on the wire format.
 * Used by: apps/web/src/server/compass/*, apps/web/app/api/compass/*, apps/web/src/core/compass/*,
 *          apps/web/src/features/compass/*, apps/web/src/core/storage/*, ./compassTemplates.ts
 * Depends on: ./api.ts (AnswerUsage; types only)
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md; docs/architecture/kite-architecture-v3.1.md §6.4
 *
 * Every text field here is the user's own content and is never logged.
 */
import type { AnswerUsage } from './api';

/** What kind of meeting Compass steers. */
export const MEETING_TYPES = [
  'sales',
  'technical',
  'finance',
  'interview-candidate',
  'interview-interviewer',
  'general',
] as const;

/** One kind of meeting. */
export type MeetingType = (typeof MEETING_TYPES)[number];

/** The kinds of meeting as a person reads them. */
export const MEETING_TYPE_LABELS: Readonly<Record<MeetingType, string>> = {
  sales: 'Sales',
  technical: 'Technical',
  finance: 'Finance',
  'interview-candidate': 'Interview (candidate)',
  'interview-interviewer': 'Interview (interviewer)',
  general: 'General',
};

/**
 * What a goal is about.
 * - `learn`: information we need from the other side.
 * - `say`: a point we must make.
 */
export type CompassGoalKind = 'learn' | 'say';

/** Where a goal stands. */
export type CompassGoalStatus = 'missing' | 'partial' | 'achieved';

/** One goal of a meeting. */
export interface CompassGoal {
  /** Stable id inside its session or template, for example 'budget'. */
  id: string;
  /** The goal in a few words, for example 'Budget range'. Never logged. */
  label: string;
  /** Something to learn from them, or a point to make. */
  kind: CompassGoalKind;
  /** What counts as done, in one line. Never logged. */
  description?: string;
  /** Words or facts that confirm it. Never logged. */
  signals?: string[];
  /** Its place in its list (0 is first, the most important). */
  priority: number;
}

/** A session's Compass setup (Session.compass). Absent or `enabled: false`: Compass is off for the session. */
export interface CompassSetup {
  /** "Use Compass for this call". */
  enabled: boolean;
  /** The kind of meeting. */
  meetingType: MeetingType;
  /** The template it started from ('built-in:sales', 'company:<id>', 'personal:<id>'). */
  templateId?: string;
  /** That template's version. */
  templateVersion?: number;
  /** The meeting's goal in one line. Never logged. */
  goal: string;
  /** The goals, both kinds. */
  goals: CompassGoal[];
  /** "How should Compass help?" Never logged. */
  instructions?: string;
  /** The session's Compass documents (the compassDocuments store), which never reach the answers. */
  docIds: string[];
  /** How long the meeting is planned to last, minutes. */
  plannedMinutes?: number;
}

/** Where something was said: a transcript line and its exact words. */
export interface Evidence {
  /** The transcript line's id. */
  lineId: string;
  /** The words, exactly as in the line ('' when "Save transcript" is off). Never logged. */
  quote: string;
}

/** A goal's progress in a call. */
export interface CompassGoalState {
  /** The goal's id. */
  id: string;
  /** Where it stands. */
  status: CompassGoalStatus;
  /** What showed it. */
  evidence: Evidence[];
  /** A short note ("They said about 40k"). Never logged. */
  note?: string;
  /** After Undo: the goal keeps its status until this time (Unix ms). */
  lockedUntil?: number;
}

/** A fact learned in the call. */
export interface CompassFact {
  /** Its short name, for example 'Budget'. A newer fact with the same name replaces it. */
  key: string;
  /** The fact. Never logged. */
  value: string;
  /** Where it was said. */
  evidence: Evidence;
  /** When it was last set (Unix ms). */
  updatedAt: number;
}

/** The suggested next question. */
export interface CompassAskNext {
  /** The question. Never logged. */
  text: string;
  /** The goal it fills. */
  goalId: string;
  /** Why now, in a few words. Never logged. */
  why: string;
  /** Other ways to ask it (at most 2). */
  alternatives: string[];
  /** When it was shown (Unix ms). */
  shownAt: number;
}

/** A warning line. */
export interface CompassWarning {
  /** Time is running out, or the talk is off the goal. */
  kind: 'time' | 'off-track';
  /** The line. Never logged. */
  text: string;
}

/** What happened to a suggestion. */
export type CompassLogStatus = 'shown' | 'used' | 'skipped';

/** One suggestion in the call's log. */
export interface CompassLogEntry {
  /** The question. Never logged to the console or the server. */
  text: string;
  /** The goal it was for. */
  goalId: string;
  /** Shown, used or skipped. */
  status: CompassLogStatus;
  /** When (Unix ms). */
  at: number;
}

/** Compass's state in one call (the compassStates store, keyed by call id). */
export interface CompassState {
  /** The call. */
  callId: string;
  /** How many runs were applied. */
  run: number;
  /** The newest transcript line Compass has read, or ''. */
  lastLineId: string;
  /** Whole minutes used so far. */
  minutesUsed: number;
  /** The goals' progress, one per goal of the setup. */
  goals: CompassGoalState[];
  /** Facts learned (at most MAX_COMPASS_FACTS, oldest first). */
  facts: CompassFact[];
  /** Ids of 'say' goals not made yet, the most useful first. */
  pointsNotMade: string[];
  /** The suggested question, or null. */
  askNext: CompassAskNext | null;
  /** The warning line, or null. */
  warning: CompassWarning | null;
  /** A short summary of the meeting so far (at most 200 words). Never logged. */
  summary: string;
  /** The suggestions shown, used and skipped. */
  log: CompassLogEntry[];
}

/** One goal in the after-call scorecard. */
export interface CompassScore {
  /** The goal. */
  goalId: string;
  /** How it ended. */
  status: CompassGoalStatus;
  /** What showed it. */
  evidence: Evidence[];
  /** One line. Never logged. */
  note: string;
}

/** A fact in the after-call results. */
export interface CompassResultFact {
  /** Its name. */
  key: string;
  /** The fact. Never logged. */
  value: string;
  /** Where it was said. */
  evidence: Evidence;
}

/** What Compass writes after a call. */
export interface CompassResults {
  /** How each goal ended. */
  scorecard: CompassScore[];
  /** Facts learned. */
  facts: CompassResultFact[];
  /** What is still missing. */
  missing: string[];
  /** Questions to follow up on. */
  followUps: string[];
  /** Agreed next steps. */
  nextSteps: string[];
  /** A short summary. Never logged. */
  summary: string;
  /** True for a conversation with the assistant on one's own (no other person was heard). */
  practice: boolean;
}

/** A template: the starting point of a setup. */
export interface CompassTemplate {
  /** 'built-in:<type>', 'company:<id>' or 'personal:<id>'. */
  id: string;
  /** Where it comes from. */
  scope: 'built-in' | 'company' | 'personal';
  /** Its version (built-in and personal ones: 1 up). */
  version: number;
  /** Its name. */
  name: string;
  /** The kind of meeting. */
  meetingType: MeetingType;
  /** The suggested meeting goal. */
  goal: string;
  /** Its goals. */
  goals: CompassGoal[];
  /** How to steer this kind of meeting (at most MAX_COMPASS_PLAYBOOK_CHARS). */
  playbook: string;
  /** Suggested length, minutes. */
  plannedMinutes?: number;
}

/** Limits. Text is cut to them by the browser and refused above them by the server. */
export const COMPASS_LIMITS = {
  /** Goals in a setup (both kinds). */
  goals: 16,
  /** Characters of a goal's label. */
  label: 160,
  /** Characters of a goal's description. */
  description: 300,
  /** Signals of a goal. */
  signals: 6,
  /** Characters of one signal. */
  signal: 120,
  /** Characters of the meeting goal. */
  goal: 500,
  /** Characters of "How should Compass help?". */
  instructions: 2_000,
  /** Compass documents in a session. */
  documents: 5,
  /** Characters of one Compass document. */
  documentChars: 60_000,
  /** Characters of the documents' digest (about 1,500 tokens). */
  digest: 6_000,
  /** Characters of the session documents' summary sent with the brief. */
  sessionSummary: 1_500,
  /** Characters of a template's playbook (about 800 tokens). */
  playbook: 3_200,
  /** Characters of the company's instructions (about 500 tokens). */
  companyInstructions: 2_000,
  /** Characters of a template's name. */
  templateName: 80,
  /** Facts kept in a call. */
  facts: 40,
  /** Characters of a fact's name. */
  factKey: 60,
  /** Characters of a fact. */
  factValue: 240,
  /** Characters of a quote. */
  quote: 300,
  /** Characters of a suggested question. */
  question: 240,
  /** Characters of a question's reason, a goal's note or a warning. */
  note: 200,
  /** Characters of the running summary (200 words). */
  summary: 1_400,
  /** Lines in one live run (the new ones). */
  liveLines: 120,
  /** Lines of the recheck window. */
  recheckLines: 150,
  /** Characters of one line. */
  lineChars: 2_000,
  /** Entries of the suggestion log kept. */
  log: 120,
  /** Runs in one call. */
  runsPerCall: 250,
  /** Runs (of every kind) per account and day. */
  runsPerDay: 1_500,
  /** Lines of a results request. */
  resultsLines: 4_000,
  /** Characters of a results request's lines. */
  resultsChars: 400_000,
  /** Characters of the snapshot sent with a question to the assistant (about 600 tokens). */
  snapshot: 2_400,
  /** Planned length, minutes: smallest. */
  minMinutes: 5,
  /** Planned length, minutes: largest. */
  maxMinutes: 240,
} as const;

/** A transcript line as Compass reads it. */
export interface CompassLine {
  /** The line's id (evidence names it). */
  id: string;
  /** Who spoke. */
  speaker: 'you' | 'them';
  /** The speaker's name, when there are several on the other side (or 'Assistant' in practice). Never logged. */
  who?: string;
  /** The words. Never logged. */
  text: string;
  /** When it started, whole seconds since the call connected. */
  at: number;
}

/** Why a live run was started. */
export const COMPASS_TRIGGERS = [
  'turn-end',
  'continuous',
  'checkpoint-half',
  'checkpoint-10',
  'checkpoint-2',
  'refresh',
  'user-action',
] as const;

/** One reason a live run was started. */
export type CompassTrigger = (typeof COMPASS_TRIGGERS)[number];

/** The session's part of every live run: the same bytes for a whole call, so the prompt cache holds. */
export interface CompassBrief {
  /** The kind of meeting. */
  meetingType: MeetingType;
  /** The template. */
  templateId?: string;
  /** Its version. */
  templateVersion?: number;
  /** A personal template's playbook (company and built-in ones are the server's). Never logged. */
  playbook?: string;
  /** The meeting's goal. Never logged. */
  goal: string;
  /** The goals. */
  goals: CompassGoal[];
  /** How Compass should help. Never logged. */
  instructions: string;
  /** Planned length, minutes. */
  plannedMinutes?: number;
  /** Who the call is with. */
  company: string;
  /** Role or topic. */
  role: string;
  /** The call's description, cut short. Never logged. */
  description: string;
  /** The other person's name ('' when not known). Never logged. */
  themName: string;
  /** The digest of the Compass documents and (interviews) the CV. Never logged. */
  digest: string;
  /** The session documents' summary, when there is one. Never logged. */
  sessionSummary: string;
}

/** The running state as a live run carries it (at most about 1,200 tokens). */
export interface CompassStateBrief {
  /** Goals and their status, with the note. */
  goals: { id: string; status: CompassGoalStatus; note?: string }[];
  /** Facts. */
  facts: { key: string; value: string }[];
  /** The question on screen, or ''. */
  askNext: string;
  /** Questions shown or used lately. */
  asked: string[];
  /** Questions the user skipped (never to be repeated). */
  skipped: string[];
  /** The summary so far. */
  summary: string;
}

/** Body of POST /api/compass/live. */
export interface CompassLiveRequest {
  /** The call (the prompt cache key). */
  callId: string;
  /** The run's number in the call, from 1. */
  run: number;
  /** Why it runs. */
  trigger: CompassTrigger;
  /** The session's part. */
  brief: CompassBrief;
  /** The running state. */
  state: CompassStateBrief;
  /** The last two turns again, for context. */
  recent: CompassLine[];
  /** Settled lines since the last run. */
  lines: CompassLine[];
  /** The last five minutes, at a time checkpoint. */
  recheck?: CompassLine[];
  /** Whole minutes used. */
  minutesUsed: number;
  /** Calm mode (an interview the user is being asked in): hold new suggestions. */
  hold: boolean;
  /** Calm mode: near the end, so "questions to ask them" may be suggested. */
  closing: boolean;
  /** True while the on-device speech engine writes the transcript (be more careful). */
  onDevice: boolean;
  /** True in practice (the assistant plays the other side). */
  practice: boolean;
}

/** A goal change in a live reply. */
export interface CompassGoalChange {
  /** The goal. */
  id: string;
  /** Its new status. */
  status: CompassGoalStatus;
  /** True when a person corrected what was said before (the only way a goal goes back). */
  correction: boolean;
  /** What showed it. */
  evidence: Evidence[];
  /** A short note. */
  note: string;
}

/** A fact in a live reply. */
export interface CompassFactChange {
  /** Its name. */
  key: string;
  /** The fact. */
  value: string;
  /** Where it was said. */
  evidence: Evidence;
}

/** A suggested question in a live reply. */
export interface CompassAskNextReply {
  /** The question. */
  text: string;
  /** The goal it fills. */
  goalId: string;
  /** Why now. */
  why: string;
  /** How sure the model is, 0 to 1. */
  confidence: number;
  /** Other ways to ask it. */
  alternatives: string[];
}

/** The whole live reply, in the order it streams. */
export interface CompassLiveReply {
  /** Changed goals only. */
  goals: CompassGoalChange[];
  /** New or replacing facts. */
  facts: CompassFactChange[];
  /** Ids of points not made yet. */
  pointsNotMade: string[];
  /** The next question, or null. */
  askNext: CompassAskNextReply | null;
  /** A warning, or null. */
  warning: CompassWarning | null;
  /** The summary so far. */
  summary: string;
  /** True when nothing useful changed. */
  silent: boolean;
}

/**
 * Why a Compass request gave nothing.
 * - `disabled`: switched off, not allowed for this account, no key, a refused key or no credit;
 * - `retry_later`: a rate limit, a timeout or a broken reply;
 * - `limit`: the account's daily cap or the call's cap is reached;
 * - the rest: the request itself.
 */
export type CompassErrorCode =
  'disabled' | 'retry_later' | 'limit' | 'bad_request' | 'unauthorized' | 'internal';

/** One event of the live stream. */
export type CompassLiveEvent =
  | {
      /** A piece of the reply's JSON text. */
      type: 'delta';
      /** The piece. */
      text: string;
    }
  | {
      /** The reply is complete. */
      type: 'done';
      /** Token usage. */
      usage: AnswerUsage;
      /** Server time, ms. */
      ms: number;
    }
  | {
      /** It failed. */
      type: 'error';
      /** Why. */
      code: CompassErrorCode;
    };

/** A failed request's JSON body (no model text, ever). */
export interface CompassErrorBody {
  /** Why. */
  code: CompassErrorCode;
  /** A short sentence for the developer. */
  message: string;
}

/** Response of GET /api/compass/access. */
export interface CompassAccessResponse {
  /** True when this account may use Compass (the kill switch is on and the account is allowed). */
  allowed: boolean;
  /** True when the server also has what it needs to answer (a key). */
  ready: boolean;
}

/** Response of GET /api/compass/templates: the company's templates (none before the tables exist). */
export interface CompassTemplatesResponse {
  /** The newest version of each company template. */
  templates: CompassTemplate[];
}

/** A document as Compass reads it. */
export interface CompassDocumentText {
  /** Its name. */
  name: string;
  /** Its text. Never logged. */
  text: string;
  /** 'resume' for the CV (interviews only). */
  kind?: 'resume';
}

/** Body of POST /api/compass/digest. */
export interface CompassDigestRequest {
  /** The documents (Compass-only ones, and the CV in an interview). */
  documents: CompassDocumentText[];
  /** The kind of meeting (what matters in them). */
  meetingType: MeetingType;
}

/** Response of POST /api/compass/digest. */
export interface CompassDigestResponse {
  /** The digest (at most COMPASS_LIMITS.digest characters). Never logged. */
  digest: string;
  /** Token usage. */
  usage: AnswerUsage;
  /** Server time, ms. */
  ms: number;
}

/** Body of POST /api/compass/draft: "Draft goals for me". */
export interface CompassDraftRequest {
  /** The kind of meeting. */
  meetingType: MeetingType;
  /** The meeting's goal, as typed ('' allowed). Never logged. */
  goal: string;
  /** The template's goals, as a starting point. */
  templateGoals: CompassGoal[];
  /** Company, role and description of the session. Never logged. */
  about: string;
  /** Summaries of the documents. Never logged. */
  documents: string;
}

/** Response of POST /api/compass/draft. */
export interface CompassDraftResponse {
  /** The suggested meeting goal. */
  goal: string;
  /** The suggested goals, both kinds. */
  goals: CompassGoal[];
  /** Token usage. */
  usage: AnswerUsage;
  /** Server time, ms. */
  ms: number;
}

/** Body of POST /api/compass/results. */
export interface CompassResultsRequest {
  /** The call. */
  callId: string;
  /** The session's part, as in the live runs. */
  brief: CompassBrief;
  /** The final state, or null when the live loop never ran. */
  state: CompassStateBrief | null;
  /** The suggestions shown, used and skipped. */
  log: Pick<CompassLogEntry, 'text' | 'goalId' | 'status'>[];
  /** The whole conversation, with ids and speaker labels. Never logged. */
  lines: CompassLine[];
  /** How long it lasted, minutes. */
  minutesUsed: number;
  /** True for practice. */
  practice: boolean;
}

/** Response of POST /api/compass/results. */
export interface CompassResultsResponse {
  /** The results (quotes not checked yet). */
  results: CompassResults;
  /** Token usage. */
  usage: AnswerUsage;
  /** Server time, ms. */
  ms: number;
}

/** A JSON schema (strict mode: every property required, nothing else allowed). */
export type StrictJsonSchema = Readonly<Record<string, unknown>>;

/**
 * An object schema in strict form.
 *
 * @param properties The properties, in the order the model writes them.
 * @returns The schema.
 * Called from: the schemas below
 */
function objectOf(properties: Record<string, StrictJsonSchema>): StrictJsonSchema {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

/** A string schema. */
const STRING: StrictJsonSchema = { type: 'string' };

/**
 * A list schema.
 *
 * @param items What it holds.
 * @returns The schema.
 * Called from: the schemas below
 */
function listOf(items: StrictJsonSchema): StrictJsonSchema {
  return { type: 'array', items };
}

/** A goal's status. */
const STATUS: StrictJsonSchema = { type: 'string', enum: ['missing', 'partial', 'achieved'] };

/** A quote and its line. */
const EVIDENCE = objectOf({ lineId: STRING, quote: STRING });

/** The live reply, in the order it streams: goals, facts, then the question. */
export const COMPASS_LIVE_SCHEMA: StrictJsonSchema = objectOf({
  goals: listOf(
    objectOf({
      id: STRING,
      status: STATUS,
      correction: { type: 'boolean' },
      evidence: listOf(EVIDENCE),
      note: STRING,
    }),
  ),
  facts: listOf(objectOf({ key: STRING, value: STRING, evidence: EVIDENCE })),
  pointsNotMade: listOf(STRING),
  askNext: {
    anyOf: [
      objectOf({
        text: STRING,
        goalId: STRING,
        why: STRING,
        confidence: { type: 'number' },
        alternatives: listOf(STRING),
      }),
      { type: 'null' },
    ],
  },
  warning: {
    anyOf: [
      objectOf({ kind: { type: 'string', enum: ['time', 'off-track'] }, text: STRING }),
      { type: 'null' },
    ],
  },
  summary: STRING,
  silent: { type: 'boolean' },
});

/** "Draft goals for me". */
export const COMPASS_DRAFT_SCHEMA: StrictJsonSchema = objectOf({
  goal: STRING,
  goals: listOf(
    objectOf({
      label: STRING,
      kind: { type: 'string', enum: ['learn', 'say'] },
      description: STRING,
      signals: listOf(STRING),
    }),
  ),
});

/** The documents' digest. */
export const COMPASS_DIGEST_SCHEMA: StrictJsonSchema = objectOf({ digest: STRING });

/** The after-call results. */
export const COMPASS_RESULTS_SCHEMA: StrictJsonSchema = objectOf({
  scorecard: listOf(
    objectOf({ goalId: STRING, status: STATUS, evidence: listOf(EVIDENCE), note: STRING }),
  ),
  facts: listOf(objectOf({ key: STRING, value: STRING, evidence: EVIDENCE })),
  missing: listOf(STRING),
  followUps: listOf(STRING),
  nextSteps: listOf(STRING),
  summary: STRING,
});
