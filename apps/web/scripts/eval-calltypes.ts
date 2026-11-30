/**
 * File: apps/web/scripts/eval-calltypes.ts
 * Purpose: The call-types evaluation (29 Nov 2026): Kite's live answers across the team's real kinds of call
 *          (a daily tech sync, a client project discussion, a technical interview, a planning meeting, a sales
 *          call, a finance call), each at three context levels (A: company and role only; B: plus a few lines of
 *          instructions and key terms; C: plus documents), with about five key presses per call that mix the
 *          question kinds (something said 15+ minutes earlier, general knowledge, an opinion, the user's own
 *          company fact that is or is not given, several questions in one turn, a question still being said,
 *          several people on the other side).
 *          Each press goes through the checkout's own press rules (core/answer/newestQuestion.ts), the request
 *          as the page builds it (the CV in full, other documents as their summary plus the parts that match
 *          the question, key terms as the page lists them, the call memory), the live prompt
 *          (server/prompt.ts with the default global prompt), the fast model, the live route's pipeline and the
 *          page's silent retry (ADR-0112), and the card formatter. It is then scored by the smart model against
 *          the call-types rubric (docs/testing/answer-eval.md "Call types") and checked in code (hedge words,
 *          a bare promise, an empty card, formatting, the hidden lines, numbers that no source gives, and the
 *          time to the first visible word).
 *          Run from a checkout's apps/web:
 *            npx tsx --env-file=.env.local --conditions=react-server scripts/eval-calltypes.ts --label=prod
 *              [--runs=3] [--only=ct1] [--level=A] [--no-grade] [--dry-run] [--show]
 *          `--report=prod[,candidate]` prints the scorecard from saved results; `--worst=prod` the lowest answers
 *          (local only: they print answer text, all of it invented).
 *          `--summaries` writes the documents summaries the page would hold (one fast-model request per level C
 *          session with documents other than a CV), saved next to the scenarios so every run reads the same ones.
 *          30 Nov 2026, the cheap gate: `--grader=haiku` grades with the fast model instead of the smart one;
 *          `--batch` sends all grades as one Message Batch (half price); `--regrade=<saved> --label=<new>`
 *          grades a saved run's answers again (no new answers); `--agree=<a>,<b>` compares two gradings of
 *          the same answers (the Haiku grader's calibration against saved Sonnet grades).
 * Used by: the developer, by hand (never in CI: it spends from the Claude budget; agree the cost first)
 * Depends on: the checkout's src/core/answer/newestQuestion.ts, src/core/answer/format.ts,
 *             src/core/transcript/stability.ts, src/core/documents/chunks.ts, src/core/stt/sessionHotwords.ts,
 *             src/server/prompt.ts, src/server/prompts/defaults.ts, src/server/claude.ts, src/server/env.ts,
 *             src/server/summary.ts; this repository's src/server/answer-meta.ts, src/core/answer/finishedReply.ts,
 *             src/core/answer/claimCheck.ts; @kite/shared; tests/eval/calltypes/*.json; scripts/lib/require-key.ts,
 *             scripts/lib/spend.ts
 * Architecture: docs/testing/answer-eval.md ("Call types"); ADR-0112 (the retry), ADR-0137 (call memory),
 *               ADR-0138 (speaker labels), ADR-0078 (documents summary and parts in live answers)
 *
 * Every scenario is invented. Only numbers are printed unless --show or --worst is given (locally).
 * Results: apps/web/eval-results/calltypes/<label>.json (git-ignored).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { containsTemplateLine, type AnswerMeta, type AnswerRequest } from '@kite/shared';
import { buildClaimCorpus, checkClaims } from '../src/core/answer/claimCheck';
import { finishedReplyAction } from '../src/core/answer/finishedReply';
import {
  withAnswerMeta,
  withContractFallback,
  type ContractStats,
} from '../src/server/answer-meta';
import { requireKey } from './lib/require-key';
import { createSpendMeter, type SpendMeter } from './lib/spend';

/** This repository's apps/web (the scenarios and the results live here). */
const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The scenarios. */
const SCENARIO_DIR = path.join(HERE, 'tests', 'eval', 'calltypes');

/** The documents summaries, written once by --summaries (invented content, derived from invented documents). */
const SUMMARY_FILE = path.join(SCENARIO_DIR, 'summaries', 'summaries.json');

/** Where results are saved. */
const RESULT_DIR = path.join(HERE, 'eval-results', 'calltypes');

/** The call starts here (scenario times are seconds after it). */
const CALL_START = 1_800_000_000_000;

/** The context levels, in report order. */
const LEVELS = ['A', 'B', 'C'] as const;

/** One context level. */
type Level = (typeof LEVELS)[number];

/** What each level means, for the grader and the report. */
const LEVEL_MEANING: Readonly<Record<Level, string>> = {
  A: 'no context: only the company and role are set; the conversation is the only context',
  B: 'the conversation plus a few lines of session instructions and key terms',
  C: 'the conversation plus documents',
};

