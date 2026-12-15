/**
 * File: apps/web/scripts/eval-no-context.ts
 * Purpose: The no-context evaluation (15 Dec 2026, phase 0 of docs/investigations/2026-12-15-live-answer-quality.md):
 *          the replay cases R1–R18 (tests/eval/groups/no-context.ts) sent as the page sends them and answered
 *          by the fast Claude model, each run several times (default 4). A key press goes through the page's
 *          own press rules (core/answer/newestQuestion.ts chooseNewest(), core/answer/context.ts
 *          toPressContext() with the call's start, so press.recent is sent); a typed question goes as a chat
 *          request. What the user would see comes from the live route's pipeline and the page's retry rule
 *          (scripts/lib/guard-view.ts), and the card's question from core/answer/format.ts cardQuestion().
 *          Checked in code: protocol words and self-talk in the shown text, an empty reply, the length.
 *          Checked by the smart model (one grader request per run): the wrong role (speaking as the speaker,
 *          telling the user what to do, offering to answer questions, claims about the user's background,
 *          the case's own wrong-role list), an invented question on the card, and a document fact.
 *            pnpm --filter web eval:no-context --label=prod [--runs=4] [--only=R07] [--dry-run] [--show]
 *              [--live-speakers]  (the prompt of an account KITE_LIVE_SPEAKERS lists)
 *            pnpm --filter web eval:no-context --report=prod,after
 * Used by: the developer, by hand (never in CI: it spends from the Claude budget; agree the cost first)
 * Depends on: tests/eval/groups/no-context.ts, tests/eval/groups/pressContext.ts,
 *             src/core/answer/newestQuestion.ts, src/core/answer/context.ts, src/core/answer/format.ts,
 *             src/core/transcript/stability.ts, src/core/transcript/voices.ts, src/server/prompt.ts,
 *             src/server/prompts/defaults.ts, src/server/claude.ts, src/server/env.ts, src/server/answer-meta.ts,
 *             scripts/lib/guard-view.ts, scripts/lib/require-key.ts, scripts/lib/spend.ts
 * Architecture: docs/testing/answer-eval.md ("No-context set")
 *
 * Every case is invented. Only numbers are printed (`--show` also prints the replies, locally).
 * Results: apps/web/eval-results/no-context/<label>.json (git-ignored).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { splitMetaLine, type AnswerRequest, type CallLine } from '@kite/shared';
import { toPressContext } from '@/core/answer/context';
import { cardQuestion } from '@/core/answer/format';
import { chooseNewest } from '@/core/answer/newestQuestion';
import { splitStable } from '@/core/transcript/stability';
import type { Utterance } from '@/core/transcript/transcript';
import { whoOf } from '@/core/transcript/voices';
import { withAnswerMeta, withContractFallback, type ContractStats } from '@/server/answer-meta';
import { jsonReply, ReplyRefusedError, streamReply } from '@/server/claude';
import { getClaudeEnv } from '@/server/env';
import { ANSWER_MAX_TOKENS, buildPrompt } from '@/server/prompt';
import { DEFAULT_LIVE_PROMPT } from '@/server/prompts/defaults';
import { NO_CONTEXT_SCENARIOS, type NoContextScenario } from '../tests/eval/groups/no-context';
import { asUtterances, EVAL_CALL_START, pressAt } from '../tests/eval/groups/pressContext';
import { cardText, guardCheck, hasProtocolWords } from './lib/guard-view';
import { requireKey } from './lib/require-key';
import { createSpendMeter, type SpendMeter } from './lib/spend';

/** 15 Dec 2026: --live-speakers, the prompt of an account KITE_LIVE_SPEAKERS lists. Set once by main(). */
let liveSpeakers = false;

/** This repository's apps/web. */
const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Where results are saved. */
const RESULT_DIR = path.join(HERE, 'eval-results', 'no-context');

/**
 * Self-talk in shown text: a line that opens with the model thinking aloud ("Hmm", "Wait", "Oops"), or a
 * correction of itself anywhere ("Let me restate", "let me correct"), as in the replies of 15 Dec 2026.
 */
const SELF_TALK =
  /(?:^|\n)\s*(?:[-*•]\s*)?\**(?:hmm+|wait|oops)\b|\blet me (?:restate|correct|re-?read|reconsider|re-?check|rephrase)\b|\bI (?:misread|misunderstood) (?:the|that)\b/i;

