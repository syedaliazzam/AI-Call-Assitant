/**
 * File: packages/shared/src/compass.ts
 * Purpose: The types, limits and strict JSON schemas of Compass (the Brain): the optional second AI that reads a
 *          live conversation and keeps the user on course (the plan, goals, facts, the next question, talking points,
 *          results). Shared by the server routes (/api/compass/*) and the browser, so both agree on the wire format.
 *          Version 2 (ADR-0169 to ADR-0172): the goal format, playbooks, the plan, live automation, follow-ups.
 * Used by: apps/web/src/server/compass/*, apps/web/app/api/compass/*, apps/web/src/core/compass/*,
 *          apps/web/src/features/compass/*, apps/web/src/core/storage/*, ./compassGoals.ts, ./compassTemplates.ts
 * Depends on: ./api.ts (AnswerUsage; types only)
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md, ADR-0169 to ADR-0172;
 *               docs/architecture/kite-architecture-v3.1.md §6.4
 *
 * Every text field here is the user's own content and is never logged.
 */
import type { AnswerUsage } from './api';

/** What kind of meeting Compass steers. */
export const MEETING_TYPES = [
  'sales',
  'interview-candidate',
  'interview-interviewer',
  'daily-sync',
  'project',
  'finance',
  'general',
] as const;

/** One kind of meeting. */
export type MeetingType = (typeof MEETING_TYPES)[number];

/** The kinds of meeting as a person reads them. */
export const MEETING_TYPE_LABELS: Readonly<Record<MeetingType, string>> = {
  sales: 'Sales',
  'interview-candidate': 'Interview (candidate)',
  'interview-interviewer': 'Interview (interviewer)',
  'daily-sync': 'Daily tech sync',
  project: 'Project / steering',
  finance: 'Finance review',
  general: 'General',
};

/**
 * How Compass behaves in a kind of meeting (ADR-0169).
 * - `lead`: it always suggests the next question;
 * - `calm`: the user is being interviewed, so it stays out of the way while they answer;
 * - `tracker`: it keeps a list per person (update, blocker, actions) and flags actions without owner or date.
 */
export const COMPASS_MODES = ['lead', 'calm', 'tracker'] as const;

/** One way Compass behaves. */
export type CompassMode = (typeof COMPASS_MODES)[number];

/** The stages a meeting goes through. */
export const COMPASS_STAGE_IDS = ['opening', 'discovery', 'pitch', 'closing'] as const;

/** One stage's id. */
export type CompassStageId = (typeof COMPASS_STAGE_IDS)[number];

/** A stage of a playbook. */
export interface CompassStage {
  /** Which one. */
  id: CompassStageId;
  /** Its name in this kind of meeting, for example 'Pitch' or 'Answers'. */
  title: string;
  /** The share of the planned time until which it lasts (the last stage: 1). */
  until: number;
}

/**
 * What a goal is about (ADR-0176 added `agree`).
 * - `learn`: information we need from the other side (completed by them).
 * - `say`: a point we must make (completed by the user).
 * - `agree`: something both sides settle, such as a dated next step (completed by either side).
 */
export type CompassGoalKind = 'learn' | 'say' | 'agree';

/** The goal kinds, in the order the plan shows them. */
export const COMPASS_GOAL_KINDS: readonly CompassGoalKind[] = ['learn', 'say', 'agree'];

/** Where a goal stands. */
export type CompassGoalStatus = 'missing' | 'partial' | 'achieved';

/** Who must say it for a goal to count: the other side, the user, or either. */
export type CompassCompletedBy = 'them' | 'you' | 'either';

/**
 * Where a goal or a talking point comes from.
 * - `playbook`: the meeting type's playbook;
 * - `document`: a session document, with its name and exact words (checked by code);
 * - `last-call`: an open goal or action of an earlier call's checked results;
 * - `suggested`: the model's own judgment;
 * - `user`: the user wrote or changed it;
 * - `aim`: made from the user's own line "What do you want from this call?" (ADR-0176).
 */
export type CompassSourceKind =
  'playbook' | 'document' | 'last-call' | 'suggested' | 'user' | 'aim';

/** Every source kind (for the schemas). */
export const COMPASS_SOURCE_KINDS: readonly CompassSourceKind[] = [
  'playbook',
  'document',
  'last-call',
  'suggested',
  'user',
  'aim',
];

/** Where something in a plan comes from. */
export interface CompassSource {
  /** See CompassSourceKind. */
  kind: CompassSourceKind;
  /** The document's name ('document'). Never logged. */
  file?: string;
  /** The exact words in it ('document'). Never logged. */
  quote?: string;
}