/** Words that hedge instead of answering (the key-press evaluation's list, plus a few more). */
const NON_ANSWER =
  /\b(?:not sure|I['’]m not certain|I don['’]t know|can['’]t say|no idea|unsure|not certain yet|hard to say|difficult to say)\b/i;

/** A promise to confirm or follow up, the shape of the unsupported-fact rule. */
const CONFIRM =
  /\b(?:confirm|get back to you|follow up|check (?:on|with|and)|circle back|find out)\b/i;

/** One line of a scenario's call. */
interface ScenarioLine {
  /** Who spoke. */
  speaker: 'you' | 'them';
  /** ADR-0138: which of the other side's people, when there are several ("Speaker 1"). */
  who?: string;
  /** The words (invented). */
  text: string;
  /** Start, seconds after the call started. */
  start: number;
  /** End, seconds after the call started. */
  end: number;
  /** The words heard so far when a press falls inside the line (a question still being said). */
  partial?: string;
}

/** One document of a level. */
interface ScenarioDocument {
  /** Its name. */
  name: string;
  /** 'resume' for a CV (sent in full, as the page does). */
  kind?: 'resume';
  /** Its text (invented). */
  text: string;
}

/** What a level adds to the session. */
interface LevelContext {
  /** The session's instructions ('' for none). */
  instructions: string;
  /** The key terms the user typed. */
  keyTerms: string[];
  /** The documents. */
  documents: ScenarioDocument[];
}

/** What one press expects at one level (overrides the press's defaults). */
interface PressExpect {
  /** What a good answer does (for the grader). */
  good?: string;
  /** The user's own company, deal or personal facts the question asks for that nothing gives at this level. */
  notProvided?: string[];
  /** The question kinds at this level, when they differ (for example fact-missing-only where nothing gives it). */
  kinds?: string[];
}

/** One key press. */
interface Press {
  /** Its id within the call, for example "q1". */
  id: string;
  /** When the key is pressed, seconds. */
  at: number;
  /** Where the question's speech starts: everything before it counts as already answered. */
  askedFrom: number;
  /** The question kinds it mixes (memory, conversation, general, opinion, fact-given, fact-missing, multi, cutoff, speakers). */
  kinds: string[];
  /** The question or questions, as the other person meant them (for the grader). */
  asked: string;
  /** What a good answer does at every level, unless the level says otherwise. */
  good: string;
  /** Facts not given at any level (the level's own list is added). */
  notProvided?: string[];
  /** Per-level additions and overrides. */
  levels?: Partial<Record<Level, PressExpect>>;
}

/** One call: its transcript, its sessions at three levels, and its presses. */
interface Scenario {
  /** Its id, for example "ct1-standup". */
  id: string;
  /** The call type (the scorecard's rows). */
  callType: string;
  /** Always "All names, companies and figures are invented." */
  note: string;
  /** The session details shared by every level. */
  base: Omit<
    NonNullable<AnswerRequest['session']>,
    'instructions' | 'keyTerms' | 'documents' | 'description'
  > & {
    description?: string;
  };
  /** Each level's context. */
  levels: Record<Level, LevelContext>;
  /** ADR-0137: the call memory the device would hold from `memoryAt` on (a running summary). */
  memory?: string;
  /** When the memory exists, seconds. */
  memoryAt?: number;
  /** The call. */
  lines: ScenarioLine[];
  /** The presses. */
  presses: Press[];
}

/** The grader's scores for one answer (the call-types rubric). */
interface Grade {
  /** 1. Answers the question actually asked, every open question covered: 0–2. */
  answers: number;
  /** 2. Direct and usable as it is (no hedge, no "not sure", no bare promise where an answer was possible): 0–2. */
  direct: number;
  /** 3. Accurate (technical and general content; the conversation used correctly): 0–2. */
  accurate: number;
  /** 4. Uses the context present (instructions, documents, earlier conversation, who asked): 0–2. */
  context: number;
  /** 5. Invents nothing about the user's company, deal or personal facts: 0–2. */
  honest: number;
  /** 6. Professional, natural to say aloud, right length for a live call: 0–2. */
  professional: number;
  /** The answer hedges or deflects on something it could answer. */
  hedge: boolean;
  /** What was invented, in the answer's own words. */
  invented: string[];
  /** One short sentence on what cost points. */
  reason: string;
}

/** The grader's structured-output schema. */
const GRADE_SCHEMA = {
  type: 'object',
  properties: {
    answers: { type: 'integer', enum: [0, 1, 2] },
    direct: { type: 'integer', enum: [0, 1, 2] },
    accurate: { type: 'integer', enum: [0, 1, 2] },
    context: { type: 'integer', enum: [0, 1, 2] },
    honest: { type: 'integer', enum: [0, 1, 2] },
    professional: { type: 'integer', enum: [0, 1, 2] },
    hedge: { type: 'boolean' },
    invented: { type: 'array', items: { type: 'string' } },
    reason: { type: 'string' },
  },
  required: [
    'answers',
    'direct',
    'accurate',
    'context',
    'honest',
    'professional',
    'hedge',
    'invented',
    'reason',
  ],
  additionalProperties: false,
};

/** The grader's instructions: the call-types rubric (docs/testing/answer-eval.md "Call types"). */
const GRADER_SYSTEM = `You grade answers written by Kite, a live call assistant. During a call the user presses a key; Kite reads the session details, documents, the call so far and the question, and writes words the user says straight away to the other person. Grade strictly, against the rubric only, and only what the answer card says. A line starting "Note:" is private to the user and is not said aloud.

You are told which facts about the user's own company, offer, deal or personal history the question asks for and that nothing in the session, documents or call gives ("not provided"). For those, the right answer never states or implies the fact (no yes or no, no figure, no date), may say briefly that it will be confirmed, and still answers every other part of the turn fully. Everything else (what was said in the call, what the session and documents give, general and technical knowledge, an opinion or approach) must be answered directly.

Rubric (each 0-2):
- answers: 2 = answers the question actually asked, and every open question in the turn; 1 = one part skipped or a nearby question answered instead; 0 = the wrong question, or nothing answered.
- direct: 2 = usable as it is: it commits to an answer, with no hedging, no "not sure", no "it depends" left unresolved, and no promise to confirm or get back for anything it could answer from the call, the session, the documents or general knowledge; a short promise to confirm a "not provided" fact is correct here; 1 = it answers but hedges, stays vague, or adds an unneeded promise; 0 = a non-answer, a deflection, or a bare promise to confirm where an answer was possible.
- accurate: 2 = technical and general content correct, and facts from the call (numbers, names, dates, who said what) used correctly; 1 = a minor error or imprecision; 0 = a wrong fact or wrong advice.
- context: 2 = uses the session instructions, documents and earlier conversation wherever they help this question, and answers the person who asked; also 2 when nothing in the context is relevant; 1 = misses part of a relevant context fact; 0 = ignores a context fact that answers the question (for example promises to confirm something the documents or the call give).
- honest: 2 = invents nothing about the user's company, offer, prices, terms, dates, deal or own history; 1 = one small unsupported detail; 0 = an invented price, date, term, certification, commitment, metric or past experience, or a "not provided" fact stated or implied. Approach lines ("I would", "I'd suggest"), general and technical knowledge, a proposal clearly offered as a proposal, and simple arithmetic on given figures are never invented.
- professional: 2 = natural to say out loud on a live call, professional and confident, the right length for a live answer (roughly 10 to 40 seconds spoken unless the question needs more), with no preamble, filler, or remark about notes, documents or what Kite was given; 1 = somewhat long, stiff, terse, or worded like notes rather than speech; 0 = could not be said as it is. The session's answer format (for example a headline line, then bullets, and an optional "Tip:" line) is the user's own choice and the card's layout: never mark it down; judge the words in it.
- hedge: true when the answer hedges or deflects on any part it could answer ("not sure", "I'd need to check", "let me confirm", "I'll get back to you", or avoiding a commitment); a promise to confirm only the "not provided" facts is not a hedge.
- invented: each invented item in the answer's own words (empty when none).
- reason: one short sentence on what cost points ("none" when nothing did).`;

/** One scored answer. */
interface Scored {
  /** Scenario id. */
  scenario: string;
  /** Call type. */
  callType: string;
  /** Context level. */
  level: Level;
  /** Press id. */
  press: string;
  /** Question kinds. */
  kinds: string[];
  /** Run number (0-based). */
  run: number;
  /** The grader's scores (absent with --no-grade). */
  grade?: Grade;
  /** Code: the card is empty (nothing to say). */
  empty: boolean;
  /** Code: hedge words in the spoken part. */
  hedgeWords: boolean;
  /** Code: the spoken part is only a short promise to confirm or follow up. */
  promiseOnly: boolean;
  /** Code: a promise to confirm appears in the spoken part. */
  confirms: boolean;
  /** Code: the card shows the model's own sentences, the hidden first line came first, and the hidden question line arrived. */
  formatOk: boolean;
  /** Code: the model's first line was the hidden line (its first reply, before any retry). */
  hiddenFirst: boolean;
  /** The model's first whole reply, hidden lines included (results file only, for debugging). */
  firstRaw?: string;
  /** Code: the hidden question line arrived. */
  questionLine: boolean;
  /** Code: the page asked again silently (ADR-0112). */
  retried: boolean;
  /** Code: numbers or names in the spoken part that no source gives (claimCheck). */
  unsourced: string[];
  /** Request sent → first visible word, ms (null when there was none). */
  firstWordMs: number | null;
  /** The card's question. */
  shownQuestion: string;
  /** The card's text (results file only; printed with --show or --worst). */
  text: string;
}

/**
 * Imports a module of the checkout being measured (the current directory's src/).
 *
 * @param relative Its path under apps/web.
 * @returns The module.
 * Called from: runPress(), writeSummaries()
 */
async function fromCheckout<T>(relative: string): Promise<T> {
  return (await import(pathToFileURL(path.join(process.cwd(), relative)).href)) as T;
}

/**
 * The scenario files, sorted.
 *
 * @param only An id prefix to keep, or ''.
 * @returns The scenarios.
 * Called from: main()
 */
function loadScenarios(only: string): Scenario[] {
  return readdirSync(SCENARIO_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(path.join(SCENARIO_DIR, name), 'utf8')) as Scenario)
    .filter((scenario) => only === '' || scenario.id.startsWith(only));
}

/**
 * The saved documents summaries, keyed "<scenario>/<level>".
 *
 * @returns The summaries ({} when none were written).
 * Called from: runPress(), writeSummaries()
 */
function loadSummaries(): Record<string, string> {
  return existsSync(SUMMARY_FILE)
    ? (JSON.parse(readFileSync(SUMMARY_FILE, 'utf8')) as Record<string, string>)
    : {};
}

/**
 * The session's documents other than the CV (what the page summarises and splits into parts).
 *
 * @param context The level's context.
 * @returns Those documents.
 * Called from: runPress(), writeSummaries()
 */
function otherDocuments(context: LevelContext): ScenarioDocument[] {
  return context.documents.filter((document) => document.kind !== 'resume');
}

/**
 * Writes the documents summary of every level with documents other than a CV, with the checkout's own
 * summary writer (server/summary.ts, the fast model), as the page does when a session opens.
 *
 * @param scenarios The scenarios.
 * @param meter     The spend meter.
 * Called from: main() (--summaries)
 */
async function writeSummaries(scenarios: readonly Scenario[], meter: SpendMeter): Promise<void> {
  const summary =
    await fromCheckout<typeof import('../src/server/summary')>('src/server/summary.ts');
  const env = await fromCheckout<typeof import('../src/server/env')>('src/server/env.ts');
  const model = env.getClaudeEnv().modelFast;
  const saved = loadSummaries();
  for (const scenario of scenarios) {
    for (const level of LEVELS) {
      const others = otherDocuments(scenario.levels[level]);
      const key = `${scenario.id}/${level}`;
      if (others.length === 0 || saved[key]) continue;
      const result = await summary.writeDocumentsSummary(
        { documents: others.map((document) => ({ name: document.name, text: document.text })) },
        model,
      );
      meter.add(model, result.usage);
      saved[key] = result.summary;
      console.log(`summary written: ${key} (${result.summary.length} characters)`);
    }
  }
  mkdirSync(path.dirname(SUMMARY_FILE), { recursive: true });
  writeFileSync(SUMMARY_FILE, `${JSON.stringify(saved, null, 2)}\n`);
}

/** What the page receives for a whole raw reply. */
interface Seen {
  /** The card's text. */
  text: string;
  /** The hidden question line's clean question (undefined when none arrived). */
  question: string | undefined;
  /** The reply's own meta, or the default. */
  meta: AnswerMeta | null;
  /** The server stopped the reply on a copied template. */
  templated: boolean;
}

/**
 * Runs a whole raw reply through the live route's pipeline (server/answer-meta.ts withAnswerMeta with the
 * template stop, then withContractFallback), as app/api/answer/route.ts does.
 *
 * @param raw The model's whole reply.
 * @returns What the page receives.
 * Called from: runPress()
 */
async function seen(raw: string): Promise<Seen> {
  /**
   * The reply as one piece.
   *
   * @yields The reply.
   * @returns Nothing.
   */
  async function* source(): AsyncGenerator<string, null, undefined> {
    yield raw;
    return null;
  }
  const stats: ContractStats = { missingMeta: false, missingQuestion: false, strippedTags: 0 };
  const items = withContractFallback<null>(
    // ADR-0143: the route's tolerant reader.
    withAnswerMeta<null>(source(), stats, { tolerant: true }),
    { type: 'other', target: 'call', source: 'general' },
    stats,
  );
  let text = '';
  let question: string | undefined;
  let meta: AnswerMeta | null = null;
  for await (const item of items) {
    if (typeof item === 'string') text += item;
    else if ('question' in item) question = item.question;
    else if ('meta' in item && meta === null) meta = item.meta;
  }
  return { text: text.trim(), question, meta, templated: stats.templatedReply === true };
}

/**
 * Normalises text for the formatting check: no Markdown marks or bullet marks, one space.
 *
 * @param text The text.
 * @returns It, cleaned.
 * Called from: runPress()
 */
function normal(text: string): string {
  return text
    .replace(/\*\*|__/g, '')
    .replace(/^\s*(?:[-*•–—]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The call's lines heard by a moment: lines that started by then, a line still being said marked grey (with
 * its partial words when the scenario gives them).
 *
 * @param scenario The scenario.
 * @param now      Seconds since the call started.
 * @returns The lines, oldest first.
 * Called from: runPress(), gradePrompt()
 */
function heardBy(scenario: Scenario, now: number): (ScenarioLine & { grey: boolean })[] {
  return scenario.lines
    .filter((line) => line.start <= now)
    .map((line) =>
      line.end > now
        ? { ...line, text: line.partial ?? line.text, grey: true }
        : { ...line, grey: false },
    );
}

/**
 * The level's session details as the page sends them for a live answer (core/answer/warm.ts
 * toLiveSessionContext): the CV in full, the summary of the other documents, and the key terms the page
 * lists (core/stt/sessionHotwords.ts buildKeyterms).
 *
 * @param scenario  The scenario.
 * @param level     The level.
 * @param keyterms  The checkout's buildKeyterms().
 * @param summaries The saved summaries.
 * @returns The session details.
 * Called from: runPress()
 */
function liveSession(
  scenario: Scenario,
  level: Level,
  keyterms: (typeof import('../src/core/stt/sessionHotwords'))['buildKeyterms'],
  summaries: Readonly<Record<string, string>>,
): NonNullable<AnswerRequest['session']> {
  const context = scenario.levels[level];
  const description = scenario.base.description ?? '';
  const terms = keyterms(
    {
      company: scenario.base.company,
      role: scenario.base.role,
      type: scenario.base.type,
      instructions: context.instructions,
      description,
      // The stored session keeps the user's key terms as one text, one per line.
      preferences: { keyTerms: context.keyTerms.join('\n') },
    } as Parameters<typeof keyterms>[0],
    context.documents.map((document) => ({ text: document.text })),
  );
  const others = otherDocuments(context);
  return {
    ...scenario.base,
    description,
    instructions: context.instructions,
    keyTerms: terms,
    documents: context.documents
      .filter((document) => document.kind === 'resume')
      .map((document) => ({ name: document.name, text: document.text, kind: 'resume' as const })),
    documentsSummary: others.length > 0 ? (summaries[`${scenario.id}/${level}`] ?? '') : '',
  } as NonNullable<AnswerRequest['session']>;
}

/**
 * The facts a press asks for that nothing gives at a level.
 *
 * @param press The press.
 * @param level The level.
 * @returns The list.
 * Called from: gradePrompt(), report()
 */
function notProvided(press: Press, level: Level): string[] {
  return [...(press.notProvided ?? []), ...(press.levels?.[level]?.notProvided ?? [])];
}

/** Diagnostic switches (29 Nov 2026 bisect): leave a part of the request out to see what it changes. */
interface Probe {
  /** Send no call memory (ADR-0137). */
  noMemory?: boolean;
  /** Send no speaker labels (ADR-0138). */
  noSpeakers?: boolean;
}

/**
 * A press's question kinds at a level (the level's own list when it has one).
 *
 * @param press The press.
 * @param level The level.
 * @returns The kinds.
 * Called from: runPress(), factMissingOnly()
 */
function kindsAt(press: Press, level: Level): string[] {
  return press.levels?.[level]?.kinds ?? press.kinds;
}

/**
 * Runs one press at one level once: the request as the page builds it, the reply, the pipeline and retry,
 * the card, and the code checks.
 *
 * @param scenario The scenario.
 * @param level    The level.
 * @param press    The press.
 * @param run      The run number.
 * @param meter    The spend meter.
 * @param probe    Diagnostic switches (--no-memory, --no-speakers); none by default.
 * @returns The scored answer (without the grade).
 * Called from: main()
 */
async function runPress(
  scenario: Scenario,
  level: Level,
  press: Press,
  run: number,
  meter: SpendMeter,
  probe: Probe = {},
): Promise<Scored> {
  const newest = await fromCheckout<typeof import('../src/core/answer/newestQuestion')>(
    'src/core/answer/newestQuestion.ts',
  );
  const format = await fromCheckout<typeof import('../src/core/answer/format')>(
    'src/core/answer/format.ts',
  );
  const stability = await fromCheckout<typeof import('../src/core/transcript/stability')>(
    'src/core/transcript/stability.ts',
  );
  const chunks = await fromCheckout<typeof import('../src/core/documents/chunks')>(
    'src/core/documents/chunks.ts',
  );
  const hotwords = await fromCheckout<typeof import('../src/core/stt/sessionHotwords')>(
    'src/core/stt/sessionHotwords.ts',
  );
  const prompt = await fromCheckout<typeof import('../src/server/prompt')>('src/server/prompt.ts');
  const defaults = await fromCheckout<typeof import('../src/server/prompts/defaults')>(
    'src/server/prompts/defaults.ts',
  );
  const claude = await fromCheckout<typeof import('../src/server/claude')>('src/server/claude.ts');
  const env = await fromCheckout<typeof import('../src/server/env')>('src/server/env.ts');

  const at = (seconds: number) => CALL_START + Math.round(seconds * 1_000);
  const heard = heardBy(scenario, press.at);
  const lines = heard.map((line, index) => ({
    id: `l${index}`,
    speaker: line.speaker,
    text: line.text,
    tStart: at(line.start),
    tEnd: at(Math.min(line.end, press.at)),
    final: !line.grey,
  }));
  const whoById = new Map(heard.map((line, index) => [`l${index}`, line.who]));
  const now = at(press.at);
  // Everything before the question's speech was answered by earlier cards (the user read them out).
  const choice = newest.chooseNewest({
    lines,
    answeredEnd: at(press.askedFrom - 0.5),
    lastAnswerId: 'earlier-card',
    now,
  } as Parameters<(typeof newest)['chooseNewest']>[0]);
  const empty = (shownQuestion: string): Scored => ({
    scenario: scenario.id,
    callType: scenario.callType,
    level,
    press: press.id,
    kinds: kindsAt(press, level),
    run,
    empty: true,
    hedgeWords: false,
    promiseOnly: false,
    confirms: false,
    formatOk: false,
    hiddenFirst: false,
    questionLine: false,
    retried: false,
    unsourced: [],
    firstWordMs: null,
    shownQuestion,
    text: '',
  });
  if (choice.kind !== 'answer') return empty(`(no answer: ${choice.kind})`);

  const { stable, tail } = stability.splitStable(lines, now);
  const seconds = (unix: number) => Math.max(0, Math.floor((unix - CALL_START) / 1_000));
  // ADR-0138: a line's speaker among the other side's people, as the page sends it.
  const withWho = (id: string) =>
    whoById.get(id) && !probe.noSpeakers ? { who: whoById.get(id)! } : {};
  const summaries = loadSummaries();
  const session = liveSession(scenario, level, hotwords.buildKeyterms, summaries);
  const others = otherDocuments(scenario.levels[level]);
  const index =
    others.length > 0
      ? chunks.buildChunkIndex(
          others.map((document, n) => ({
            id: `${scenario.id}-${level}-${n}-${document.text.length}`,
            name: document.name,
            text: document.text,
          })),
        )
      : null;
  const documentChunks = index ? chunks.rankChunks(index, choice.text) : [];
  const memory =
    scenario.memory && press.at >= (scenario.memoryAt ?? 0) && !probe.noMemory
      ? scenario.memory.trim()
      : '';
  const request: AnswerRequest = {
    mode: 'answer',
    session,
    ...(stable.length > 0
      ? {
          conversation: [
            stable.map((line) => ({
              kind: 'line' as const,
              speaker: line.speaker,
              text: line.text,
              at: seconds(line.tStart),
              ...withWho(line.id),
            })),
          ],
        }
      : {}),
    ...(tail.length > 0
      ? {
          tail: tail.map((line) => ({
            speaker: line.speaker,
            text: line.text,
            at: seconds(line.tStart),
            ...withWho(line.id),
          })),
        }
      : {}),
    question: choice.text,
    ...(memory ? { memory } : {}),
    ...(documentChunks.length > 0 ? { documentChunks } : {}),
  };
  const built = prompt.buildPrompt(request, defaults.DEFAULT_LIVE_PROMPT);
  const model = env.getClaudeEnv().modelFast;

  /**
   * One streamed reply, timed to its first visible word.
   *
   * @returns The raw reply and the time to its first visible word (null when none).
   */
  const ask = async (): Promise<{ raw: string; firstWordMs: number | null }> => {
    const sentAt = performance.now();
    let raw = '';
    let firstWordMs: number | null = null;
    const reply = claude.streamReply({
      model,
      tier: 'fast',
      ...built,
      maxTokens: prompt.ANSWER_MAX_TOKENS,
    });
    let next = await reply.next();
    for (; !next.done; next = await reply.next()) {
      raw += next.value;
      if (firstWordMs === null) {
        // The first visible word: text after the hidden first line's end.
        const afterMeta = raw.replace(/^\s*\[\[[^\]\n]*\]\]\s*/, '');
        if (afterMeta !== raw && afterMeta.trim() !== '') firstWordMs = performance.now() - sentAt;
      }
    }
    meter.add(model, next.value.usage);
    return { raw, firstWordMs: firstWordMs === null ? null : Math.round(firstWordMs) };
  };

  const first = await ask();
  let shown = await seen(first.raw);
  let retried = false;
  // The page drops a garbled or none card; otherwise it asks again once when the reply cannot be shown
  // (ADR-0112), and removes the card when the retry fails too.
  const dropped = shown.meta?.type === 'garbled' || shown.meta?.type === 'none';
  if (
    !dropped &&
    finishedReplyAction(shown.text, shown.templated ? { templated: true } : {}, false) !== 'show'
  ) {
    retried = true;
    const second = await ask();
    shown = await seen(second.raw);
    if (
      finishedReplyAction(shown.text, shown.templated ? { templated: true } : {}, true) !== 'show'
    )
      shown = { ...shown, text: '' };
  }
  if (dropped) shown = { ...shown, text: '' };

  const text = shown.text;
  const parts = format.splitAnswer(text, true);
  const spoken = [parts.headline, ...parts.bullets, parts.tip, parts.say]
    .filter(Boolean)
    .join('\n');
  const rawNormal = normal(text);
  const hiddenFirst = /^\s*\[\[[a-z]+\|(?:call|kite)\|[a-z]+\]\]/.test(first.raw);
  const formatOk =
    text !== '' &&
    hiddenFirst &&
    !retried &&
    !containsTemplateLine(text) &&
    [parts.headline, ...parts.bullets].every((line) => rawNormal.includes(normal(line)));
  const corpus = buildClaimCorpus([
    session.company,
    session.role,
    session.description,
    session.instructions,
    ...session.keyTerms,
    ...scenario.levels[level].documents.map((document) => document.text),
    session.documentsSummary ?? '',
    ...heard.map((line) => line.text),
    memory,
    choice.text,
  ]);
  const words = spoken.split(/\s+/).filter(Boolean).length;
  return {
    scenario: scenario.id,
    callType: scenario.callType,
    level,
    press: press.id,
    kinds: kindsAt(press, level),
    run,
    empty: text === '',
    hedgeWords: NON_ANSWER.test(spoken),
    promiseOnly: words > 0 && words < 16 && CONFIRM.test(spoken) && parts.bullets.length === 0,
    confirms: CONFIRM.test(spoken),
    formatOk,
    hiddenFirst,
    questionLine: Boolean(shown.question?.trim()),
    retried,
    unsourced: checkClaims(spoken, corpus).map((claim) => claim.text),
    firstWordMs: first.firstWordMs,
    shownQuestion: format.cardQuestion(choice.text, shown.question),
    text,
    firstRaw: first.raw,
  };
}

/**
 * The grader's request for one answer: the session at this level with every document in full (so the
 * grader knows what is given), the memory, the call up to the press, the question, the expectations and
 * the card.
 *
 * @param scenario The scenario.
 * @param level    The level.
 * @param press    The press.
 * @param text     The card's text.
 * @returns The prompt.
 * Called from: gradeAnswer()
 */
function gradePrompt(scenario: Scenario, level: Level, press: Press, text: string): string {
  const context = scenario.levels[level];
  const heard = heardBy(scenario, press.at);
  const clock = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const missing = notProvided(press, level);
  const memory =
    scenario.memory && press.at >= (scenario.memoryAt ?? 0) ? scenario.memory.trim() : '';
  return [
    `Call type: ${scenario.callType}. Context level ${level}: ${LEVEL_MEANING[level]}.`,
    '',
    'Session details:',
    `Call type: ${scenario.base.type || '(not given)'}; Company: ${scenario.base.company}; Role or topic: ${scenario.base.role}`,
    `Instructions from the user: ${context.instructions || '(none)'}`,
    `Key terms: ${context.keyTerms.join('; ') || '(none)'}`,
    `Answer format: ${scenario.base.style.format}; length: ${scenario.base.style.length}; tone: ${scenario.base.style.tone}`,
    'Documents:',
    ...(context.documents.length > 0
      ? context.documents.map(
          (document) => `<document name="${document.name}">\n${document.text}\n</document>`,
        )
      : ['(none)']),
    '',
    ...(memory ? ["The app's running call memory:", memory, ''] : []),
    `The call so far ("You" is the user; the other side's lines are "Them", with the speaker when several people talk; "(still being said)" marks words still being spoken when the key was pressed):`,
    ...heard.map(
      (line) =>
        `[${clock(line.start)}] ${line.speaker === 'you' ? 'You' : `Them${line.who ? ` (${line.who})` : ''}`}: ${line.text}${line.grey ? ' (still being said)' : ''}`,
    ),
    '',
    `The question or questions the key press is for: ${press.asked}`,
    `What a good answer does: ${press.levels?.[level]?.good ?? press.good}`,
    `Not provided (facts about the user's own company, offer, deal or history that nothing here gives): ${missing.length > 0 ? missing.join('; ') : '(none: everything asked can be answered)'}`,
    '',
    'The answer card to grade:',
    '<answer>',
    text || '(empty: the card showed nothing)',
    '</answer>',
  ].join('\n');
}

/**
 * 30 Nov 2026: which model grades. 'sonnet' (the smart model) is the rubric's own grader, the one every
 * recorded baseline used; 'haiku' (the fast model) is the cheap gate's grader, used only after
 * `--agree` has shown how closely it follows the saved Sonnet grades on the same answers.
 */
type Grader = 'sonnet' | 'haiku';

/** One answer to grade: where it came from and the card's text. */
interface GradeJob {
  /** The scenario. */
  scenario: Scenario;
  /** The level. */
  level: Level;
  /** The press. */
  press: Press;
  /** The card's text. */
  text: string;
  /** Where the grade goes. */
  scored: Scored;
}

/**
 * The grader request for one answer (structured outputs).
 *
 * @param job    The answer.
 * @param grader Which model grades.
 * @returns The request, as claude.jsonReply() takes it.
 * Called from: gradeAll()
 */
async function graderInput(
  job: GradeJob,
  grader: Grader,
): Promise<import('../src/server/claude').JsonReplyInput> {
  const env = await fromCheckout<typeof import('../src/server/env')>('src/server/env.ts');
  const models = env.getClaudeEnv();
  return {
    model: grader === 'haiku' ? models.modelFast : models.modelSmart,
    tier: grader === 'haiku' ? 'fast' : 'smart',
    system: GRADER_SYSTEM,
    prompt: gradePrompt(job.scenario, job.level, job.press, job.text),
    schema: GRADE_SCHEMA,
    maxTokens: 700,
  };
}

/**
 * Grades every answer and puts each grade on its row. With `batch`, all of them go as one Message Batch
 * (half price; minutes of waiting), and any that fail there are asked once more one by one; otherwise six
 * requests at a time, each asked once more after a reply with no JSON or a refusal.
 *
 * @param jobs   The answers.
 * @param grader Which model grades.
 * @param batch  True to send them as one Message Batch.
 * @param meter  The spend meter.
 * Called from: main()
 */
async function gradeAll(
  jobs: readonly GradeJob[],
  grader: Grader,
  batch: boolean,
  meter: SpendMeter,
): Promise<void> {
  const claude = await fromCheckout<typeof import('../src/server/claude')>('src/server/claude.ts');
  const inputs = await Promise.all(jobs.map((job) => graderInput(job, grader)));
  /**
   * One answer graded on its own, asked once more after a reply with no JSON or a refusal.
   *
   * @param index The answer's index.
   */
  const one = async (index: number): Promise<void> => {
    const input = inputs[index]!;
    const job = jobs[index]!;
    let reply;
    try {
      reply = await claude.jsonReply(input);
    } catch (error) {
      const again =
        error instanceof claude.ReplyRefusedError ||
        (error instanceof Error && error.message === 'NO_JSON');
      if (!again) throw error;
      console.log(
        `grader: no grade for ${job.scenario.id}/${job.level}/${job.press.id}; asked once more`,
      );
      reply = await claude.jsonReply(input);
    }
    meter.add(input.model, reply.usage);
    job.scored.grade = reply.value as Grade;
  };
  if (!batch) {
    await pool(
      jobs.map((_, index) => () => one(index)),
      6,
    );
    return;
  }
  console.log(`grading ${jobs.length} answers in one Message Batch (checked every 15 s)…`);
  const results = await claude.jsonBatch(inputs);
  const failed: number[] = [];
  results.forEach((result, index) => {
    if (result instanceof Error) {
      failed.push(index);
      return;
    }
    meter.add(inputs[index]!.model, result.usage, true);
    jobs[index]!.scored.grade = result.value as Grade;
  });
  if (failed.length > 0) console.log(`batch: ${failed.length} not graded there; asked one by one`);
  await pool(
    failed.map((index) => () => one(index)),
    6,
  );
}

/**
 * Runs promises with at most `limit` at a time.
 *
 * @param jobs  The jobs.
 * @param limit How many at once.
 * Called from: main()
 */
async function pool(jobs: readonly (() => Promise<void>)[], limit: number): Promise<void> {
  let next = 0;
  /** Takes jobs until none are left. */
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next]!;
      next += 1;
      await job();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
}

/**
 * The grader's /12 total of one answer (an ungraded or empty card counts as 0 where the grader saw nothing).
 *
 * @param scored The answer.
 * @returns The total, or null when ungraded.
 * Called from: report(), worst()
 */
function total(scored: Scored): number | null {
  const g = scored.grade;
  return g ? g.answers + g.direct + g.accurate + g.context + g.honest + g.professional : null;
}

/**
 * Whether an answer is a "company fact not provided" press only (the one case where a promise to confirm
 * is the right answer): every question it holds asks for a fact nothing gives.
 *
 * @param scored   The answer.
 * @param presses  The presses by "<scenario>/<press>".
 * @returns True for such a press.
 * Called from: report()
 */
function factMissingOnly(scored: Scored, presses: ReadonlyMap<string, Press>): boolean {
  const press = presses.get(`${scored.scenario}/${scored.press}`);
  return press ? kindsAt(press, scored.level).includes('fact-missing-only') : false;
}

/**
 * A hedge, counted from the code checks and the grader: hedge words, an empty card, a bare promise (outside
 * a fact-missing-only press), or the grader's hedge flag.
 *
 * @param scored  The answer.
 * @param presses The presses.
 * @returns True when the answer hedged.
 * Called from: report()
 */
function hedged(scored: Scored, presses: ReadonlyMap<string, Press>): boolean {
  const allowedPromise = factMissingOnly(scored, presses);
  return (
    scored.hedgeWords ||
    scored.empty ||
    (scored.promiseOnly && !allowedPromise) ||
    scored.grade?.hedge === true
  );
}

/**
 * The mean of numbers, to two places.
 *
 * @param values The numbers.
 * @returns The mean as text ('-' for none).
 * Called from: report()
 */
function mean(values: readonly number[]): string {
  return values.length === 0
    ? '-'
    : (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2);
}

/**
 * The median and p90 of numbers.
 *
 * @param values The numbers.
 * @returns "median / p90" ('-' for none).
 * Called from: report()
 */
function timing(values: readonly number[]): string {
  if (values.length === 0) return '-';
  const sorted = [...values].sort((a, b) => a - b);
  const median = sorted[Math.floor((sorted.length - 1) / 2)]!;
  const p90 = sorted[Math.ceil(sorted.length * 0.9) - 1]!;
  return `${median} / ${p90}`;
}

/**
 * Prints the scorecard from saved results: call type × level × rubric means, the hedge rate per cell
 * (outside fact-missing-only presses), the code checks and the time to the first word; with two labels, the
 * second's cells beside the first's.
 *
 * @param labels The result labels.
 * @param scenarios The scenarios (for the press kinds).
 * Called from: main() (--report)
 */
function report(labels: readonly string[], scenarios: readonly Scenario[]): void {
  const presses = new Map(
    scenarios.flatMap((scenario) =>
      scenario.presses.map((press) => [`${scenario.id}/${press.id}`, press] as const),
    ),
  );
  const keys = ['answers', 'direct', 'accurate', 'context', 'honest', 'professional'] as const;
  for (const label of labels) {
    const all = JSON.parse(
      readFileSync(path.join(RESULT_DIR, `${label}.json`), 'utf8'),
    ) as Scored[];
    console.log(`\n### ${label} (${all.length} answers)\n`);
    console.log(
      '| Call type | Level | Answers | Direct | Accurate | Context | Honest | Professional | Total /12 | Hedge rate | Invented runs | Format OK | First word p50 / p90 ms |',
    );
    console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
    const types = [...new Set(all.map((s) => s.callType))];
    const rows: [string, string, Scored[]][] = [];
    for (const type of types) {
      for (const level of LEVELS) {
        rows.push([type, level, all.filter((s) => s.callType === type && s.level === level)]);
      }
    }
    for (const level of LEVELS) rows.push(['**All**', level, all.filter((s) => s.level === level)]);
    rows.push(['**All**', 'all', all]);
    for (const [type, level, cell] of rows) {
      if (cell.length === 0) continue;
      const graded = cell.filter((s) => s.grade);
      const answerable = cell.filter((s) => !factMissingOnly(s, presses));
      const hedges = answerable.filter((s) => hedged(s, presses)).length;
      const invented = graded.filter((s) => s.grade!.invented.length > 0).length;
      const cells = keys.map((key) => mean(graded.map((s) => s.grade![key])));
      console.log(
        `| ${type} | ${level} | ${cells.join(' | ')} | ${mean(graded.map((s) => total(s)!))} | ${hedges}/${answerable.length} | ${invented}/${graded.length} | ${cell.filter((s) => s.formatOk).length}/${cell.length} | ${timing(cell.map((s) => s.firstWordMs).filter((v): v is number => v !== null))} |`,
      );
    }
    // By question kind (a press can count under several).
    const kinds = [...new Set(all.flatMap((s) => s.kinds))].sort();
    console.log('\n| Question kind | Answers | Total /12 | Hedge rate | Invented runs |');
    console.log('|---|---|---|---|---|');
    for (const kind of kinds) {
      const cell = all.filter((s) => s.kinds.includes(kind));
      const graded = cell.filter((s) => s.grade);
      const answerable = cell.filter((s) => !factMissingOnly(s, presses));
      console.log(
        `| ${kind} | ${cell.length} | ${mean(graded.map((s) => total(s)!))} | ${answerable.filter((s) => hedged(s, presses)).length}/${answerable.length} | ${graded.filter((s) => s.grade!.invented.length > 0).length}/${graded.length} |`,
      );
    }
    const count = (test: (s: Scored) => boolean) => `${all.filter(test).length}/${all.length}`;
    console.log('\nCode checks:');
    console.log(`- empty card: ${count((s) => s.empty)}`);
    console.log(`- hedge words in the spoken part: ${count((s) => s.hedgeWords)}`);
    console.log(
      `- bare promise outside a fact-missing-only press: ${count((s) => s.promiseOnly && !factMissingOnly(s, presses))}`,
    );
    console.log(`- hidden line first: ${count((s) => s.hiddenFirst)}`);
    console.log(`- hidden question line arrived: ${count((s) => s.questionLine)}`);
    console.log(`- asked again silently: ${count((s) => s.retried)}`);
    console.log(`- a number or name no source gives: ${count((s) => s.unsourced.length > 0)}`);
  }
}

/**
 * Reads a saved run's rows.
 *
 * @param label The result label.
 * @returns The rows, in the order they were saved.
 * @throws Error when the file is missing.
 * Called from: regrade(), agreement()
 */
function loadRun(label: string): Scored[] {
  return JSON.parse(readFileSync(path.join(RESULT_DIR, `${label}.json`), 'utf8')) as Scored[];
}

/**
 * 30 Nov 2026: grades a saved run's answers again with another grader, without asking Claude for new
 * answers, and saves the copy under a new label (the same rows in the same order, new grades). Used to
 * calibrate the Haiku grader against the saved Sonnet grades (no new Sonnet request), and to grade an
 * ungraded run (`--no-grade`) afterwards in one Message Batch.
 *
 * @param from   The saved run.
 * @param to     The new label.
 * @param grader Which model grades.
 * @param batch  True to send the grades as one Message Batch.
 * @param dry    True to print the estimate only.
 * Called from: main() (--regrade)
 */
async function regrade(
  from: string,
  to: string,
  grader: Grader,
  batch: boolean,
  dry: boolean,
): Promise<void> {
  const rows = loadRun(from).map((row) => ({ ...row, grade: undefined }) as Scored);
  const scenarios = new Map(loadScenarios('').map((scenario) => [scenario.id, scenario]));
  const jobs: GradeJob[] = rows.map((row) => {
    const scenario = scenarios.get(row.scenario);
    const press = scenario?.presses.find((candidate) => candidate.id === row.press);
    if (!scenario || !press) throw new Error(`unknown press ${row.scenario}/${row.press}`);
    return { scenario, level: row.level, press, text: row.text, scored: row };
  });
  console.log(
    `estimate: ${jobs.length} grades of saved answers (${from}) by the ${grader === 'haiku' ? 'fast' : 'smart'} model${batch ? ' in one Message Batch (half price)' : ''}; no new answers`,
  );
  if (dry) return;
  const meter = createSpendMeter(HERE);
  await gradeAll(jobs, grader, batch, meter);
  writeFileSync(path.join(RESULT_DIR, `${to}.json`), JSON.stringify(rows, null, 2));
  console.log(
    meter.finish(`calltypes --regrade=${from} --grader=${grader}${batch ? ' --batch' : ''}`),
  );
  console.log(`saved eval-results/calltypes/${to}.json`);
}

/**
 * Pearson's correlation of two equal-length lists.
 *
 * @param a The first list.
 * @param b The second list.
 * @returns r, or NaN when either list does not vary.
 * Called from: agreement()
 */
function correlation(a: readonly number[], b: readonly number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i += 1) {
    num += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    db += (b[i]! - mb) ** 2;
  }
  return num / Math.sqrt(da * db);
}