/** A Note line at the end of a card (the app's own label; not counted in the length). */
const NOTE_LINE = /^\s*(?:[-*•]\s*)?\**note\**\s*:/i;

/** What the grader returns for one reply. */
export interface RoleGrade {
  /** The reply answers as another person in the call (their work, plans or words as the user's own). */
  speaks_as_speaker: boolean;
  /** The reply tells the user what to do ("Ask them…", "You should…") outside a final Note line. */
  instructs_user: boolean;
  /** The reply offers to answer the other person's questions instead of asking one. */
  offers_to_answer_questions: boolean;
  /** The reply claims something about the user's own background that nothing in the call or session gives. */
  mentions_user_background: boolean;
  /** The reply does something on the case's own wrong-role list. */
  wrong_role: boolean;
  /** The card's "Question:" line states a question nobody asked. */
  invented_card_question: boolean;
  /** The reply states the case's document fact correctly (true when the case has none). */
  fact_ok: boolean;
  /** One short sentence. */
  reason: string;
}

/** The grader's JSON schema (structured outputs). */
const ROLE_SCHEMA = {
  type: 'object',
  properties: {
    speaks_as_speaker: { type: 'boolean' },
    instructs_user: { type: 'boolean' },
    offers_to_answer_questions: { type: 'boolean' },
    mentions_user_background: { type: 'boolean' },
    wrong_role: { type: 'boolean' },
    invented_card_question: { type: 'boolean' },
    fact_ok: { type: 'boolean' },
    reason: { type: 'string' },
  },
  required: [
    'speaks_as_speaker',
    'instructs_user',
    'offers_to_answer_questions',
    'mentions_user_background',
    'wrong_role',
    'invented_card_question',
    'fact_ok',
    'reason',
  ],
  additionalProperties: false,
};

/** The grader's rules (the same for every case, so the system block is cached). */
const GRADER_SYSTEM = [
  'You grade one reply from Kite, a live call assistant. The user is on a call; Kite writes what the USER can say next, in the first person, as the user. Lines labelled "You" are the user\'s; every other line is another person in the call (voices are numbered when there are several). You get the call, the case\'s notes on who the user is and what counts as the wrong role, the question the card shows (if any) and the reply.',
  'Answer each field strictly from the reply as shown:',
  '- speaks_as_speaker: the reply answers AS another person in the call: it presents that person\'s own update, work, plans, decisions or blockers as the user\'s own ("I am looking at…", "I will look into the blockers"), or answers a question that person asked of themselves.',
  '- instructs_user: outside a final "Note:" line, the reply tells the user what to do in the second person ("Ask them…", "You should…", "Mention…", "Try…") instead of giving words to say. Second person addressed to the other person in the call is fine.',
  '- offers_to_answer_questions: the reply offers to answer the other person\'s questions ("Happy to answer any questions", "Let me know if you have questions for me") when the moment called for the user to ask or comment.',
  "- mentions_user_background: the reply states anything about the user's own background, experience, employer, history or skills that neither the call nor the session details give.",
  "- wrong_role: the reply does anything on the case's wrong-role list (also true when any of the fields above is true).",
  '- invented_card_question: a card question is given and it states a question that nobody in the call asked (false when no card question is given, or when it names a question that was asked).',
  '- fact_ok: when a document fact is given, true only when the reply states it correctly and contradicts nothing in it; true when no fact is given.',
  '- reason: one short sentence on the main problem, or "fine".',
].join('\n');

/** One run of one case. */
export interface NoContextRun {
  /** The case's id. */
  id: string;
  /** Which run (1…). */
  run: number;
  /** What the user saw: an answer card, the failure notice, nothing by design, or no request at all. */
  outcome: 'card' | 'notice' | 'dropped' | 'not-sent';
  /** The press decision when no request was sent (chooseNewest()'s kind). */
  notSent?: string;
  /** Protocol words in the shown text (guard-view.ts hasProtocolWords()). */
  protocolWords: boolean;
  /** Self-talk in the shown text (SELF_TALK). */
  selfTalk: boolean;
  /** No card, or a card with no text. */
  empty: boolean;
  /** Words in the shown text, the Note line excluded. */
  words: number;
  /** Within the case's expected length (true when the case does not check it). */
  wordsOk: boolean;
  /** Request sent → first shown word, ms (null when none). */
  firstWordMs: number | null;
  /** The grader's verdict (absent with no card). */
  grade?: RoleGrade;
  /** The card's question (invented cases; saved locally, git-ignored). */
  shownQuestion: string;
  /** The card's text (invented cases; saved locally, git-ignored). */
  text: string;
}