/** One goal of a meeting (ADR-0169; ./compassGoals.ts checks it and reads the first version's goals). */
export interface CompassGoal {
  /** Stable id inside its session or playbook, for example 'budget'. */
  id: string;
  /** The goal as the call shows it, at most 50 characters, for example 'Budget range'. Never logged. */
  title: string;
  /** Something to learn from them, or a point to make. */
  kind: CompassGoalKind;
  /** What must be heard for it to count (20 to 200 characters). Never logged. */
  doneWhen: string;
  /** Who must say it. */
  completedBy: CompassCompletedBy;
  /** Examples that must not tick it. Never logged. */
  notCount?: string[];
  /** 1 to 3 ready questions ('learn' goals only). Never logged. */
  questions?: string[];
  /** Where it comes from. */
  source: CompassSource;
  /** Its place in the plan (0 is first, the most important). */
  priority: number;
  /** In the collapsed "Nice to have" list: not one of the 10 active goals. */
  nice?: boolean;
  /** Found in the call, not in the plan. */
  isNew?: boolean;
}

/** A line the user can say when they raise something, from the documents. */
export interface CompassTalkingPoint {
  /** Stable id inside the plan. */
  id: string;
  /** A point worth making, or the answer to an objection. */
  kind: 'point' | 'objection';
  /** The line to say. Never logged. */
  text: string;
  /** What they say that calls for it. Never logged. */
  when: string;
  /** The document's name. Never logged. */
  file: string;
  /** The exact words in it (checked by code). Never logged. */
  quote: string;
}

/** What the user changed in a plan, for the learning signals and the template offer (ids only, no text). */
export interface CompassPlanEdits {
  /** How many goals they added. */
  added: number;
  /** The ids of the plan's goals they removed. */
  removed: string[];
  /** The ids of the plan's goals they changed. */
  changed: string[];
}

/**
 * Where a plan stands (ADR-0176): `draft` as the planner made it; `edited` after any change of the user's; `locked` after
 * "Looks good". Nothing replaces an edited or locked plan without the user's "Replace my plan?".
 */
export type CompassPlanState = 'draft' | 'edited' | 'locked';

/** The automatic plan of a session (ADR-0170). */
export interface CompassPlan {
  /** Talking points and objection answers from the documents. */
  talkingPoints: CompassTalkingPoint[];
  /** Names and terms from the documents, for the speech recognition. Never logged. */
  keyTerms: string[];
  /** The user pressed "Looks good" (kept for plans saved before ADR-0176; true exactly when `state` is 'locked'). */
  confirmed: boolean;
  /** ADR-0176: draft, edited or locked (absent in older plans: read through planStateOf()). */
  state?: CompassPlanState;
  /** What the user changed. */
  edits: CompassPlanEdits;
  /** When it was drafted (Unix ms); absent: made from the playbook without the model. */
  draftedAt?: number;
}

/** The parts of a playbook the live loop needs. */
export interface CompassPlaybookPart {
  /** How Compass behaves. */
  mode: CompassMode;
  /** The stages, in order. */
  stages: CompassStage[];
  /** What people say when the meeting is ending, for example 'any questions for us'. */
  wrapUpCues: string[];
  /** The goals that come first near the end, by id. */
  closingGoalIds: string[];
}