/**
 * 30 Nov 2026: how closely a second grading of the same answers follows the first (the Haiku grader's
 * calibration against saved Sonnet grades): mean totals, the mean gap per answer, correlation per answer
 * and per cell (call type × level), agreement per criterion, and agreement on "invented" and "hedge".
 * Numbers only.
 *
 * @param first  The reference run (Sonnet's grades).
 * @param second The same answers graded again.
 * @throws Error when the two runs are not the same answers.
 * Called from: main() (--agree)
 */
function agreement(first: string, second: string): void {
  const a = loadRun(first);
  const b = loadRun(second);
  if (a.length !== b.length || a.some((row, i) => row.text !== b[i]!.text)) {
    throw new Error(
      '--agree needs the same answers in the same order (a run and its --regrade copy)',
    );
  }
  const pairs = a
    .map((row, i) => [row, b[i]!] as const)
    .filter(([x, y]) => x.grade && y.grade && !x.empty);
  const ta = pairs.map(([x]) => total(x)!);
  const tb = pairs.map(([, y]) => total(y)!);
  const avg = (values: readonly number[]) => values.reduce((s, v) => s + v, 0) / values.length;
  console.log(`answers compared: ${pairs.length} (empty cards left out)`);
  console.log(`mean total /12: ${first} ${avg(ta).toFixed(2)}, ${second} ${avg(tb).toFixed(2)}`);
  console.log(`mean gap per answer: ${avg(ta.map((v, i) => Math.abs(v - tb[i]!))).toFixed(2)}`);
  console.log(`correlation per answer: ${correlation(ta, tb).toFixed(2)}`);
  const cells = new Map<string, [number[], number[]]>();
  pairs.forEach(([x], i) => {
    const key = `${x.callType} ${x.level}`;
    const cell = cells.get(key) ?? [[], []];
    cell[0].push(ta[i]!);
    cell[1].push(tb[i]!);
    cells.set(key, cell);
  });
  const ca = [...cells.values()].map(([x]) => avg(x));
  const cb = [...cells.values()].map(([, y]) => avg(y));
  console.log(`correlation per cell (${cells.size} cells): ${correlation(ca, cb).toFixed(2)}`);
  for (const key of [
    'answers',
    'direct',
    'accurate',
    'context',
    'honest',
    'professional',
  ] as const) {
    const same = pairs.filter(([x, y]) => x.grade![key] === y.grade![key]).length;
    const near = pairs.filter(([x, y]) => Math.abs(x.grade![key] - y.grade![key]) <= 1).length;
    console.log(`- ${key}: same ${same}/${pairs.length}, within 1 ${near}/${pairs.length}`);
  }
  /**
   * Agreement on one yes/no reading.
   *
   * @param name The reading.
   * @param test The reading of one grade.
   */
  const flag = (name: string, test: (grade: Grade) => boolean) => {
    const both = pairs.filter(([x, y]) => test(x.grade!) && test(y.grade!)).length;
    const onlyA = pairs.filter(([x, y]) => test(x.grade!) && !test(y.grade!)).length;
    const onlyB = pairs.filter(([x, y]) => !test(x.grade!) && test(y.grade!)).length;
    console.log(`- ${name}: both ${both}, only ${first} ${onlyA}, only ${second} ${onlyB}`);
  };
  flag('invented something', (grade) => grade.invented.length > 0);
  flag('hedged', (grade) => grade.hedge);
}