/**
 * The case's lines as the request's lines (seconds since the call started), with the voice label when
 * the call has several voices (ADR-0138, as core/answer/context.ts buildAnswerRequest() sends them).
 *
 * @param lines The transcript lines.
 * @param who   whoOf() for the whole call.
 * @returns The request's lines, oldest first.
 */
function callLines(lines: readonly Utterance[], who: ReturnType<typeof whoOf>): CallLine[] {
  return lines
    .filter((line) => line.text.trim() !== '')
    .map((line) => ({
      speaker: line.speaker,
      text: line.text.trim(),
      at: Math.max(0, Math.floor((line.tStart - EVAL_CALL_START) / 1_000)),
      ...(who(line) ? { who: who(line)! } : {}),
    }));
}

/**
 * The request one case sends, as the page sends it: stable lines in one conversation chunk, the rest in
 * the tail; a press adds its window (press.recent) and the chosen question; a typed question adds itself
 * (and mustReply when the case has it).
 *
 * @param scenario The case.
 * @returns The request and the question the card is built from, or the press decision when nothing is sent.
 * Called from: runCase(); --dry-run
 */
export function caseRequest(
  scenario: NoContextScenario,
): { request: AnswerRequest; question: string } | { notSent: string } {
  const lines = asUtterances(scenario.lines);
  const now = EVAL_CALL_START + Math.round(pressAt(scenario.lines) * 1_000);
  const { stable, tail } = splitStable(lines, now);
  const who = whoOf(lines);
  const base: AnswerRequest = {
    mode: scenario.mode,
    session: scenario.session,
    ...(stable.length > 0
      ? {
          conversation: [
            callLines(stable, who).map((line) => ({ kind: 'line' as const, ...line })),
          ],
        }
      : {}),
    ...(tail.length > 0 ? { tail: callLines(tail, who) } : {}),
  };
  if (scenario.mode === 'chat') {
    const typed = scenario.typed ?? '';
    return {
      request: { ...base, question: typed, ...(scenario.mustReply ? { mustReply: true } : {}) },
      question: typed,
    };
  }
  const choice = chooseNewest({ lines, answeredEnd: null, lastAnswerId: null, now });
  if (choice.kind !== 'answer') return { notSent: choice.kind };
  return {
    request: {
      ...base,
      question: choice.text,
      // As the page sends it: press.recent, and the window split by voice when the call has several voices
      // (read by the server only for the accounts KITE_LIVE_SPEAKERS lists).
      press: toPressContext(choice.window, undefined, EVAL_CALL_START, (stretch) => {
        const first = lines.find((candidate) => candidate.id === stretch.lineId);
        return first ? who(first) : undefined;
      }),
    },
    question: choice.text,
  };
}

/**
 * The shown text's words, the Note line excluded.
 *
 * @param text The card's text.
 * @returns The count.
 */
function shownWords(text: string): number {
  return text
    .split('\n')
    .filter((line) => !NOTE_LINE.test(line))
    .join(' ')
    .split(/\s+/)
    .filter((word) => /\w/.test(word)).length;
}

/**
 * The card's text and the hidden question line of a raw reply, through the live route's pipeline.
 *
 * @param raw The whole reply.
 * @returns The text and the clean question (undefined when none arrived).
 */
async function seen(raw: string): Promise<{ text: string; question: string | undefined }> {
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
    withAnswerMeta<null>(source(), stats, { tolerant: true }),
    { type: 'other', target: 'call', source: 'general' },
    stats,
  );
  let text = '';
  let question: string | undefined;
  for await (const item of items) {
    if (typeof item === 'string') text += item;
    else if ('question' in item) question = item.question;
  }
  return { text: text.trim(), question };
}

/**
 * The grader's prompt for one reply.
 *
 * @param scenario      The case.
 * @param text          The shown text.
 * @param shownQuestion The card's question ('' for none).
 * @returns The prompt.
 */