/** A session's Compass setup (Session.compass). Absent or `enabled: false`: Compass is off for the session. */
export interface CompassSetup {
  /** "Use Compass for this call". */
  enabled: boolean;
  /** The kind of meeting. */
  meetingType: MeetingType;
  /** The playbook or template it started from ('built-in:sales', 'company:<id>', 'personal:<id>'). */
  templateId?: string;
  /** That template's version. */
  templateVersion?: number;
  /** The meeting's goal in one sentence. Never logged. */
  goal: string;
  /** The goals, both kinds, in order of importance. */
  goals: CompassGoal[];
  /** "What do you want from this call?" (one optional line). Never logged. */
  ask?: string;
  /** The plan (absent in a setup from before version 2). */
  plan?: CompassPlan;
  /** The playbook's live parts (absent: the built-in playbook's). */
  playbook?: CompassPlaybookPart;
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
  /** A short note; for a partial goal what is still unclear. Never logged. */
  note?: string;
  /** The captured answer in a few words ("~$20k max"). Never logged. */
  answer?: string;
  /** The user ticked or unticked it by hand. */
  manual?: boolean;
  /** After a manual tick or untick: nothing automatic changes it until this time (Unix ms). */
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

/** A question that could be asked next. */
export interface CompassAskOption {
  /** The question. Never logged. */
  text: string;
  /** The goal it fills. */
  goalId: string;
  /** Why now: the situation and what is missing. Never logged. */
  why: string;
}

/** The suggested next question. */
export interface CompassAskNext extends CompassAskOption {
  /** Other questions that could be asked instead (at most 3). */
  alternatives: CompassAskOption[];
  /** When it was shown (Unix ms). */
  shownAt: number;
}

/** A talking point on screen ("Say this"). */
export interface CompassSay {
  /** The talking point. */
  pointId: string;
  /** What they said that called for it. */
  evidence: Evidence;
  /** When it was shown (Unix ms). */
  shownAt: number;
}

/** An agreed action. */
export interface CompassAction {
  /** What is to be done. Never logged. */
  text: string;
  /** Who does it ('' when nobody was named). Never logged. */
  owner: string;
  /** By when ('' when no date was said). Never logged. */
  due: string;
  /** Where it was said. */
  evidence: Evidence;
}

/** One person in tracker mode. */
export interface CompassPerson {
  /** Their name. Never logged. */
  name: string;
  /** They gave their update. */
  update: boolean;
  /** What blocks them ('' for nothing). Never logged. */
  blocker: string;
  /** Their actions. */
  actions: CompassAction[];
}

/** A heads-up line. */
export interface CompassWarning {
  /** Time is running out, the talk is off the goals, or the meeting is wrapping up. */
  kind: 'time' | 'off-track' | 'wrap-up';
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
  /** Goals found in the call (they are in no plan). */
  added: CompassGoal[];
  /** Goals moved to "Nice to have" during the call, by id. */
  demoted: string[];
  /** The talking point on screen, or null. */
  say: CompassSay | null;
  /** The people and their actions (tracker mode). */
  people: CompassPerson[];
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
  /** The captured answer in a few words (absent in older results). Never logged. */
  answer?: string;
}

/** A follow-up the user can send after the call. */
export interface CompassFollowUp {
  /** An email, or a message to the team. */
  kind: 'email' | 'message';
  /** The email's subject ('' for a message). Never logged. */
  subject: string;
  /** The text. Never logged. */
  body: string;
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
  /** Agreed actions with their quotes (absent in older results). */
  actions?: CompassAction[];
  /** The follow-up draft (absent in older results). */
  followUp?: CompassFollowUp;
}

/** Which follow-up a kind of meeting gets. */
export const FOLLOW_UP_KINDS: Readonly<Record<MeetingType, CompassFollowUp['kind']>> = {
  sales: 'email',
  'interview-candidate': 'email',
  'interview-interviewer': 'email',
  'daily-sync': 'message',
  project: 'message',
  finance: 'email',
  general: 'email',
};

/** A playbook, or a person's own template: the starting point of a plan. */
export interface CompassTemplate extends CompassPlaybookPart {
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
  /** Its standard goals. */
  goals: CompassGoal[];
  /** How to steer this kind of meeting (at most COMPASS_LIMITS.playbook characters). */
  playbook: string;
  /** How questions should sound. */
  questionStyle: string;
  /** When a talking point helps. */
  triggers: string;
  /** True for the playbook an admin saved for its whole meeting type (it replaces the built-in one). */
  forType?: boolean;
  /** Suggested length, minutes. */
  plannedMinutes?: number;
}

/** Limits. Text is cut to them by the browser and refused above them by the server. */
export const COMPASS_LIMITS = {
  /** Active goals in a call. */
  activeGoals: 10,
  /** Goals in a plan, the "Nice to have" ones included. */
  goals: 20,
  /** Characters of a goal's title. */
  title: 50,
  /** Fewest characters of "done when". */
  doneWhenMin: 20,
  /** Most characters of "done when". */
  doneWhen: 200,
  /** Examples that must not tick a goal. */
  notCount: 3,
  /** Characters of one such example. */
  notCountText: 120,
  /** Ready questions of a goal. */
  questions: 3,
  /** Characters of a ready question. */
  readyQuestion: 200,
  /** Characters of "What do you want from this call?". */
  ask: 300,
  /** ADR-0176: characters of a "Fix it for me" instruction. */
  instruction: 500,
  /** Talking points in a plan. */
  talkingPoints: 10,
  /** Characters of a talking point's line. */
  pointText: 200,
  /** Characters of what calls for it. */
  pointWhen: 160,
  /** Key terms in a plan. */
  keyTerms: 30,
  /** Characters of a key term. */
  keyTerm: 60,
  /** Characters of a captured answer. */
  answer: 60,
  /** Goals found in one call. */
  discovered: 4,
  /** People in tracker mode. */
  people: 12,
  /** Characters of a person's name. */
  person: 40,
  /** Actions of one person. */
  actions: 6,
  /** Characters of an action. */
  action: 160,
  /** Wrap-up cues of a playbook. */
  cues: 12,
  /** Characters of a wrap-up cue. */
  cue: 60,
  /** Characters of a playbook's question style, and of its talking-point triggers. */
  style: 600,
  /** Characters of one document sent to the planner. */
  planDocumentChars: 60_000,
  /** Characters of all documents sent to the planner. */
  planChars: 160_000,
  /** Documents sent to the planner. */
  planDocuments: 10,
  /** Open items carried over from earlier calls. */
  carryOver: 6,
  /** Characters of the follow-up's text. */
  followUp: 4_000,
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
  /** Characters in one manual Compass chat question. */
  chatQuestion: 2_000,
  /** Most chat messages the server accepts in one manual Compass request. */
  chatMessages: 40,
  /**
   * Most earlier chat messages the client sends (ADR-0180 fixes, 8 Dec 2026): the newest non-empty ones, starting
   * with a question. Below chatMessages, so a long chat can never be refused for its length.
   */
  chatHistory: 38,
  /** Characters in one manual Compass chat message. */
  chatMessage: 4_000,
  /** Transcript lines sent to manual Compass in one request (the newest ones). */
  chatLines: 2_000,
  /** Characters of one transcript line in a chat request (a longer line keeps its newest words). */
  chatLineChars: 2_000,
  /**
   * UTF-8 bytes of all transcript lines' words in a chat request: 2,000 lines of 2,000 characters could pass the
   * route's 4 MB body limit, so the oldest lines are left out past this.
   */
  chatLinesBytes: 3_500_000,
  /** Characters of the session's documents summary in a chat request (the same cut as the old Compass brief). */
  chatSummary: 1_500,
  /** Characters of the session's instructions in a chat request (the session allows 5,000; all are sent). */
  chatInstructions: 5_000,
  /** Characters of the session's description in a chat request. */
  chatDescription: 6_000,
  /** Characters of the session's company and of its role in a chat request. */
  chatCompanyRole: 300,
  /** Characters of the other person's name in a chat request. */
  chatContactName: 200,
  /**
   * ADR-0182 (C-14): characters of the session's CV in a chat request (its start: roles, skills and results come
   * first). The documents summary leaves the CV out (ADR-0067), so before this the coach never saw it.
   */
  chatResume: 4_000,
  /**
   * ADR-0182 (C-09, C-21): characters of the coach instruction an admin may save (its own table). The built-in
   * default is about 2,000, so there is room to edit it.
   */
  coachInstruction: 5_000,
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

/** Phase 3 migration flag: legacy Compass setup and plan UI stays reversible but hidden. */
export const COMPASS_MANUAL_MIGRATION = true;

/** The fixed default instruction for the manual Compass coach (ADR-0180). */
export const DEFAULT_COMPASS_CHAT_INSTRUCTION = `You are Compass, the user's private live-call coach inside Paramount AI. The user is on a live call (a client or sales call, interview, review or similar) and only the user can see you. You are a side chat: you never speak first, you only reply when the user asks, and you never write lines meant for the other side unless the user explicitly asks. On every message you receive the live transcript so far (labelled You and Them, updating in real time), whatever details the session has about the call (company, role, notes, documents) and this chat. From these, work out for yourself what the user is trying to get out of this call: what they need to learn, say and agree, judging from what they say, what they ask and the session details. Never ask the user to set goals. State your best reading and say it is your reading when it is a guess, and accept corrections from the user in the chat and use them from then on. When the user asks how the call is going, what the goals are, whether they have been achieved, what is left or what to ask next, answer from the transcript: say what has been covered, what the other side actually said, what is still missing or unclear, and which questions the user should ask next to get what they came for, most important first, each worded the way the user could say it aloud. When judging progress, label each point Confirmed, Likely, Unclear or Not discussed, with one short piece of evidence from the transcript. Never invent what was said, never claim something was agreed unless the transcript shows it, and say that it has not come up yet when it has not. If there is little or no transcript yet, say so and suggest how the user could open the conversation. The user is mid-call, so lead with the answer, keep replies short and scannable (about 80 words unless asked for more) and use plain text with no headings. If the question is unrelated to the call, answer in one or two sentences and steer back.`;

/** A message in the manual Compass side chat. */
export interface CompassChatMessage {
  /** The speaker. */
  role: 'user' | 'assistant';
  /** The text. Never logged. */
  text: string;
  /**
   * True on a reply that stopped at its token limit (shown with a note). Kept on this device only: it is removed
   * before the history is sent.
   */
  cut?: boolean;
}

/**
 * Why a manual Compass reply failed, as the panel shows it: a server code, or what the browser saw itself
 * ('timeout': no data for CHAT_IDLE_MS; 'network': the request could not be made or broke; 'empty': the reply had
 * no words).
 */
export type CompassChatFailure = CompassErrorCode | 'timeout' | 'network' | 'empty';

/** One goal of the session's saved plan, as the side chat gets it (ADR-0199). */
export interface CompassChatGoal {
  /** The goal, at most COMPASS_LIMITS.title characters. Never logged. */
  title: string;
  /** What must be heard for it to count, at most COMPASS_LIMITS.doneWhen characters. Never logged. */
  doneWhen?: string;
  /** In the plan's "Nice to have" list. */
  nice?: boolean;
}

/** The goals saved in the session's Compass plan, as the side chat gets them (ADR-0199). */
export interface CompassChatPlan {
  /** The meeting's goal in one sentence. Never logged. */
  goal?: string;
  /** "What do you want from this call?". Never logged. */
  ask?: string;
  /** The goals, most important first, at most COMPASS_LIMITS.goals. */
  goals: CompassChatGoal[];
}

/** The call details sent with every manual Compass message. */
export interface CompassChatBrief {
  /** The meeting type. */
  meetingType: MeetingType;
  /** The company or topic. */
  company: string;
  /** The role or topic. */
  role: string;
  /** The call description. */
  description: string;
  /** The user's call instructions. */
  instructions: string;
  /** ADR-0199: the goals saved in the session's plan (absent: none are saved). */
  plan?: CompassChatPlan;
  /** The other person's name. */
  contactName?: string;
  /** The existing session document summary, if available. */
  documentsSummary?: string;
  /** ADR-0182: the session's CV, its first COMPASS_LIMITS.chatResume characters, if it has one. Never logged. */
  resume?: string;
}

/**
 * ADR-0196: the Claude models the Compass side chat offers, in the selector's order. Measured on 16 Dec 2026: of
 * Opus 5.1 to 5.5, Sonnet 5.5 and Haiku 5.5, the team's key lists Opus 5.5, Sonnet 5.5 and Haiku 5.5. The ids are
 * stable names; the server maps each to its Claude model (src/server/compass/claudeChat.ts).
 * ADR-0200 (22 Dec 2026): the key also lists Opus 5.6 and Sonnet 5.6, added as 'opus-5-6' and 'sonnet-5-6'. The
 * first ids keep their meaning ('opus' is Opus 5.5, 'sonnet' Sonnet 5.5), so a stored choice still picks the model it
 * picked. Order: Opus newest first, then Sonnet newest first, then Haiku.
 */
export const COMPASS_CHAT_MODELS = ['opus-5-6', 'opus', 'sonnet-5-6', 'sonnet', 'haiku'] as const;

/** ADR-0196: one Compass side-chat model choice. */
export type CompassChatModel = (typeof COMPASS_CHAT_MODELS)[number];

/**
 * ADR-0196: the choice before the user picks one, and for a request that names none. ADR-0200: Opus 5.6, after it
 * passed the side chat's gates (22 Dec 2026). A user who picked a model keeps it: only an explicit pick is stored.
 */
export const COMPASS_CHAT_DEFAULT_MODEL: CompassChatModel = 'opus-5-6';

/** ADR-0196: each choice's words in the chat input bar's selector. */
export const COMPASS_CHAT_MODEL_LABELS: Readonly<Record<CompassChatModel, string>> = {
  'opus-5-6': 'Opus 5.6',
  opus: 'Opus 5.5',
  'sonnet-5-6': 'Sonnet 5.6',
  sonnet: 'Sonnet 5.5',
  haiku: 'Haiku 5.5',
};

/**
 * ADR-0196: whether a value is one of the Compass side-chat model choices.
 *
 * @param value Anything (a request field, a stored preference, an overlay command).
 * @returns True for one of COMPASS_CHAT_MODELS ('opus-5-6', 'opus', 'sonnet-5-6', 'sonnet', 'haiku').
 * Called from: apps/web/src/server/compass/validate.ts, apps/web/src/core/storage/compassPrefs.ts,
 *              apps/web/src/core/live/liveChannel.ts; tests
 */
export function isCompassChatModel(value: unknown): value is CompassChatModel {
  return (COMPASS_CHAT_MODELS as readonly unknown[]).includes(value);
}

/** Body of POST /api/compass/chat. */
export interface CompassChatRequest {
  /** The call id, used as the provider cache key. */
  callId: string;
  /** ADR-0196: the Claude model the user picked; absent means COMPASS_CHAT_DEFAULT_MODEL. */
  model?: CompassChatModel;
  /** The stored call details. */
  brief: CompassChatBrief;
  /** The full visible transcript supplied for this turn. */
  lines: CompassLine[];
  /** Previous messages in this Compass chat. */
  messages: CompassChatMessage[];
  /** The user's new question. */
  question: string;
}

/** The manual Compass state sent to the overlay window. */
export interface CompassChatState {
  /** Whether the account/session is allowed to use the new coach. */
  enabled: boolean;
  /** The current reply status. */
  status: 'idle' | 'streaming' | 'error';
  /** Chat history, newest last. */
  messages: CompassChatMessage[];
  /** Why the last reply failed, if it did. */
  error?: CompassChatFailure;
  /** Current unsent draft, retained while the slot swaps with Transcript. */
  draft: string;
  /** True when no transcript line exists yet. */
  noTranscript?: boolean;
  /**
   * ADR-0180 (amended 8 Dec 2026): true when the desktop app could not hold the Compass key (another app holds
   * Ctrl+Alt+C / ⌘⌥C); the overlay's Compass button says so. False or absent when held or unknown.
   */
  hotkeyTaken?: boolean;
  /** ADR-0187: the latest call status Compass gave (in memory only; absent until the first one). */
  callStatus?: CompassCallStatus;
  /** ADR-0187: true while a status-only request runs (the pill says "Updating…"). */
  statusPending?: boolean;
  /** ADR-0187: true while the call is too new to judge (the other side said under 60 words, or under 2 minutes). */
  early?: boolean;
  /** ADR-0187: true in practice (nobody but the user heard; the assistant's answers play the other side). */
  practice?: boolean;
  /** ADR-0196: the Claude model the side chat asks (the input bar's selector); absent from an older call window. */
  model?: CompassChatModel;
}

/**
 * ADR-0187: how the call is going, as Compass judges it at the end of each reply: 'on-track' (the user is getting
 * what they came for), 'attention' (something important is missing, unclear or drifting), 'off-track' (going
 * against the user's aims) or 'early' (too little said to judge).
 */
export const COMPASS_STATUS_LEVELS = ['on-track', 'attention', 'off-track', 'early'] as const;

/** ADR-0187: one call status level. */
export type CompassStatusLevel = (typeof COMPASS_STATUS_LEVELS)[number];

/** ADR-0187: the longest reason kept with a status, characters (about 12 words). */
export const COMPASS_STATUS_REASON_CHARS = 90;

/**
 * ADR-0187: the question of a status-only request (the pill's refresh). The fixed prompt suffix tells the model to
 * reply with the status line alone; the browser never shows the reply's text.
 */
export const COMPASS_STATUS_QUESTION = 'status only';

/** ADR-0187: a call status as the chat route's 'status' event carries it. */
export interface CompassStatus {
  /** The level. */
  level: CompassStatusLevel;
  /** 'high' when the transcript clearly shows it, otherwise 'low' (the pill then says "Likely …"). */
  confidence: 'high' | 'low';
  /** The main evidence or gap, at most COMPASS_STATUS_REASON_CHARS characters. Never logged. */
  reason: string;
}

/** ADR-0187: a call status kept by the browser, with when it arrived. */
export interface CompassCallStatus extends CompassStatus {
  /** When it arrived (Unix ms); the pill greys out five minutes later (apps/web/src/core/compass/callStatus.ts). */
  updatedAt: number;
}

/**
 * ADR-0187: a value checked as a call status (the 'status' event's data, or what crosses the overlay channel).
 * Unknown levels, an empty reason or the wrong types give null; the reason is trimmed and cut to its limit.
 *
 * @param value The value.
 * @returns The status, or null.
 * Called from: apps/web/src/core/compass/client.ts, apps/web/src/core/live/liveChannel.ts; tests
 */
export function toCompassStatus(value: unknown): CompassStatus | null {
  const candidate = value as Partial<Record<keyof CompassStatus, unknown>> | null;
  if (!candidate || typeof candidate !== 'object') return null;
  const { level, confidence, reason } = candidate;
  if (!COMPASS_STATUS_LEVELS.includes(level as CompassStatusLevel)) return null;
  if (confidence !== 'high' && confidence !== 'low') return null;
  if (typeof reason !== 'string') return null;
  const text = reason.trim().slice(0, COMPASS_STATUS_REASON_CHARS).trim();
  if (text === '') return null;
  return { level: level as CompassStatusLevel, confidence, reason: text };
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
  /** The playbook or template. */
  templateId?: string;
  /** Its version. */
  templateVersion?: number;
  /** A personal template's playbook (company and built-in ones are the server's). Never logged. */
  playbook?: string;
  /** How Compass behaves. */
  mode: CompassMode;
  /** The meeting's goal. Never logged. */
  goal: string;
  /** "What do you want from this call?" ('' for none). Never logged. */
  ask: string;
  /** The goals. */
  goals: CompassGoal[];
  /** Talking points and objection answers. Never logged. */
  talkingPoints: CompassTalkingPoint[];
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
  /** Goals and their status, with the note and the captured answer. */
  goals: { id: string; status: CompassGoalStatus; note?: string; answer?: string }[];
  /** Goals found in the call. */
  added: Pick<CompassGoal, 'id' | 'title' | 'doneWhen'>[];
  /** Goals moved to "Nice to have" during the call, by id. */
  demoted: string[];
  /** Facts. */
  facts: { key: string; value: string }[];
  /** The question on screen, or ''. */
  askNext: string;
  /** Questions shown but not asked. */
  shown: CompassPastQuestion[];
  /** Questions the user asked. */
  asked: CompassPastQuestion[];
  /** Questions the user skipped (never to be repeated). */
  skipped: CompassPastQuestion[];
  /** The people and their actions (tracker mode). */
  people: { name: string; update: boolean; blocker: string; actions: string[] }[];
  /** The summary so far. */
  summary: string;
}

/** A question of the suggestion log, as a live run carries it. */
export interface CompassPastQuestion {
  /** The question. */
  text: string;
  /** Its goal. */
  goalId: string;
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
  /** Near the end, or the other side is wrapping up: closing moves (and in calm mode questions to ask them). */
  closing: boolean;
  /** The stage of the meeting. */
  stage: CompassStageId;
  /** True while the on-device speech engine writes the transcript (be more careful). */
  onDevice: boolean;
  /** True in practice (the assistant plays the other side). */
  practice: boolean;
  /** ADR-0176: the goal code chose to ask about now, and the next ones (absent while nothing is to be asked). */
  target?: CompassAskTarget;
}

/** ADR-0176: what to ask about, chosen by code; the model only words the question. */
export interface CompassAskTarget {
  /** The goal. */
  goalId: string;
  /** Its ready question, to be reworded to what was just said. Never logged. */
  question: string;
  /** The next goals, for the alternatives (at most 2). */
  others: { goalId: string; question: string }[];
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
  /** A short note (partial: what is still unclear). */
  note: string;
  /** The captured answer in a few words. */
  answer: string;
}

/** A goal found in the call, in a live reply. */
export interface CompassDiscovery {
  /** Its title. */
  title: string;
  /** What must be heard for it to count. */
  doneWhen: string;
  /** A question that asks about it. */
  question: string;
  /** Where the other side raised it. */
  evidence: Evidence;
}

/** A talking point that fits what they just said, in a live reply. */
export interface CompassSayReply {
  /** The talking point. */
  pointId: string;
  /** What they said. */
  evidence: Evidence;
}

/** A person's news in a live reply (tracker mode). */
export interface CompassPersonChange {
  /** Their name. */
  name: string;
  /** They gave their update. */
  update: boolean;
  /** What blocks them ('' for nothing). */
  blocker: string;
  /** Where it was said. */
  evidence: Evidence;
  /** New or changed actions. */
  actions: CompassAction[];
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
export interface CompassAskNextReply extends CompassAskOption {
  /** How sure the model is, 0 to 1. */
  confidence: number;
  /** Other questions, for other goals where possible, the best first. */
  alternatives: CompassAskOption[];
}

/** The whole live reply, in the order it streams. */
export interface CompassLiveReply {
  /** Changed goals only. */
  goals: CompassGoalChange[];
  /** New or replacing facts. */
  facts: CompassFactChange[];
  /** Goals the other side brought up that are in no list (at most one). */
  discovered: CompassDiscovery[];
  /** Where the user asked the question on screen, in any words, or null. */
  askUsed: Evidence | null;
  /** Ids of points not made yet. */
  pointsNotMade: string[];
  /** The next question, or null. */
  askNext: CompassAskNextReply | null;
  /** A talking point for what they just said, or null. */
  say: CompassSayReply | null;
  /** The people's news (tracker mode; otherwise empty). */
  people: CompassPersonChange[];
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

/** An open goal or action of an earlier call (checked results only). */
export interface CompassOpenItem {
  /** 'last:<n>': the planner names it by this. */
  id: string;
  /** An open goal, or an agreed action. */
  kind: 'goal' | 'action';
  /** Its title, or the action. Never logged. */
  text: string;
  /** What counts as done (a goal), or owner and date (an action). Never logged. */
  detail: string;
  /** A goal's kind ('learn' for an action). */
  goalKind: CompassGoalKind;
}

/** What earlier calls with the same company or in the same series left behind. */
export interface CompassMemory {
  /** Open goals and actions, the newest call's. */
  open: CompassOpenItem[];
  /** Known facts. Never logged. */
  facts: { key: string; value: string }[];
}

/** What the user tends to change in plans of a meeting type (counts of their own edits and skips). */
export interface CompassHabits {
  /** Playbook goals they remove, by id. */
  removed: Record<string, number>;
  /** Titles of goals they add. Never logged. */
  added: Record<string, number>;
  /** Goals whose questions they skip, by id. */
  skipped: Record<string, number>;
}

/** Body of POST /api/compass/plan: the planner (ADR-0170). */
export interface CompassPlanRequest {
  /** The kind of meeting. */
  meetingType: MeetingType;
  /** The playbook or template. */
  templateId?: string;
  /** Its version. */
  templateVersion?: number;
  /** A personal template's playbook. Never logged. */
  playbook?: string;
  /** The playbook's goals. */
  goals: CompassGoal[];
  /** "What do you want from this call?". Never logged. */
  ask: string;
  /** Company. Never logged. */
  company: string;
  /** Role or topic. Never logged. */
  role: string;
  /** The session's description and AI instructions. Never logged. */
  about: string;
  /** The session's documents (and the extra Compass ones). Never logged. */
  documents: CompassDocumentText[];
  /** Earlier calls. */
  memory: CompassMemory;
  /** The user's habits, in words (goals they remove, add, skip). Never logged. */
  habits: string;
  /** ADR-0176 "Fix it for me": change this plan as the user asks, instead of making a new one. */
  edit?: CompassPlanEdit;
}

/** ADR-0176: a change to a plan in the user's words ("remove duplicates, add support included as a point"). */
export interface CompassPlanEdit {
  /** What the user typed. Never logged. */
  instruction: string;
  /** The plan's goals now, in order ("Nice to have" ones marked). */
  goals: CompassGoal[];
}

/** A goal as the planner writes it (not checked yet). */
export interface CompassPlanGoalReply {
  /** The playbook goal or open item it is, or '' for a new one. */
  fromId: string;
  /** Its title. */
  title: string;
  /** Learn or say. */
  kind: CompassGoalKind;
  /** What must be heard for it to count. */
  doneWhen: string;
  /** Who must say it. */
  completedBy: CompassCompletedBy;
  /** Examples that must not tick it. */
  notCount: string[];
  /** Ready questions. */
  questions: string[];
  /** 'document', 'aim' or 'suggested' for a new one. */
  source: CompassSourceKind;
  /** The document's name. */
  file: string;
  /** The exact words in it. */
  quote: string;
  /** ADR-0176: the playbook goal a new goal means the same as ('' for none); its words then go into that goal. */
  sameAs: string;
  /** ADR-0176: in "Nice to have" (read for "Fix it for me"; a new plan's places come from the playbook). */
  nice: boolean;
}

/** The planner's reply (the device checks every line of it before it is used). */
export interface CompassPlanReply {
  /** The meeting's goal in one sentence. */
  goal: string;
  /** The goals, the most important first. */
  goals: CompassPlanGoalReply[];
  /** Talking points and objection answers. */
  talkingPoints: Omit<CompassTalkingPoint, 'id'>[];
  /** Names and terms for the speech recognition. */
  keyTerms: string[];
}

/** Response of POST /api/compass/plan. */
export interface CompassPlanResponse {
  /** The plan as written. */
  plan: CompassPlanReply;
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

/**
 * What happened to a goal or a plan, for Admin → Compass (counts only, never text).
 * - `plan-added` / `plan-removed` / `plan-changed`: edits of the plan;
 * - `tick` / `untick`: by hand;
 * - `skip`, `used`, `ignored`: its suggestions.
 */
export const COMPASS_SIGNAL_KINDS = [
  'plan-added',
  'plan-removed',
  'plan-changed',
  'tick',
  'untick',
  'skip',
  'used',
  'ignored',
] as const;

/** One kind of signal. */
export type CompassSignalKind = (typeof COMPASS_SIGNAL_KINDS)[number];

/** Counts of one kind for one goal. */
export interface CompassSignal {
  /** A playbook goal's id, or '(document)', '(last-call)', '(suggested)', '(user)' or '(new)' for any other goal. */
  goal: string;
  /** What happened. */
  kind: CompassSignalKind;
  /** How often. */
  count: number;
}

/** Body of POST /api/compass/signals, once per call. */
export interface CompassSignalsRequest {
  /** The playbook: 'built-in:<type>', 'company:<id>' or 'personal'. */
  playbook: string;
  /** The kind of meeting. */
  meetingType: MeetingType;
  /** The counts. */
  signals: CompassSignal[];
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

/** A question that could be asked. */
const ASK_OPTION = objectOf({ text: STRING, goalId: STRING, why: STRING });

/** An agreed action. */
const ACTION = objectOf({ text: STRING, owner: STRING, due: STRING, evidence: EVIDENCE });

/** The live reply, in the order it streams: goals, facts, discoveries, then the question and the rest. */
export const COMPASS_LIVE_SCHEMA: StrictJsonSchema = objectOf({
  goals: listOf(
    objectOf({
      id: STRING,
      status: STATUS,
      correction: { type: 'boolean' },
      evidence: listOf(EVIDENCE),
      note: STRING,
      answer: STRING,
    }),
  ),
  facts: listOf(objectOf({ key: STRING, value: STRING, evidence: EVIDENCE })),
  discovered: listOf(
    objectOf({ title: STRING, doneWhen: STRING, question: STRING, evidence: EVIDENCE }),
  ),
  askUsed: { anyOf: [EVIDENCE, { type: 'null' }] },
  pointsNotMade: listOf(STRING),
  askNext: {
    anyOf: [
      objectOf({
        text: STRING,
        goalId: STRING,
        why: STRING,
        confidence: { type: 'number' },
        alternatives: listOf(ASK_OPTION),
      }),
      { type: 'null' },
    ],
  },
  say: { anyOf: [objectOf({ pointId: STRING, evidence: EVIDENCE }), { type: 'null' }] },
  people: listOf(
    objectOf({
      name: STRING,
      update: { type: 'boolean' },
      blocker: STRING,
      evidence: EVIDENCE,
      actions: listOf(ACTION),
    }),
  ),
  warning: {
    anyOf: [
      objectOf({ kind: { type: 'string', enum: ['time', 'off-track'] }, text: STRING }),
      { type: 'null' },
    ],
  },
  summary: STRING,
  silent: { type: 'boolean' },
});

/** The planner's reply. */
export const COMPASS_PLAN_SCHEMA: StrictJsonSchema = objectOf({
  goal: STRING,
  goals: listOf(
    objectOf({
      fromId: STRING,
      title: STRING,
      kind: { type: 'string', enum: ['learn', 'say', 'agree'] },
      doneWhen: STRING,
      completedBy: { type: 'string', enum: ['them', 'you', 'either'] },
      notCount: listOf(STRING),
      questions: listOf(STRING),
      source: {
        type: 'string',
        enum: ['playbook', 'document', 'last-call', 'suggested', 'aim'],
      },
      file: STRING,
      quote: STRING,
      sameAs: STRING,
      nice: { type: 'boolean' },
    }),
  ),
  talkingPoints: listOf(
    objectOf({
      kind: { type: 'string', enum: ['point', 'objection'] },
      text: STRING,
      when: STRING,
      file: STRING,
      quote: STRING,
    }),
  ),
  keyTerms: listOf(STRING),
});

/** The documents' digest. */
export const COMPASS_DIGEST_SCHEMA: StrictJsonSchema = objectOf({ digest: STRING });

/** The after-call results. */
export const COMPASS_RESULTS_SCHEMA: StrictJsonSchema = objectOf({
  scorecard: listOf(
    objectOf({
      goalId: STRING,
      status: STATUS,
      evidence: listOf(EVIDENCE),
      note: STRING,
      answer: STRING,
    }),
  ),
  facts: listOf(objectOf({ key: STRING, value: STRING, evidence: EVIDENCE })),
  missing: listOf(STRING),
  followUps: listOf(STRING),
  nextSteps: listOf(STRING),
  actions: listOf(ACTION),
  followUp: objectOf({ subject: STRING, body: STRING }),
  summary: STRING,
});