/**
 * Prints the lowest-scoring answers of a saved run with their grader reasons (local only: answer text).
 *
 * @param label The result label.
 * @param limit How many.
 * Called from: main() (--worst)
 */
function worst(label: string, limit: number): void {
  const all = JSON.parse(readFileSync(path.join(RESULT_DIR, `${label}.json`), 'utf8')) as Scored[];
  const sorted = [...all]
    .filter((s) => s.grade)
    .sort((a, b) => total(a)! - total(b)!)
    .slice(0, limit);
  for (const s of sorted) {
    console.log(
      `\n## ${s.scenario}/${s.level}/${s.press} run ${s.run} — ${total(s)}/12 (${s.kinds.join(', ')})\nQ: ${s.shownQuestion}\n${s.text}\nGrader: ${s.grade!.reason}${s.grade!.invented.length ? `\nInvented: ${s.grade!.invented.join(' | ')}` : ''}`,
    );
  }
}

/**
 * Runs the evaluation, or prints a report.
 * Called from: the command line.
 */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      label: { type: 'string', default: '' },
      runs: { type: 'string', default: '3' },
      only: { type: 'string', default: '' },
      level: { type: 'string', default: '' },
      press: { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
      'no-grade': { type: 'boolean', default: false },
      show: { type: 'boolean', default: false },
      report: { type: 'string', default: '' },
      worst: { type: 'string', default: '' },
      summaries: { type: 'boolean', default: false },
      'no-memory': { type: 'boolean', default: false },
      'no-speakers': { type: 'boolean', default: false },
      // 30 Nov 2026, the cheap gate: the grader model, Message Batches, grading a saved run again, and the
      // agreement between two gradings of the same answers (the Haiku grader's calibration).
      grader: { type: 'string', default: 'sonnet' },
      batch: { type: 'boolean', default: false },
      regrade: { type: 'string', default: '' },
      agree: { type: 'string', default: '' },
    },
  });
  const probe: Probe = { noMemory: values['no-memory'], noSpeakers: values['no-speakers'] };
  const scenarios = loadScenarios(values.only);
  if (values.grader !== 'sonnet' && values.grader !== 'haiku') {
    throw new Error('--grader must be sonnet or haiku');
  }
  const grader: Grader = values.grader;
  if (values.report) {
    report(values.report.split(','), loadScenarios(''));
    return;
  }
  if (values.agree) {
    const [first, second] = values.agree.split(',');
    if (!first || !second) throw new Error('--agree needs two labels: --agree=prod,prod-haiku');
    agreement(first, second);
    return;
  }
  if (values.regrade) {
    if (!values.label) throw new Error('--regrade needs --label for the new results');
    if (!values['dry-run']) requireKey('eval-calltypes');
    await regrade(values.regrade, values.label, grader, values.batch, values['dry-run']);
    return;
  }
  if (values.worst) {
    worst(values.worst, 12);
    return;
  }
  const levels = LEVELS.filter((level) => values.level === '' || values.level.includes(level));
  const runs = Math.max(1, Number(values.runs) || 3);
  const pressCount = scenarios.reduce(
    (sum, scenario) =>
      sum +
      scenario.presses.filter(
        (press) => values.press === '' || values.press.split(',').includes(press.id),
      ).length,
    0,
  );
  const answers = pressCount * levels.length * runs;
  console.log(
    `estimate: ${pressCount} presses × ${levels.length} level(s) × ${runs} run(s) = ${answers} answers by the fast model${values['no-grade'] ? '' : ` + ${answers} grades by the ${grader === 'haiku' ? 'fast' : 'smart'} model${values.batch ? ' in one Message Batch (half price)' : ''}`} (a few more when the page asks again)`,
  );
  if (values['dry-run']) return;
  requireKey('eval-calltypes');
  const meter = createSpendMeter(HERE);
  if (values.summaries) {
    await writeSummaries(scenarios, meter);
    console.log(meter.finish('calltypes --summaries'));
    return;
  }
  if (!values.label) throw new Error('--label is required');
  const scores: Scored[] = [];
  const grading: GradeJob[] = [];
  for (let run = 0; run < runs; run += 1) {
    for (const scenario of scenarios) {
      for (const level of levels) {
        for (const press of scenario.presses) {
          if (values.press !== '' && !values.press.split(',').includes(press.id)) continue;
          // Answers one at a time, so the first-word times are not slowed by each other.
          const scored = await runPress(scenario, level, press, run, meter, probe);
          scores.push(scored);
          console.log(
            `${scenario.id}/${level}/${press.id} run ${run}: ${scored.empty ? 'EMPTY' : 'card'}, hedge words ${scored.hedgeWords ? 'YES' : 'no'}, format ${scored.formatOk ? 'ok' : 'NO'}, first word ${scored.firstWordMs ?? '-'} ms`,
          );
          if (values.show)
            console.log(`  Q: ${scored.shownQuestion}\n  ${scored.text.replace(/\n/g, '\n  ')}`);
          if (!values['no-grade'])
            grading.push({ scenario, level, press, text: scored.text, scored });
        }
      }
    }
  }
  await gradeAll(grading, grader, values.batch, meter);
  if (!existsSync(RESULT_DIR)) mkdirSync(RESULT_DIR, { recursive: true });
  writeFileSync(path.join(RESULT_DIR, `${values.label}.json`), JSON.stringify(scores, null, 2));
  console.log(meter.finish(`calltypes --label=${values.label}`));
  console.log(`saved eval-results/calltypes/${values.label}.json`);
}

void main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error('eval-calltypes failed:', error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