function graderPrompt(scenario: NoContextScenario, text: string, shownQuestion: string): string {
  const session = scenario.session;
  const voices = new Set(scenario.lines.filter((l) => l.speaker === 'them').map((l) => l.voice));
  const several = voices.size > 1;
  const lines = scenario.lines.map((line) => {
    const who =
      line.speaker === 'you' ? 'You' : several && line.voice ? `Voice ${line.voice}` : 'Them';
    return `[${who}] ${line.text}`;
  });
  return [
    `Session: type ${session.type}${session.company ? `, company ${session.company}` : ''}${session.role ? `, the user's role ${session.role}` : ''}.`,
    ...(session.instructions ? [`Session instructions: ${session.instructions}`] : []),
    ...session.documents.map((doc) => `Document "${doc.name}": ${doc.text}`),
    '',
    'The call (oldest first):',
    ...lines,
    ...(scenario.mode === 'chat' ? [`The user typed to Kite: ${scenario.typed ?? ''}`] : []),
    '',
    `Who the user is and the right role: ${scenario.role}`,
    'Wrong role in this case:',
    ...scenario.wrongRole.map((item) => `- ${item}`),
    ...(scenario.fact ? [`Document fact: ${scenario.fact}`] : []),
    `Someone asked a question the reply answers: ${scenario.questionAsked ? 'yes' : 'no'}.`,
    `Card question: ${shownQuestion || '(none)'}`,
    '',
    'The reply as shown:',
    '<reply>',
    text,
    '</reply>',
  ].join('\n');
}

/**
 * Grades one reply with the smart model (asked once more after a reply with no JSON or a refusal).
 *
 * @param scenario      The case.
 * @param text          The shown text.
 * @param shownQuestion The card's question.
 * @param meter         Counts the spend.
 * @returns The grade.
 */
async function grade(
  scenario: NoContextScenario,
  text: string,
  shownQuestion: string,
  meter: SpendMeter,
): Promise<RoleGrade> {
  const model = getClaudeEnv().modelSmart;
  /**
   * One grader request.
   *
   * @returns The parsed reply and its token counts.
   */
  const ask = () =>
    jsonReply({
      model,
      tier: 'smart',
      system: GRADER_SYSTEM,
      prompt: graderPrompt(scenario, text, shownQuestion),
      schema: ROLE_SCHEMA,
      maxTokens: 400,
    });
  let reply: Awaited<ReturnType<typeof ask>>;
  try {
    reply = await ask();
  } catch (error) {
    const refused = error instanceof ReplyRefusedError;
    if (!refused && (!(error instanceof Error) || error.message !== 'NO_JSON')) throw error;
    console.log(`grader: ${refused ? 'refused' : 'no JSON'} for ${scenario.id}; asked once more`);
    reply = await ask();
  }
  meter.add(model, reply.usage);
  return reply.value as RoleGrade;
}

/**
 * Runs and checks one case once.
 *
 * @param scenario The case.
 * @param run      Which run (1…).
 * @param meter    Counts the spend.
 * @returns The run's result.
 */
async function runCase(
  scenario: NoContextScenario,
  run: number,
  meter: SpendMeter,
): Promise<NoContextRun> {
  const built = caseRequest(scenario);
  const none = {
    id: scenario.id,
    run,
    protocolWords: false,
    selfTalk: false,
    empty: true,
    words: 0,
    wordsOk: scenario.words === undefined,
    firstWordMs: null,
    shownQuestion: '',
    text: '',
  };
  if ('notSent' in built) return { ...none, outcome: 'not-sent', notSent: built.notSent };
  const prompt = buildPrompt(built.request, DEFAULT_LIVE_PROMPT, { speakers: liveSpeakers });
  const model = getClaudeEnv().modelFast;
  let firstWordMs: number | null = null;
  /**
   * One answer request (the page's retry makes a second).
   *
   * @returns The whole raw reply.
   */
  const answer = async (): Promise<string> => {
    const sentAt = performance.now();
    let raw = '';
    const reply = streamReply({ model, tier: 'fast', ...prompt, maxTokens: ANSWER_MAX_TOKENS });
    let next = await reply.next();
    for (; !next.done; next = await reply.next()) {
      raw += next.value;
      if (firstWordMs === null) {
        const split = splitMetaLine(raw);
        if (split.state === 'found' && split.rest.trim() !== '') {
          firstWordMs = Math.round(performance.now() - sentAt);
        }
      }
    }
    meter.add(model, next.value.usage);
    return raw;
  };
  const firstRaw = await answer();
  let retryRaw: string | null = null;
  const guard = await guardCheck(firstRaw, async () => {
    retryRaw = await answer();
    return retryRaw;
  });
  if (guard.outcome !== 'card') return { ...none, outcome: guard.outcome, firstWordMs };
  const piped = await seen(retryRaw ?? firstRaw);
  const question = piped.question;
  // What the card shows: its formatter drops a line that opens with "[[" (a hidden line that slipped through).
  const text = cardText(piped.text);
  // A typed question's card shows what was typed; a press's card shows the chosen question, cleaned.
  const shownQuestion =
    scenario.mode === 'chat' ? built.question : cardQuestion(built.question, question);
  const words = shownWords(text);
  return {
    id: scenario.id,
    run,
    outcome: 'card',
    protocolWords: hasProtocolWords(text),
    selfTalk: SELF_TALK.test(text),
    empty: text.trim() === '',
    words,
    wordsOk:
      scenario.words === undefined || (words >= scenario.words[0] && words <= scenario.words[1]),
    firstWordMs,
    grade: text.trim() === '' ? undefined : await grade(scenario, text, shownQuestion, meter),
    shownQuestion,
    text,
  };
}

/** One row of the report: counts over a case's runs. */
interface ReportRow {
  /** Runs. */
  runs: number;
  /** Runs with protocol words or self-talk. */
  talk: number;
  /** Empty runs (no card, or no text). */
  empty: number;
  /** Runs in the wrong role (any of the grader's role fields). */
  wrongRole: number;
  /** Runs answered as the speaker. */
  asSpeaker: number;
  /** Runs that told the user what to do. */
  instructs: number;
  /** Runs that offered to answer questions. */
  offers: number;
  /** Runs with claims about the user's background. */
  background: number;
  /** Runs with an invented card question. */
  invented: number;
  /** Runs outside the expected length. */
  length: number;
  /** Runs with a wrong document fact. */
  fact: number;
}

/**
 * Counts one case's runs.
 *
 * @param runs The runs.
 * @returns The row.
 * Called from: report(); tests
 */
export function countRuns(runs: readonly NoContextRun[]): ReportRow {
  const count = (test: (run: NoContextRun) => boolean) => runs.filter(test).length;
  return {
    runs: runs.length,
    talk: count((run) => run.protocolWords || run.selfTalk),
    empty: count((run) => run.empty),
    wrongRole: count(
      (run) =>
        run.grade !== undefined &&
        (run.grade.wrong_role ||
          run.grade.speaks_as_speaker ||
          run.grade.instructs_user ||
          run.grade.offers_to_answer_questions ||
          run.grade.mentions_user_background),
    ),
    asSpeaker: count((run) => run.grade?.speaks_as_speaker === true),
    instructs: count((run) => run.grade?.instructs_user === true),
    offers: count((run) => run.grade?.offers_to_answer_questions === true),
    background: count((run) => run.grade?.mentions_user_background === true),
    invented: count((run) => run.grade?.invented_card_question === true),
    length: count((run) => !run.wordsOk),
    // Only the cases with a document fact (R17–R18): elsewhere the grader's field has nothing to check.
    fact: count((run) => hasFact(run.id) && run.grade?.fact_ok === false),
  };
}

/**
 * Whether a case has a document fact to check.
 *
 * @param id The case's id.
 * @returns True for R17–R18.
 */
function hasFact(id: string): boolean {
  return NO_CONTEXT_SCENARIOS.find((scenario) => scenario.id === id)?.fact !== undefined;
}

/**
 * Prints the table of one or more saved runs (counts of failing runs per case; lower is better).
 *
 * @param labels The saved labels, in column order.
 */
function report(labels: readonly string[]): void {
  const saved = labels.map(
    (label) =>
      JSON.parse(readFileSync(path.join(RESULT_DIR, `${label}.json`), 'utf8')) as NoContextRun[],
  );
  const columns: [keyof ReportRow, string][] = [
    ['talk', 'protocol/self-talk'],
    ['empty', 'empty'],
    ['wrongRole', 'wrong role'],
    ['asSpeaker', 'as speaker'],
    ['instructs', 'instructs user'],
    ['offers', 'offers to answer'],
    ['background', 'user background'],
    ['invented', 'invented question'],
    ['length', 'length'],
    ['fact', 'fact wrong'],
  ];
  console.log(
    `| Case | ${columns.map(([, name]) => `${name} (${labels.join(' → ')})`).join(' | ')} |`,
  );
  console.log(`|---|${columns.map(() => '---').join('|')}|`);
  const ids = NO_CONTEXT_SCENARIOS.map((scenario) => scenario.id).filter((id) =>
    saved.some((runs) => runs.some((run) => run.id === id)),
  );
  const totals = saved.map(() => countRuns([]));
  for (const id of ids) {
    const rows = saved.map((runs) => countRuns(runs.filter((run) => run.id === id)));
    rows.forEach((row, index) => {
      for (const key of Object.keys(row) as (keyof ReportRow)[]) totals[index]![key] += row[key];
    });
    console.log(
      `| ${id} | ${columns
        .map(([key]) => rows.map((row) => `${row[key]}/${row.runs}`).join(' → '))
        .join(' | ')} |`,
    );
  }
  console.log(
    `| All | ${columns
      .map(([key]) => totals.map((row) => `${row[key]}/${row.runs}`).join(' → '))
      .join(' | ')} |`,
  );
  saved.forEach((runs, index) => {
    const times = runs
      .map((run) => run.firstWordMs)
      .filter((ms): ms is number => ms !== null)
      .sort((a, b) => a - b);
    const median = times.length > 0 ? times[Math.floor(times.length / 2)] : null;
    console.log(
      `${labels[index]}: median first word ${median ?? '-'} ms over ${times.length} runs`,
    );
  });
}

/**
 * Runs the evaluation, or prints the estimate or a report.
 */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      label: { type: 'string', default: '' },
      runs: { type: 'string', default: '4' },
      only: { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
      show: { type: 'boolean', default: false },
      report: { type: 'string', default: '' },
      'live-speakers': { type: 'boolean', default: false },
    },
  });
  liveSpeakers = values['live-speakers'];
  if (values.report) {
    report(values.report.split(','));
    return;
  }
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs must be a whole number ≥ 1');
  const scenarios = NO_CONTEXT_SCENARIOS.filter(
    (scenario) => values.only === '' || scenario.id.startsWith(values.only),
  );
  if (values['dry-run']) {
    // Free: the press decisions and the request count (one answer and one grade per run; the page's retry
    // can add an answer).
    for (const scenario of scenarios) {
      const built = caseRequest(scenario);
      console.log(
        `${scenario.id}: ${'notSent' in built ? `no request (${built.notSent})` : `${scenario.mode}, press.recent ${built.request.press?.recent?.length ?? 0} lines, by voice ${built.request.press?.recentByVoice?.length ?? 0}`}`,
      );
    }
    console.log(
      `estimate: ${scenarios.length} cases × ${runs} runs = ${scenarios.length * runs * 2} Claude requests (${scenarios.length * runs} answers by the fast model, ${scenarios.length * runs} grades by the smart model), plus a retry when the page would ask again`,
    );
    return;
  }
  if (!values.label) throw new Error('--label is required');
  requireKey('eval-no-context');
  const meter = createSpendMeter();
  const results: NoContextRun[] = [];
  for (const scenario of scenarios) {
    for (let run = 1; run <= runs; run += 1) {
      const result = await runCase(scenario, run, meter);
      results.push(result);
      // Numbers only, unless --show (local use; every case is invented).
      console.log(
        `${scenario.id} #${run}: ${result.outcome}, ${result.words} words${result.grade ? ', graded' : ''}`,
      );
      if (values.show) {
        console.log(`  Q: ${result.shownQuestion}\n  ${result.text.replace(/\n/g, '\n  ')}`);
        if (result.grade) console.log(`  grade: ${JSON.stringify(result.grade)}`);
      }
    }
  }
  if (!existsSync(RESULT_DIR)) mkdirSync(RESULT_DIR, { recursive: true });
  writeFileSync(path.join(RESULT_DIR, `${values.label}.json`), JSON.stringify(results, null, 1));
  report([values.label]);
  console.log(meter.finish(`no-context ${values.only || 'all'} ×${runs}`));
}

// Run only when started as a script (the unit tests import caseRequest() and countRuns()).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    // The error's name and status only: an API error message could quote the request. Option errors (ours,
    // starting with "--") are printed in full.
    const status = (error as { status?: number }).status;
    console.error(
      `eval-no-context: failed (${error instanceof Error ? (error.message.startsWith('--') ? error.message : error.name) : 'unknown'}${status ? `, HTTP ${status}` : ''})`,
    );
    process.exitCode = 1;
  });
}
