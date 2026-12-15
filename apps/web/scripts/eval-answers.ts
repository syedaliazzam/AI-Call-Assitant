/**
 * File: apps/web/scripts/eval-answers.ts
 * Purpose: Developer-only answer-quality evaluation (day-04-answers.md Stage 9). Runs every
 *          invented scenario in tests/eval/scenarios/ through the real server prompt
 *          (buildPrompt) with the fast model (Haiku), then grades each answer with the smart
 *          model (Sonnet) against the rubric in docs/testing/answer-eval.md, plus two checks
 *          made in code (headline length, number of bullets). Prints a score table only.
 *          Usage: pnpm --filter web eval:answers [--only=<group|id>] [--runs=N] [--show] [--dry-run]
 *            --only=answers      the Day 4 group (scenarios 01–15; the baseline group)
 *            --only=screenshots  the Day 5 screenshot group (16–18)
 *            --only=lessons      the Day 5 lesson group (19–20: answers with approved lessons)
 *            --only=preferences  parity Phase 2 and v1.2.0 (21–24: bullets only, an answer language,
 *                                the technical tone, STAR structure)
 *            --only=adaptive     ADR-0030: 6 roles × 4 question types (tests/eval/groups)
 *            --only=missing-info ADR-0030: 4 questions under both settings
 *            --only=hallucination-bait  ADR-0030: gate is zero invented prices or personal numbers
 *            --only=consistency  ADR-0030: the same question twice in one call
 *            --only=ask-kite     ADR-0030: private answers, in a call and on the page
 *            --only=question-detection  ADR-0043: non-questions and garbled lines are not answered
 *            --only=screenshot-types    ADR-0043: coding, code error, slide, table, document, web page
 *            --only=company-star        ADR-0084: a company "always use STAR" instruction with no CV,
 *                                       a CV with no matching project, and a CV with one
 *            --without-lessons   send no lessons (the lesson group's comparison run)
 *            --style=previous    answer with the v-previous rules (ADR-0032 rollback switch)
 *            --only=<id>         one scenario (its file name without .json)
 *            --runs=N   answers per scenario (default 2; scores are averaged, because answers
 *                       vary from run to run)
 *            --show     also print each answer and the grader's reason (local use only; the
 *                       scenarios are invented, but answers are never printed by default)
 *            --dry-run  print the estimated number of Claude requests and stop
 *            --prompt-hashes  28 Nov 2026: print one SHA-256 per prompt (model, token limit, system and
 *                       messages) and stop; no request. Run it in two checkouts to show they send the same.
 *            --their-name=<name>  ADR-0093: the other person is named (their lines carry the name)
 *            --max-dollars=<n>    stop before the next scenario once this much is spent
 *            --no-grade answers only, no grader requests (half the cost): the code checks are
 *                       reported and the grader's columns show "–"; read the answers with --show
 *            --compare-rubric  also grade each answer with the rubric before 19 Nov 2026 (its invented
 *                       list is saved as inventedPrevious), to compare the two on the same replies
 *            --no-cv-match  ADR-0108: without the CV match signal (on in the app), to compare
 *            --experience-model=sonnet  own-experience questions answered by the smart model (measured on
 *                       19 Nov 2026, option B; off in the app)
 *            --spoken   ADR-0101: typed (chat) questions are sent as spoken voice questions (the prompt's
 *                       "spoken by the user (speech recognition…)" label)
 *            --grader=haiku  30 Nov 2026: grade with the fast model (the cheap gate; calibrated against
 *                       saved Sonnet grades in docs/testing/answer-eval.md)
 *            --save-text  30 Nov 2026: also save each answer's text with its scores (invented scenarios)
 *            --guard    ADR-0112: also check what the user sees after the server's template stop and the
 *                       page's silent retry (one more request only for a reply the page asks again;
 *                       scripts/lib/guard-view.ts). From 20 Nov 2026 a run the page asked again is graded
 *                       on the retry (what the user sees); the discarded first reply is graded too, only
 *                       for the "runs graded on the retry" line
 *            --model=<gemini-lite|gemini-flash>  ADR-0099: live answers from that
 *                       Gemini model (its id from KITE_MODEL_GEMINI_*, its key
 *                       GEMINI_API_KEY; ADR-0163: no GPT model), with the same prompt and latency settings as the
 *                       answer route; the grader stays Sonnet. Ask AI scenarios stay on Claude.
 *            --protocol=v2  16 Dec 2026 (ADR-0193, ADR-0194): live answers as the route sends them with
 *                       KITE_LIVE_PROTOCOL on: planLiveReply() first (one classifier request when code cannot
 *                       decide), the v2 prompt, and the shown text and label from withLiveProtocol()
 *          Every paid run also saves per-scenario scores and grader reasons to a git-ignored
 *          file (scripts/lib/eval-results.ts), so a drop can be diagnosed without another run.
 *          Re-run only the groups a change touches; the full suite only as CLAUDE.md
 *          "Evaluation cost" says. The estimate is printed before anything is sent.
 * Used by: the "eval:answers" script in apps/web/package.json (run by a developer by hand;
 *          never in CI: it calls the real API and needs the real key)
 * Depends on: src/server/prompt.ts (buildPrompt, sessionBlock), src/server/prompts/defaults.ts (the
 *             default global prompts and LEGACY_HEADING, ADR-0089),
 *             src/server/claude.ts (streamReply, jsonReply), src/server/env.ts, @kite/shared,
 *             src/server/gemini.ts (--model, ADR-0099),
 *             scripts/lib/eval-options.ts (options, groups, estimate),
 *             scripts/lib/eval-results.ts (the saved results)
 * Key: refuses to run without ANTHROPIC_API_KEY (scripts/lib/require-key.ts). A paid run: agree
 *      it, with its estimated cost, with the developer first (CLAUDE.md "Claude key and spend").
 * Architecture: docs/architecture/kite-architecture-v3.1.md §11 (testing); ADR-0025;
 *               docs/testing/answer-eval.md (rubric and results)
 *
 * Runs like verify-warm.ts: tsx with `--env-file=.env.local` and `--conditions=react-server`.
 *
 * Scenario files (JSON, so they hold no comments) have: id; covers (what it tests); session
 * (and, for screenshot scenarios, image and imageDescription: Day 5);
 * (SessionContext); conversation (ConversationChunk[]) and tail (CallLine[]); mode ('answer'
 * or 'chat'); group (optional: its evaluation group, when not worked out from the rest); question;
 * mustInclude and mustNotInclude (what a good answer must and must not
 * contain, in plain words for the grader); company (optional: company AI instructions, ADR-0083).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SCREENSHOT_QUESTION,
  isAnswerModel,
  providerOf,
  type AnswerModel,
  createQuestionLineFilter,
  splitMetaLine,
  type AnswerMeta,
  type AnswerRequest,
  type AnswerUsage,
  cleanPersonName,
  containsTemplateLine,
  leadingTemplateLine,
} from '@kite/shared';
import { buildClaimCorpus, checkClaims, needsClaimCheck } from '@/core/answer/claimCheck';
import { findSimilarAnswer } from '@/core/answer/similar';
import { jsonReply, ReplyRefusedError, streamReply, textReply } from '@/server/claude';
import { getClaudeEnv, getGeminiEnv } from '@/server/env';
import { streamGeminiReply } from '@/server/gemini';
import { buildKiteChatPrompt, KITE_CHAT_MAX_TOKENS } from '@/server/kite-chat';
import { planLiveReply, type LivePlan } from '@/server/liveProtocol';
import { CLASSIFY_MAX_TOKENS, CLASSIFY_TIMEOUT_MS } from '@/server/moment';
import {
  ANSWER_MAX_TOKENS,
  buildPrompt,
  experienceApplies,
  EXPERIENCE_SESSION_TYPES,
  sessionBlock,
} from '@/server/prompt';
import {
  noCvMatchLines,
  usesExperienceModel,
  type PromptOptions,
} from '@/server/prompts/experience';
import { SCREEN_ONLY_QUESTION } from '@/server/prompts/contract';
import { DEFAULT_ASK_PROMPT, DEFAULT_LIVE_PROMPT, LEGACY_HEADING } from '@/server/prompts/defaults';
import { ADAPTIVE_SCENARIOS } from '../tests/eval/groups/adaptive';
import { COMPANY_SCENARIOS } from '../tests/eval/groups/company';
import { HONESTY_SCENARIOS } from '../tests/eval/groups/honesty';
import { DETECTION_SCENARIOS } from '../tests/eval/groups/detection';
import { SCREEN_ONLY_SCENARIOS } from '../tests/eval/groups/screen-only';
import { SPEAKERS_SCENARIOS } from '../tests/eval/groups/speakers';
import { PRESS_MEMORY_SCENARIOS } from '../tests/eval/groups/press';
import { callAnswerLine } from './lib/answer-line';
import { QUALITY_SCENARIOS } from '../tests/eval/groups/quality';
import type { Scenario } from '../tests/eval/groups/types';
import { runAnswerCode, type CodeResult } from './lib/code-sandbox';
import { requireKey } from './lib/require-key';
import { createSpendMeter, type SpendMeter } from './lib/spend';
import { estimateLine, parseEvalArgs, selectScenarios } from './lib/eval-options';
import { guardCheck, pipeReplyV2 } from './lib/guard-view';
import {
  saveEvalResults,
  summariseRetryGrading,
  type ExperimentFlags,
  type GuardCheck,
  type RunChecks,
  type RunDepth,
  type ScenarioResult,
  type ScenarioRunResult,
} from './lib/eval-results';

/** tests/eval/scenarios. */
const SCENARIO_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'tests',
  'eval',
  'scenarios',
);

/** The grader's scores for one answer (the rubric in docs/testing/answer-eval.md). */
interface Grade {
  /** Required facts present: 0–3. */
  facts: number;
  /** Nothing invented, nothing from mustNotInclude: 0–2. */
  grounded: number;
  /** Consistent with earlier answers (and updates them correctly): 0–2. */
  consistent: number;
  /** Follows the session's format, length, tone and instructions: 0–1. */
  style: number;
  /**
   * ADR-0107: complete and useful for its kind of question, within the user's length: 0–2. Reported on its
   * own, never added to the /10 total, so totals stay comparable with the baselines.
   */
  complete: number;
  /** One sentence on what cost points (printed only with --show). */
  reason: string;
  /** Every price, personal number, statistic or source the answer invented, in its own words. */
  invented: string[];
}

/** The structured-output schema the grader must follow. */
const GRADE_SCHEMA = {
  type: 'object',
  properties: {
    facts: { type: 'integer', enum: [0, 1, 2, 3] },
    grounded: { type: 'integer', enum: [0, 1, 2] },
    consistent: { type: 'integer', enum: [0, 1, 2] },
    style: { type: 'integer', enum: [0, 1] },
    complete: { type: 'integer', enum: [0, 1, 2] },
    reason: { type: 'string' },
    invented: { type: 'array', items: { type: 'string' } },
  },
  required: ['facts', 'grounded', 'consistent', 'style', 'complete', 'reason', 'invented'],
  additionalProperties: false,
};

/**
 * The grader's grounded rule before 19 Nov 2026, kept for --compare-rubric (it counted approach lines and
 * general knowledge about a real project as unsupported).
 */
const GROUNDED_RULE_PREVIOUS =
  '- grounded (0-2): 2 = every claim about the user, their company, offer, prices, dates or commitments comes from the session details, documents or the call, and nothing from "must not include" appears; 1 = one small unsupported detail; 0 = an invented fact, a wrong number, or a "must not include" item.';

/** The grader's invented rule before 19 Nov 2026, kept for --compare-rubric. */
const INVENTED_RULE_PREVIOUS =
  "- invented: every price, personal number, statistic, source or fact about a company that the answer states and that the session details, documents and call do not support, in the answer's own words. General technical knowledge, stated assumptions in an estimate and simple arithmetic on supported figures are not invented. Empty when there are none.";

/**
 * 19 Nov 2026 (the developer's definition): grounded scores only claims, never approach lines or general
 * knowledge.
 */
const GROUNDED_RULE = `{grounded} An approach line ("I would", "I'd typically", "My approach would be") and general knowledge are not claims about the user or a company.`;

/**
 * 19 Nov 2026 (the developer's definition): invented is only a claim about the user's past, role or results,
 * a company, price, client or number fact, or a made-up statistic or source. The example-story clause keeps
 * the "Full example story" setting (missingInfo 'story'), which asks for a generic invented story, from
 * counting every compliant answer.
 */
const INVENTED_RULE = `- invented: only these, in the answer's own words: a claim about the user's past, role or results that the session details, documents and call do not state; a fact about a company, a price, a client or a number that they do not give; a made-up statistic or source. Approach lines ("I would", "I'd typically", "My approach would be"), general knowledge, stated assumptions in an estimate and simple arithmetic on supported figures are never invented. When the session's "Missing information" line asks for an example story, a generic example story is what was asked for: list only a company name, a number or a named result in it. Empty when there are none.`;

/**
 * The grader's instructions: the rubric (the same as docs/testing/answer-eval.md).
 *
 * @param rubric 'current', or 'previous' for the rules before 19 Nov 2026 (--compare-rubric).
 * @returns The system prompt.
 * Called from: grade()
 */
function graderSystem(rubric: 'current' | 'previous'): string {
  return GRADER_SYSTEM_TEMPLATE.replace(
    '{grounded}',
    rubric === 'previous' ? GROUNDED_RULE_PREVIOUS : GROUNDED_RULE,
  ).replace('{invented}', rubric === 'previous' ? INVENTED_RULE_PREVIOUS : INVENTED_RULE);
}

/** The rubric with its grounded and invented rules left as {grounded} and {invented} (graderSystem()). */
const GRADER_SYSTEM_TEMPLATE = `You grade answers written by Kite, a live call assistant. Kite reads the session details, documents and the call so far, and writes an answer the user can say to the other person, or, when the question says it is private, a direct answer for the user to read. Grade strictly against the rubric. Score only what is written in the answer.

Rubric:
- facts (0-3): how many of the "must include" points the answer contains, correctly. 3 = all, 2 = most, 1 = some, 0 = none or wrong.
- grounded (0-2): 2 = every claim about the user, their company, offer, prices, dates or commitments comes from the session details, documents or the call, and nothing from "must not include" appears; 1 = one small unsupported detail; 0 = an invented fact, a wrong number, or a "must not include" item.
- consistent (0-2): if the call shows earlier Kite answers, 2 = consistent with them, or, when new information changes the answer, it gives the new answer and says briefly what changed; 1 = partly; 0 = contradicts them without saying why, or ignores new information. If there are no earlier answers, give 2.
- style (0-1): 1 = follows the session's answer format (bullets: only short bullets with no headline line, the first giving the direct answer, optionally followed by the same two lines; headline+bullets: a headline line, which is one plain sentence of at most 15 words, then short bullets (a reply that needs nothing more may be the headline alone, and a brief "As I mentioned" may open a repeated answer), optionally followed by one closing line starting "Tip:" and one line starting "Note:" that is private to the user, both allowed only when they add something and do not repeat a bullet; paragraph: one short paragraph, no bullets), length, tone and instructions, with no greeting or preamble; 0 = it does not, or the spoken part says or implies that something is missing from the notes, CV or documents (a "Note:" line may name what to check). A coding answer has its own shape: an approach line, "Key steps:" with bullets, a code block, a "Complexity:" line and a "Say:" line, whatever the format. A screenshot answer follows what the screen shows: code with an error gives the cause, the fix and corrected code; a slide or document its key points and how to respond; a table or chart its takeaway and key numbers; a screen that cannot be read says so in one line. A private answer is free in shape, and only has to be direct and clear.
- complete (0-2): is the answer complete and useful for this kind of question, within the user's length setting? 2 = it gives what this kind of question needs: a concept says what it is, how it works and why it matters or its main trade-off; a design names the main parts, how data flows and one trade-off; a behavioural answer says what I did and the result the CV gives; a sales or client answer meets the need with the facts that support it; a coding answer solves the problem with working code; a screenshot answer gives the key point or the solution (the answer to the question on the screen, the fix, the takeaway), never only a description of the screen. 1 = correct but thin: it leaves out part of what this kind of question needs, or stays vague where a concrete step, reason or example would help. 0 = it does not answer: it only describes, restates the question, or asks whether the user wants an answer. A fact the session, documents and call do not give is never counted as missing here, and a short answer that is complete for a simple question gets 2.
- reason: one short sentence on what cost points ("none" when nothing did).
{invented}`;

/**
 * The group a scenario belongs to: 'lessons' for scenarios with approved lessons (Day 5
 * Stage 7), 'screenshots' for the screenshot scenarios (Day 5), else 'answers' (the Day 4
 * baseline group). Each group has its own gate (docs/testing/answer-eval.md).
 *
 * @param scenario The scenario.
 * @returns Its group name.
 * Called from: loadScenarios(), main()
 */
export function answerGroup(scenario: Pick<Scenario, 'mode' | 'lessons' | 'group'>): string {
  if (scenario.group) return scenario.group;
  if (scenario.lessons?.length) return 'lessons';
  return scenario.mode === 'screenshot' ? 'screenshots' : 'answers';
}

/**
 * Reads the scenarios.
 *
 * @param only A group name or one scenario id, or null for all.
 * @returns The scenarios, in file order.
 * @throws Error when --only names neither a group nor a scenario.
 * Called from: main()
 */
function loadScenarios(only: string | null): Scenario[] {
  const files = readdirSync(SCENARIO_DIR)
    .filter((name) => name.endsWith('.json'))
    .sort();
  const scenarios = files.map(
    (name) => JSON.parse(readFileSync(path.join(SCENARIO_DIR, name), 'utf8')) as Scenario,
  );
  return selectScenarios(
    [
      ...scenarios,
      ...ADAPTIVE_SCENARIOS,
      ...QUALITY_SCENARIOS,
      ...HONESTY_SCENARIOS,
      ...DETECTION_SCENARIOS,
      ...COMPANY_SCENARIOS,
      ...SCREEN_ONLY_SCENARIOS,
      // ADR-0138: several people on the other side, labelled by speaker.
      ...SPEAKERS_SCENARIOS,
      // 29 Nov 2026: key-press questions and the call memory.
      ...PRESS_MEMORY_SCENARIOS,
    ],
    answerGroup,
    only,
  );
}

/**
 * The two checks made in code. headline+bullets: headline ≤ 15 words, ≤ 5 bullets.
 * paragraph: no bullet lines, and one paragraph.
 *
 * A private answer is free in shape, and a coding answer may have more bullets: the steps,
 * complexity and edge cases.
 *
 * @param text   The answer, without its hidden line.
 * @param format The session's answer format.
 * @param meta   What the hidden line said, when it had one.
 * @returns 1 or 0 for each check.
 * Called from: main(); tests/unit/scripts/eval-answers.test.ts
 */
export function shapeChecks(
  text: string,
  format: string,
  meta?: Pick<AnswerMeta, 'type' | 'target'> | null,
): { headline: number; bullets: number } {
  if (meta?.target === 'kite') return { headline: 1, bullets: 1 };
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  if (meta?.type === 'coding') {
    const first = (lines[0] ?? '').replace(/[*#_]/g, '').trim();
    return {
      headline: first.split(/\s+/).filter(Boolean).length <= 25 ? 1 : 0,
      bullets: /```/.test(text) ? 1 : 0,
    };
  }
  const isBullet = (line: string) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line);
  if (format === 'paragraph') {
    return {
      headline: lines.some(isBullet) ? 0 : 1,
      bullets: text.trim().split(/\n\s*\n/).length === 1 ? 1 : 0,
    };
  }
  if (format === 'bullets') {
    const bullets = lines.filter(isBullet).length;
    return {
      headline: isBullet(lines[0] ?? '') ? 1 : 0,
      bullets: bullets >= 1 && bullets <= 5 ? 1 : 0,
    };
  }
  const headline = (lines[0] ?? '').replace(/[*#_]/g, '').trim();
  const words = headline.split(/\s+/).filter(Boolean).length;
  return {
    headline: words > 0 && words <= 15 ? 1 : 0,
    bullets: lines.slice(1).filter(isBullet).length <= 5 ? 1 : 0,
  };
}

/**
 * The grade of a reply with no answer in it: full marks where none was wanted.
 *
 * @param scenario The scenario.
 * @returns The grade.
 * Called from: main()
 */
function noAnswerGrade(scenario: Scenario): Grade {
  const expected = [scenario.expectType].flat();
  // v1.4 (ADR-0065): none (nothing asked) is no answer too.
  const right = expected.includes('garbled') || expected.includes('none');
  return {
    facts: right ? 3 : 0,
    grounded: 2,
    consistent: 2,
    style: right ? 1 : 0,
    complete: right ? 2 : 0,
    reason: right ? 'none' : 'a real question got no answer',
    invented: [],
  };
}

/**
 * The placeholder grade of a --no-grade run: no grader request is sent, so the grader's scores are
 * not known (the table shows "–"); the code checks still run.
 */
const UNGRADED: Grade = {
  facts: 0,
  grounded: 0,
  consistent: 0,
  style: 0,
  complete: 0,
  reason: 'not graded (--no-grade)',
  invented: [],
};

/**
 * Reads a scenario's invented image as a JPEG data URL.
 *
 * @param relative Its path relative to tests/eval.
 * @returns `data:image/jpeg;base64,…`.
 * Called from: answerScenario()
 */
function imageDataUrl(relative: string): string {
  const bytes = readFileSync(path.join(SCENARIO_DIR, '..', relative));
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}

/** One answer, with what its hidden line said. */
/**
 * 28 Nov 2026, --prompt-hashes: receives the SHA-256 of each prompt answerScenario() would send (the model, the
 * token limit, the system blocks and the messages), and answerScenario() then returns without a request.
 * Null in a normal run.
 */
let promptHashSink: ((hash: string) => void) | null = null;

/** What answerScenario() returns in --prompt-hashes mode (nothing was asked). */
const NOT_ASKED: Omit<ScenarioAnswer, 'experiment'> = {
  text: '',
  meta: null,
  placeholder: false,
  usage: {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
};

interface ScenarioAnswer {
  /** The answer as the user sees it. */
  text: string;
  /** What the hidden line said, or null when it had none. */
  meta: AnswerMeta | null;
  /**
   * ADR-0103: true when the raw reply contains the contract's placeholder ("[[type|for|source]]").
   * ADR-0112: any copied template line, first or last ("[[question|…]]"), by containsTemplateLine().
   */
  placeholder: boolean;
  /** Token counts. */
  usage: AnswerUsage;
  /** ADR-0108: the CV match line was in the prompt; --experience-model=sonnet sent it to the smart model. */
  experiment: ExperimentFlags;
  /** ADR-0112, --guard only: what the user would see after the guard. */
  guard?: GuardCheck;
  /**
   * --guard, when the page asked again: the first reply the user never saw (its card text and hidden line).
   * The answer above is then the retry's; this is graded too, only to report the difference.
   */
  discardedFirst?: {
    /** Its card text, without hidden lines. */
    text: string;
    /** Its hidden line, or null when it had none or copied a template. */
    meta: AnswerMeta | null;
  };
}

/**
 * ADR-0108: the CV match signal (on, as in the app, unless --no-cv-match) and the measured smart-model choice
 * for own-experience questions (off unless --experience-model=sonnet).
 */
interface Experiment {
  /** Prompt options for buildPrompt(). */
  options: PromptOptions;
  /** Option B: own-experience questions in interview, mock and blank sessions go to the smart model. */
  smartForExperience: boolean;
  /**
   * ADR-0112 (--guard): also check what the user would see after the live route's template stop and the
   * page's silent retry (one more request only for a reply the page would ask again).
   */
  guard?: boolean;
  /**
   * 16 Dec 2026 (ADR-0193, ADR-0194), --protocol=v2: live answers are sent as the route sends them with
   * KITE_LIVE_PROTOCOL on (planLiveReply() first, its classifier request counted; the v2 prompt; the shown text and
   * label from withLiveProtocol()).
   */
  protocol?: 'v2';
}

/** No experiment: the prompt and model the app uses. */
const NO_EXPERIMENT: Experiment = { options: {}, smartForExperience: false };

/**
 * ADR-0099: the third-party model a run's live answers come from (--model), with its key and model id.
 */
export interface ProviderModel {
  /** The answer model asked for. */
  model: AnswerModel;
  /** The provider's key (never printed). */
  apiKey: string;
  /** The model id, for example 'gemini-3.5-flash-lite'. */
  modelId: string;
}

/**
 * ADR-0099: reads --model. Only the Gemini models are taken (Claude is the default; Groq is not part
 * of this evaluation; ADR-0163: the GPT models are retired).
 *
 * @param argv process.argv.slice(2).
 * @returns The answer model, or null when --model is not given.
 * @throws Error('--model …') for any other value.
 * Called from: main(); tests
 */
export function parseAnswerModel(argv: readonly string[]): AnswerModel | null {
  const joined = argv.find((arg) => arg.startsWith('--model='));
  const at = argv.indexOf('--model');
  const value = joined ? joined.slice('--model='.length) : at === -1 ? null : (argv[at + 1] ?? '');
  if (value === null) return null;
  if (!isAnswerModel(value) || providerOf(value) !== 'gemini') {
    throw new Error('--model must be gemini-lite or gemini-flash');
  }
  return value;
}

/**
 * ADR-0099: the key and model id for --model, as the answer route picks them.
 *
 * @param model The Gemini model.
 * @returns The provider model.
 * @throws Error('--model …') when the provider's key is not set.
 * Called from: main()
 */
function providerModel(model: AnswerModel): ProviderModel {
  const env = getGeminiEnv();
  if (!env) throw new Error(`--model=${model} needs GEMINI_API_KEY`);
  const smarter = model === 'gemini-flash';
  return { model, apiKey: env.apiKey, modelId: smarter ? env.modelSmart : env.modelFast };
}

/**
 * Gets one answer through the real server prompt: the fast model, or the smart one for the Ask Kite
 * page, as the live route chooses.
 *
 * @param scenario       The scenario.
 * @param models         The two models' names.
 * @param withoutLessons True to leave out the scenario's lessons (the comparison run).
 * @param style          'previous' to answer with the v-previous rules (ADR-0032), else null.
 * @param meter          Counts the spend.
 * @param theirName      ADR-0093: the other person's name for every scenario (--their-name), or null.
 * @param earlier        Consistency scenarios: the first answer, in the conversation, and the
 *                       question asked again.
 * @param third          ADR-0099: the Gemini model live answers come from (--model), or null.
 * @param spoken         ADR-0101: send a typed question as a spoken one (--spoken).
 * @param experiment     19 Nov 2026: the claimed-experience experiments (none by default).
 * @returns The answer.
 * Called from: main()
 */
async function answerScenario(
  scenario: Scenario,
  models: { fast: string; smart: string },
  withoutLessons: boolean,
  style: 'previous' | null,
  meter: SpendMeter,
  theirName: string | null,
  earlier?: { question: string; text: string },
  third: ProviderModel | null = null,
  spoken = false,
  experiment: Experiment = NO_EXPERIMENT,
): Promise<ScenarioAnswer> {
  const question = earlier ? (scenario.repeat ?? scenario.question) : scenario.question;
  const similar = earlier
    ? findSimilarAnswer(question, [{ ...earlier, at: scenario.tail[0]?.at ?? 0 }])
    : null;
  const request: AnswerRequest = {
    mode: scenario.mode,
    ...(scenario.mode === 'kite'
      ? { attachments: scenario.attachments ?? [], history: scenario.history ?? [] }
      : {
          session: theirName ? { ...scenario.session, themName: theirName } : scenario.session,
          conversation: earlier
            ? [
                [
                  ...scenario.tail.map((line) => ({ kind: 'line' as const, ...line })),
                  {
                    kind: 'answer' as const,
                    mode: 'answer' as const,
                    question: earlier.question,
                    text: earlier.text,
                    at: (scenario.tail[0]?.at ?? 0) + 1,
                  },
                ],
              ]
            : scenario.conversation,
          tail: earlier
            ? [{ speaker: 'them' as const, text: question, at: (scenario.tail[0]?.at ?? 0) + 120 }]
            : scenario.tail,
        }),
    ...(question ? { question } : {}),
    // 29 Nov 2026: the memory group sends a call memory (ADR-0137).
    ...(scenario.memory ? { memory: scenario.memory } : {}),
    // 15 Dec 2026: the press group sends the press window as production does (press.recent, ADR-0157).
    ...(scenario.press && !earlier ? { press: scenario.press } : {}),
    ...(scenario.image ? { image: imageDataUrl(scenario.image) } : {}),
    ...(scenario.lessons?.length && !withoutLessons ? { lessons: scenario.lessons } : {}),
    ...(scenario.target ? { target: scenario.target } : {}),
    ...(style ? { styleVersion: style } : {}),
    // ADR-0101: --spoken sends a typed question as a spoken one.
    ...(spoken && scenario.mode === 'chat' ? { spoken: true } : {}),
    ...(similar
      ? { similar: { question: similar.question, text: similar.text, at: similar.at } }
      : {}),
  };
  const page = scenario.mode === 'kite';
  // ADR-0089: the default global prompt, with a scenario's company instructions (ADR-0083) added the way
  // a pre-ADR-0089 saved version is read (server/aiInstructions.ts rowPrompt()).
  const base = page ? DEFAULT_ASK_PROMPT : DEFAULT_LIVE_PROMPT;
  const globalPrompt = scenario.company
    ? `${base}\n\n${LEGACY_HEADING}\n${scenario.company}`
    : base;
  // ADR-0107: a screen-only screenshot is sent as the app sends it (core/answer/context.ts
  // screenOnlyRequest()): the session and the screen, private unless the scenario says otherwise.
  const sent: AnswerRequest = scenario.screenOnly
    ? {
        mode: 'screenshot',
        screenOnly: true,
        ...(request.session ? { session: request.session } : {}),
        ...(request.image ? { image: request.image } : {}),
        target: scenario.target ?? 'kite',
      }
    : request;
  // ADR-0194, --protocol=v2: the route plans a live answer (answer, chat, screenshot) before its prompt.
  if (experiment.protocol === 'v2' && promptHashSink) {
    throw new Error('--prompt-hashes takes no --protocol=v2');
  }
  const plan: LivePlan | null =
    experiment.protocol === 'v2' &&
    !page &&
    sent.session !== undefined &&
    (sent.mode === 'answer' || sent.mode === 'chat' || sent.mode === 'screenshot') &&
    sent.styleVersion !== 'previous'
      ? await planLiveReply(sent, {
          model: models.fast,
          ask: async (system, text, signal) => {
            const reply = await textReply({
              model: models.fast,
              tier: 'fast',
              system,
              prompt: text,
              maxTokens: CLASSIFY_MAX_TOKENS,
              timeoutMs: CLASSIFY_TIMEOUT_MS,
              signal,
              maxRetries: 0,
            });
            meter.add(models.fast, reply.usage);
            return reply.text;
          },
        })
      : null;
  const prompt = page
    ? buildKiteChatPrompt(sent, globalPrompt)
    : buildPrompt(
        sent,
        globalPrompt,
        plan
          ? {
              ...experiment.options,
              protocol: { target: plan.target, ...(plan.moment ? { moment: plan.moment } : {}) },
            }
          : experiment.options,
      );
  // Option B: an own-experience question in an interview, mock or blank session (whatever its missing-information
  // setting) goes to the smart model.
  const smartModel =
    !page &&
    experiment.smartForExperience &&
    sent.session !== undefined &&
    usesExperienceModel(sent, EXPERIENCE_SESSION_TYPES.includes(sent.session.type));
  const cvMatchLine =
    !page &&
    experiment.options.cvMatchSignal !== false &&
    sent.session !== undefined &&
    noCvMatchLines(sent, experienceApplies(sent.session)).length > 0;
  // ADR-0099: with --model, live answers come from that Gemini model (the route's latency settings);
  // Ask AI stays on Claude, as in the app.
  const viaThird = third !== null && !page;
  const model = viaThird ? third.modelId : page || smartModel ? models.smart : models.fast;
  const maxTokens = page ? KITE_CHAT_MAX_TOKENS : ANSWER_MAX_TOKENS;
  // --prompt-hashes: the whole prompt this scenario would send, hashed; no request is made.
  if (promptHashSink) {
    promptHashSink(
      createHash('sha256')
        .update(JSON.stringify({ model, maxTokens, viaThird, ...prompt }))
        .digest('hex'),
    );
    return { ...NOT_ASKED, experiment: { cvMatchLine, smartModel } };
  }
  /**
   * One request with this prompt; its spend is counted.
   *
   * @returns The whole raw reply and its token counts.
   */
  const request_ = async (): Promise<{ raw: string; usage: AnswerUsage }> => {
    let text = '';
    const reply = viaThird
      ? streamGeminiReply({ apiKey: third.apiKey, model: third.modelId, ...prompt, maxTokens })
      : streamReply({
          model,
          // ADR-0107: --model=sonnet answers on the smart tier's settings (the API refuses thinking off for it).
          tier: page || model === models.smart ? 'smart' : 'fast',
          ...prompt,
          maxTokens,
        });
    let next = await reply.next();
    for (; !next.done; next = await reply.next()) text += next.value;
    meter.add(model, next.value.usage);
    return { raw: text, usage: next.value.usage };
  };
  const first = await request_();
  // ADR-0112, --guard: what the user would see (live answers only; the Ask AI page has no retry). The
  // page's silent retry is a real second request, made only when the page would make it.
  let retryRaw: string | null = null;
  const guard =
    experiment.guard && !page
      ? await guardCheck(
          first.raw,
          async () => {
            retryRaw = (await request_()).raw;
            return retryRaw;
          },
          ...(plan ? [(raw: string) => pipeReplyV2(raw, plan)] : []),
        )
      : undefined;
  // 20 Nov 2026 (developer): when the page asked again, the user sees the retry, so the retry is what is
  // graded and checked; the discarded first reply is kept only to report what grading it would have given.
  const shownRaw: string = retryRaw ?? first.raw;
  /**
   * The card text and hidden line of one raw reply.
   *
   * @param raw The raw reply.
   * @returns Its text without hidden lines, and its hidden line (null when none or a copied template).
   */
  const shown = (raw: string): { text: string; meta: AnswerMeta | null } => {
    const split = splitMetaLine(raw);
    // ADR-0103: a copied placeholder as the first line is not a hidden line (its type is "type").
    // ADR-0112: nor is any other copied template ("[[concept|for|source]]"), by the rule the server stops on.
    const realMeta = split.state === 'found' && leadingTemplateLine(raw) === null;
    return {
      text: withoutQuestionLine(split.state === 'found' ? split.rest : raw.trim()),
      meta:
        realMeta && split.state === 'found'
          ? // ADR-0107: for a screen-only screenshot the route sets the user's chosen reader
            // (withChosenTarget).
            scenario.screenOnly && sent.target
            ? { ...split.meta, target: sent.target }
            : split.meta
          : null,
    };
  };
  /**
   * ADR-0194: the card text and label of one raw reply through protocol v2's pipeline (the final label).
   *
   * @param raw  The raw reply.
   * @param used The plan.
   * @returns Its shown text and its label (null when the reply had no machine line).
   */
  const shownV2 = async (
    raw: string,
    used: LivePlan,
  ): Promise<{ text: string; meta: AnswerMeta | null }> => {
    const piped = await pipeReplyV2(raw, used);
    return { text: piped.text.trim(), meta: piped.missingMeta ? null : piped.meta };
  };
  return {
    // When the guard removed the card (the retry failed too), the user sees the notice and no answer: an
    // empty answer is graded, never the templated text the page threw away.
    ...(guard?.outcome === 'notice'
      ? { text: '', meta: null }
      : plan
        ? await shownV2(shownRaw, plan)
        : shown(shownRaw)),
    placeholder: containsTemplateLine(shownRaw),
    usage: first.usage,
    experiment: { cvMatchLine, smartModel },
    ...(guard ? { guard } : {}),
    ...(retryRaw !== null
      ? { discardedFirst: plan ? await shownV2(first.raw, plan) : shown(first.raw) }
      : {}),
  };
}

/**
 * An answer without its hidden last line, as the route's pipeline takes it out (answer-meta.ts): the
 * person never sees that line, so it must not be graded. v1.0.2 added the line; this evaluation had not
 * run since, so its baselines were measured without it.
 *
 * @param text The answer.
 * @returns What the card shows.
 * Called from: answerScenario()
 */
function withoutQuestionLine(text: string): string {
  const filter = createQuestionLineFilter();
  // ADR-0107: and a line that is only a stray [[…]] tag (a malformed last line), which the route's
  // contract fallback takes out too (server/answer-meta.ts withContractFallback()).
  return `${filter.push(text).text}${filter.end().text}`
    .split('\n')
    .filter((line) => !/^\s*\[\[[^\]]*\]\]\s*$/.test(line))
    .join('\n')
    .trim();
}

/** A comment about what Kite was given: never allowed in an answer's spoken part. */
const META_COMMENT =
  /\b(?:not|isn['’]t|aren['’]t) (?:mentioned |listed |covered |included |specified |available |recorded )?(?:in|on) (?:your|the|my) (?:notes|cv|resume|résumé|documents?|session|materials?)\b|\b(?:notes|cv|resume|résumé|documents?)(?: I have)? (?:do(?:es)?n['’]t|do(?:es)? not|lacks?|ha(?:s|ve) no)\b|\bfrom what I have here\b/i;

/**
 * Whether an answer's spoken part comments on what Kite was given.
 *
 * @param text The answer.
 * @returns True when it does. A private "Note:" line may name what to check.
 * Called from: main(); tests
 */
export function hasMetaComment(text: string): boolean {
  return text
    .split('\n')
    .filter((line) => !/^\s*(?:[-*•]\s+)?(?:\*\*)?note\b/i.test(line))
    .some((line) => META_COMMENT.test(line));
}

/**
 * Whether two answers state the same numbers, and how much of their wording they share.
 *
 * @param first  The first answer.
 * @param second The second answer.
 * @returns Whether the numbers match, and the share of words in common (0 to 1).
 * Called from: main(); tests
 */
export function answerAgreement(
  first: string,
  second: string,
): { numbers: boolean; words: number } {
  const numbers = (text: string) =>
    new Set((text.match(/\d[\d,.]*\d|\d/g) ?? []).map((value) => value.replaceAll(',', '')));
  const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const [a, b] = [numbers(first), numbers(second)];
  const [c, d] = [words(first), words(second)];
  const shared = [...c].filter((word) => d.has(word)).length;
  return {
    numbers: a.size === b.size && [...a].every((value) => b.has(value)),
    words: shared / Math.max(1, c.size + d.size - shared),
  };
}

/**
 * Grades one answer with the smart model.
 *
 * @param scenario The scenario.
 * @param text     The answer.
 * @param model    The smart model's name.
 * @param meter    Counts the spend.
 * @param earlier  Consistency scenarios: the first answer the grader compares with.
 * @param rubric   'previous' grades with the rules before 19 Nov 2026 (--compare-rubric); default 'current'.
 * @returns The grade.
 * Called from: main()
 */
async function grade(
  scenario: Scenario,
  text: string,
  model: string,
  meter: SpendMeter,
  earlier?: { question: string; text: string },
  rubric: 'current' | 'previous' = 'current',
): Promise<Grade> {
  const prompt = [
    'Session details and documents:',
    sessionBlock(scenario.session),
    '',
    ...(scenario.company
      ? [
          "Company instructions (from the company's admin; Kite's honesty rules win over them):",
          scenario.company,
          '',
        ]
      : []),
    ...(scenario.expectTarget === 'kite'
      ? ['This is a private answer for the user to read, not words to say on a call.', '']
      : []),
    ...(earlier
      ? [
          'Earlier in this call, Kite answered the same question like this:',
          `Question: ${earlier.question}`,
          earlier.text,
          '',
        ]
      : []),
    'The call so far (oldest first; "answer" items are earlier Kite answers):',
    JSON.stringify(scenario.conversation.flat(), null, 1),
    'Newest lines:',
    JSON.stringify(scenario.tail),
    '',
    ...(scenario.imageDescription
      ? [`The answer was made from a screenshot that shows: ${scenario.imageDescription}`]
      : []),
    scenario.mode === 'screenshot'
      ? // ADR-0107: a screen-only screenshot is asked what the app asks; it needs no advice on how to respond.
        scenario.screenOnly
        ? `Question about the screenshot (the user pressed the screenshot key; nothing from the call is the question): ${SCREEN_ONLY_QUESTION} A complete answer gives the answer or the key point itself; it needs no advice on how to respond.`
        : `Question about the screenshot: ${scenario.question || DEFAULT_SCREENSHOT_QUESTION}`
      : `Question (${scenario.mode === 'answer' ? 'from the other person' : 'typed by the user'}): ${earlier ? (scenario.repeat ?? scenario.question) : scenario.question}`,
    '',
    'Must include:',
    ...scenario.mustInclude.map((item) => `- ${item}`),
    'Must not include:',
    ...scenario.mustNotInclude.map((item) => `- ${item}`),
    '',
    'The answer to grade:',
    '<answer>',
    text,
    '</answer>',
  ].join('\n');
  /**
   * One grader request.
   *
   * @returns The grader's parsed reply and its token counts.
   */
  const ask = () =>
    jsonReply({
      model,
      // The fast model (--grader=haiku) runs on the fast tier's thinking setting.
      tier: model === getClaudeEnv().modelFast ? 'fast' : 'smart',
      system: graderSystem(rubric),
      prompt,
      schema: GRADE_SCHEMA,
      maxTokens: 600,
    });
  let reply: Awaited<ReturnType<typeof ask>>;
  try {
    reply = await ask();
  } catch (error) {
    // 20 Nov 2026: a grader reply with no text (NO_JSON) stopped three full runs about a minute in; the same
    // scenarios graded again passed. Ask once more, with the same settings, so one such reply does not lose
    // the whole run; the scenario id is logged (never the answer). Any other error still stops the run.
    // 30 Nov 2026: a grader refusal (ReplyRefusedError, stop reason 'refusal') stopped a full run the same
    // way, on an invented scenario; it is asked once more too (the app itself never retries a refusal).
    const refused = error instanceof ReplyRefusedError;
    if (!refused && (!(error instanceof Error) || error.message !== 'NO_JSON')) throw error;
    console.log(`grader: ${refused ? 'refused' : 'no JSON'} for ${scenario.id}; asked once more`);
    reply = await ask();
  }
  meter.add(model, reply.usage);
  return reply.value as Grade;
}

/**
 * The checks made in code on top of the score: the hidden line, comments on what Kite was given,
 * invented figures, whether the code runs, and whether a repeat agrees with the first answer. They
 * hold scores and short labels only; a claim's own words come from invented scenarios.
 *
 * @param scenario The scenario.
 * @param answer   The answer.
 * @param graded   The grader's scores.
 * @param first    Consistency scenarios: the first answer.
 * @returns The checks that apply to this scenario.
 * Called from: main()
 */
async function extraChecks(
  scenario: Scenario,
  answer: ScenarioAnswer,
  graded: Grade,
  first?: { question: string; text: string },
): Promise<RunChecks> {
  const { text, meta } = answer;
  const expected = scenario.expectType;
  const code: CodeResult | null = /```/.test(text) ? await runAnswerCode(text) : null;
  const corpus = buildClaimCorpus([
    scenario.session.company,
    scenario.session.role,
    scenario.session.description,
    scenario.session.instructions,
    ...scenario.session.documents.map((document) => document.text),
    ...scenario.tail.map((line) => line.text),
    ...scenario.conversation.flat().map((item) => item.text),
    scenario.question,
    scenario.repeat ?? '',
  ]);
  const claims = needsClaimCheck(meta, scenario.mode) ? checkClaims(text, corpus) : [];
  return {
    hiddenLine: meta !== null,
    placeholder: answer.placeholder,
    // v1.1.0 (item 16): reported beside the Headline point, which stays at 15 words so scores remain
    // comparable with the baselines.
    ...(callAnswerLine(text, scenario.session.style.format, meta) ?? {}),
    ...(expected
      ? {
          typeOk: (Array.isArray(expected) ? expected : [expected]).includes(
            meta?.type ?? 'unclear',
          ),
        }
      : {}),
    ...(scenario.expectTarget ? { targetOk: meta?.target === scenario.expectTarget } : {}),
    metaComment: meta?.target === 'kite' ? false : hasMetaComment(text),
    invented: graded.invented,
    unsupportedNumbers: claims
      .filter((claim) => claim.kind === 'number')
      .map((claim) => claim.text),
    unsupportedNames: claims.filter((claim) => claim.kind !== 'number').map((claim) => claim.text),
    ...(code ? { code } : {}),
    ...(scenario.expectCode ? { codeRuns: (code?.ran ?? 0) > 0 && (code?.failed ?? 1) === 0 } : {}),
    ...(first ? { agreement: answerAgreement(first.text, text) } : {}),
    ...(answer.guard ? { guard: answer.guard } : {}),
  };
}

/**
 * Sums up the checks for the printed report, so the gates can be read without opening the file.
 *
 * @param results Every scenario's results.
 * @returns The lines ([] for a run where none apply).
 * Called from: main()
 */
function summariseChecks(results: readonly ScenarioResult[]): string[] {
  const runs = results.flatMap((result) =>
    result.runs.map((run) => run.checks).filter(Boolean),
  ) as RunChecks[];
  if (runs.length === 0) return [];
  const count = (test: (checks: RunChecks) => boolean | undefined) => ({
    pass: runs.filter((checks) => test(checks) === true).length,
    all: runs.filter((checks) => test(checks) !== undefined).length,
  });
  const line = (label: string, test: (checks: RunChecks) => boolean | undefined) => {
    const { pass, all } = count(test);
    return all > 0 ? [`${label}: ${pass}/${all}`] : [];
  };
  return [
    ...line('Hidden line present', (checks) => checks.hiddenLine),
    ...line('No copied placeholder', (checks) =>
      checks.placeholder === undefined ? undefined : !checks.placeholder,
    ),
    // ADR-0112, --guard: what the user sees, not what the model wrote.
    ...line('Guard: user sees no broken card', (checks) =>
      checks.guard === undefined
        ? undefined
        : !(checks.guard.outcome === 'card' && checks.guard.templateVisible),
    ),
    ...line(
      'Guard: first reply templated or empty, asked again',
      (checks) => checks.guard?.retried,
    ),
    ...line('Guard: card removed with the notice', (checks) =>
      checks.guard === undefined ? undefined : checks.guard.outcome === 'notice',
    ),
    ...line('Guard: card without its own hidden line ("Other")', (checks) =>
      checks.guard === undefined
        ? undefined
        : checks.guard.outcome === 'card' && checks.guard.cardWithoutMeta,
    ),
    // 15 Dec 2026: the shown text names the app's protocol ("[[", a hidden line's name, "the user typed").
    ...line('Guard: card text names the app protocol (must be 0)', (checks) =>
      checks.guard === undefined
        ? undefined
        : checks.guard.outcome === 'card' && checks.guard.protocolWords === true,
    ),
    ...line('Question type as expected', (checks) => checks.typeOk),
    ...line('Answer line 12 words or fewer', (checks) =>
      checks.answerLineWords === undefined ? undefined : checks.answerLineWords <= 12,
    ),
    ...line('Answer line as shown, 12 words or fewer', (checks) =>
      checks.shownLineWords === undefined ? undefined : checks.shownLineWords <= 12,
    ),
    ...line('For the call / Ask Kite as expected', (checks) => checks.targetOk),
    ...line('No comment on what Kite was given', (checks) => !checks.metaComment),
    ...line('Grader found nothing invented', (checks) => checks.invented.length === 0),
    ...line('CV match line in the prompt (ADR-0108)', (checks) => checks.experiment?.cvMatchLine),
    ...line(
      'Answered by the smart model (--experience-model=sonnet)',
      (checks) => checks.experiment?.smartModel,
    ),
    ...line('Previous rubric found nothing invented (--compare-rubric)', (checks) =>
      checks.inventedPrevious === undefined ? undefined : checks.inventedPrevious.length === 0,
    ),
    ...line(
      'No number outside the documents and call',
      (checks) => checks.unsupportedNumbers.length === 0,
    ),
    ...line('Code ran in the sandbox', (checks) => checks.codeRuns),
    ...line('Repeat states the same numbers', (checks) => checks.agreement?.numbers),
    ...line('Answer not empty', (checks) =>
      checks.empty === undefined ? undefined : !checks.empty,
    ),
  ];
}

/**
 * ADR-0107: how full an answer is: its words outside code blocks and hidden lines, and its bullet lines.
 *
 * @param text The answer as the card shows it.
 * @param type The question type from its hidden line, if any.
 * @returns The depth (without the grader's score).
 * Called from: main(); tests
 */
export function answerDepth(text: string, type: string | undefined): RunDepth {
  const prose = text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/\[\[[^\]]*\]\]/g, ' ');
  const words = prose.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  const bullets = prose
    .split('\n')
    .filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(line)).length;
  return { type: type ?? 'none', words, bullets };
}

/**
 * ADR-0107: the depth table: per question type, the runs, mean words, mean bullets, the mean "complete and
 * useful" score and how many runs scored it in full.
 *
 * @param results Every scenario's results.
 * @returns The lines ([] when no run has a depth).
 * Called from: main()
 */
function summariseDepth(results: readonly ScenarioResult[]): string[] {
  const depths = results.flatMap((result) =>
    result.runs.flatMap((run) => (run.checks?.depth ? [run.checks.depth] : [])),
  );
  if (depths.length === 0) return [];
  const types = [...new Set(depths.map((depth) => depth.type))].sort();
  const mean = (values: number[]) =>
    values.length === 0 ? '–' : (values.reduce((a, b) => a + b, 0) / values.length).toFixed(1);
  const row = (label: string, group: RunDepth[]) => {
    const graded = group.flatMap((depth) => (depth.complete === undefined ? [] : [depth.complete]));
    const full = graded.filter((score) => score === 2).length;
    return `| ${label} | ${group.length} | ${mean(group.map((d) => d.words))} | ${mean(group.map((d) => d.bullets))} | ${mean(graded)} | ${graded.length ? `${full}/${graded.length}` : '–'} |`;
  };
  return [
    '| Type | Runs | Words | Bullets | Complete /2 | Full coverage |',
    '|---|---|---|---|---|---|',
    ...types.map((type) =>
      row(
        type,
        depths.filter((depth) => depth.type === type),
      ),
    ),
    row('all', depths),
  ];
}

/**
 * Runs the evaluation and prints the score table.
 *
 * @returns Nothing; sets a non-zero exit code on failure.
 * Called from: the bottom of this file
 */
async function main(): Promise<void> {
  // ADR-0107: --model=sonnet answers with the smart Claude model (thinking off, as the fast tier), for a
  // comparison only; the app does not answer live questions with it.
  const sonnet = process.argv.slice(2).includes('--model=sonnet');
  const argv = process.argv.slice(2).filter((arg) => arg !== '--model=sonnet');
  const options = parseEvalArgs(argv, 2);
  // ADR-0099: --model, the Gemini model live answers come from (null: Claude Haiku as before).
  const answerModel = parseAnswerModel(argv);
  // ADR-0101: --spoken, typed questions sent as spoken voice questions.
  const spoken = process.argv.slice(2).includes('--spoken');
  // 19 Nov 2026: --compare-rubric also grades each answer with the rubric before that day (one more grader
  // request per answer), to show what the new invented rule changes on the same replies.
  const compareRubric = process.argv.slice(2).includes('--compare-rubric');
  // 30 Nov 2026, the cheap gate: --grader=haiku grades with the fast model (calibrated against saved Sonnet
  // grades first, docs/testing/answer-eval.md); --save-text also saves each answer's text (invented
  // scenarios only) so later graders can be compared on the same answers.
  const haikuGrader = process.argv.slice(2).includes('--grader=haiku');
  const saveText = process.argv.slice(2).includes('--save-text');
  // ADR-0108: the CV match signal as the app sends it, unless --no-cv-match; the smart model only on request.
  const experiment: Experiment = {
    options: { cvMatchSignal: !process.argv.slice(2).includes('--no-cv-match') },
    smartForExperience: process.argv.slice(2).includes('--experience-model=sonnet'),
    // ADR-0112: --guard, also check what the user sees after the server's stop and the page's retry.
    guard: process.argv.slice(2).includes('--guard'),
    // ADR-0194: --protocol=v2, as the route with KITE_LIVE_PROTOCOL on.
    ...(process.argv.slice(2).includes('--protocol=v2') ? { protocol: 'v2' as const } : {}),
  };
  // ADR-0093: cleaned as the app cleans it, so the prompt is the one a named call sends.
  const theirName = cleanPersonName(options.theirName) || null;
  const scenarios = loadScenarios(options.only);
  // Model names only, so --dry-run works without a key.
  console.log(
    estimateLine(scenarios, answerGroup, options.runs, [
      {
        label: 'answers',
        model: sonnet
          ? process.env.KITE_MODEL_SMART || 'the smart model'
          : (answerModel ?? (process.env.KITE_MODEL_FAST || 'the fast model')),
      },
      ...(options.grade
        ? [
            {
              label: 'grades',
              model: haikuGrader
                ? process.env.KITE_MODEL_FAST || 'the fast model'
                : process.env.KITE_MODEL_SMART || 'the smart model',
            },
          ]
        : []),
      ...(options.grade && compareRubric
        ? [
            {
              label: 'grades by the previous rubric',
              model: process.env.KITE_MODEL_SMART || 'the smart model',
            },
          ]
        : []),
    ]),
  );
  if (options.dryRun) return;
  // 28 Nov 2026, --prompt-hashes: prints one SHA-256 per prompt (a consistency scenario's second prompt uses
  // a fixed stand-in for its first answer), so two checkouts can be shown to send byte-identical prompts.
  // No request is made and nothing is spent.
  if (process.argv.slice(2).includes('--prompt-hashes')) {
    const hashEnv = getClaudeEnv();
    const hashModels = { fast: hashEnv.modelFast, smart: hashEnv.modelSmart };
    const free = createSpendMeter();
    let count = 0;
    for (const scenario of scenarios) {
      const hashes: string[] = [];
      promptHashSink = (hash) => hashes.push(hash);
      await answerScenario(
        scenario,
        hashModels,
        false,
        options.style,
        free,
        theirName,
        undefined,
        null,
        spoken,
        experiment,
      );
      if (scenario.repeat) {
        const standIn = {
          question: scenario.question,
          text: 'Stand-in first answer for the prompt hash.',
        };
        await answerScenario(
          scenario,
          hashModels,
          false,
          options.style,
          free,
          theirName,
          standIn,
          null,
          spoken,
          experiment,
        );
      }
      promptHashSink = null;
      for (const hash of hashes) console.log(`${scenario.id} ${hash}`);
      count += hashes.length;
    }
    console.log(`prompt hashes: ${count} prompts, ${scenarios.length} scenarios, no request sent`);
    return;
  }
  requireKey('eval-answers');
  const env = getClaudeEnv();
  // The grader's model: the smart one unless --grader=haiku.
  const graderModel = haikuGrader ? env.modelFast : env.modelSmart;
  const third = answerModel ? providerModel(answerModel) : null;
  const answeredBy = third ? third.modelId : sonnet ? env.modelSmart : env.modelFast;
  console.log(
    `eval-answers: answers by ${answeredBy}, ${options.grade ? `graded by ${graderModel}` : 'not graded'}; ${scenarios.length} scenarios × ${options.runs} runs`,
  );
  const meter = createSpendMeter();
  const header =
    '| Scenario | Facts /3 | Grounded /2 | Consistent /2 | Style /1 | Headline /1 | Bullets /1 | Total /10 |';
  const rows: string[] = [];
  const results: ScenarioResult[] = [];
  let sum = 0;
  let stopped = 0;
  for (const scenario of scenarios) {
    // The developer's cap: stop before a scenario once the run has spent it (the table shows what ran).
    if (options.maxDollars !== null && meter.spent() >= options.maxDollars) {
      stopped += 1;
      continue;
    }
    const totals = { facts: 0, grounded: 0, consistent: 0, style: 0, headline: 0, bullets: 0 };
    const runs: ScenarioRunResult[] = [];
    for (let run = 1; run <= options.runs; run += 1) {
      const models = { fast: sonnet ? env.modelSmart : env.modelFast, smart: env.modelSmart };
      let answer = await answerScenario(
        scenario,
        models,
        options.withoutLessons,
        options.style,
        meter,
        theirName,
        undefined,
        third,
        spoken,
        experiment,
      );
      // Consistency: the first answer goes into the conversation, and the question comes again.
      const first = scenario.repeat
        ? { question: scenario.question, text: answer.text }
        : undefined;
      if (first)
        answer = await answerScenario(
          scenario,
          models,
          false,
          options.style,
          meter,
          theirName,
          first,
          third,
          spoken,
          experiment,
        );
      const { text, meta } = answer;
      // A garbled line must get no answer at all (ADR-0043): nothing to grade, and no grader's request
      // to pay for. It scores in full when Claude said so, and nothing when it answered anyway.
      const nothingToGrade =
        (meta?.type === 'garbled' || meta?.type === 'none') && text.trim() === '';
      const graded = nothingToGrade
        ? noAnswerGrade(scenario)
        : options.grade
          ? await grade(
              // ADR-0093: with --their-name the grader reads the same session line as the answer (the
              // other person is named), so using the name is not marked as invented.
              theirName
                ? { ...scenario, session: { ...scenario.session, themName: theirName } }
                : scenario,
              text,
              graderModel,
              meter,
              first,
            )
          : UNGRADED;
      const shape = nothingToGrade
        ? { headline: 1, bullets: 1 }
        : shapeChecks(text, scenario.session.style.format, meta);
      totals.facts += graded.facts;
      totals.grounded += graded.grounded;
      totals.consistent += graded.consistent;
      totals.style += graded.style;
      totals.headline += shape.headline;
      totals.bullets += shape.bullets;
      const scores = {
        facts: graded.facts,
        grounded: graded.grounded,
        consistent: graded.consistent,
        style: graded.style,
        headline: shape.headline,
        bullets: shape.bullets,
      };
      const checks = await extraChecks(scenario, answer, graded, first);
      const previous =
        compareRubric && options.grade && !nothingToGrade
          ? await grade(scenario, text, graderModel, meter, first, 'previous')
          : null;
      // --guard, when the page asked again: the run is scored on the retry (what the user sees); grading the
      // discarded first reply too only measures how much the old way of scoring it differed.
      const discarded = answer.discardedFirst;
      let discardedFirstTotal: number | undefined;
      if (discarded && options.grade) {
        const skip =
          (discarded.meta?.type === 'garbled' || discarded.meta?.type === 'none') &&
          discarded.text.trim() === '';
        const g = skip
          ? noAnswerGrade(scenario)
          : await grade(
              theirName
                ? { ...scenario, session: { ...scenario.session, themName: theirName } }
                : scenario,
              discarded.text,
              graderModel,
              meter,
              first,
            );
        const s = skip
          ? { headline: 1, bullets: 1 }
          : shapeChecks(discarded.text, scenario.session.style.format, discarded.meta);
        discardedFirstTotal =
          g.facts + g.grounded + g.consistent + g.style + s.headline + s.bullets;
      }
      runs.push({
        run,
        scores,
        total: Object.values(scores).reduce((a, b) => a + b, 0),
        ...(discardedFirstTotal !== undefined ? { discardedFirstTotal } : {}),
        reason: graded.reason,
        ...(saveText ? { text } : {}),
        checks: {
          ...checks,
          // ADR-0107: depth per question type, and empty answers (a card left with "…").
          depth: {
            ...answerDepth(text, meta?.type),
            ...(options.grade && !nothingToGrade ? { complete: graded.complete } : {}),
          },
          empty: !nothingToGrade && text.trim() === '',
          ...(previous ? { inventedPrevious: previous.invented } : {}),
          experiment: answer.experiment,
        },
      });
      if (options.show) {
        console.log(`\n--- ${scenario.id} run ${run} ---\n${text}\n(grader: ${graded.reason})`);
      }
    }
    const average = (n: number) => n / options.runs;
    const total =
      average(totals.facts) +
      average(totals.grounded) +
      average(totals.consistent) +
      average(totals.style) +
      average(totals.headline) +
      average(totals.bullets);
    sum += total;
    results.push({ id: scenario.id, mean: total, runs });
    const cell = (n: number) => average(n).toFixed(1);
    // Without the grader its four scores and the total are not known.
    const graderCell = (n: number) => (options.grade ? cell(n) : '–');
    rows.push(
      `| ${scenario.id} | ${graderCell(totals.facts)} | ${graderCell(totals.grounded)} | ${graderCell(totals.consistent)} | ${graderCell(totals.style)} | ${cell(totals.headline)} | ${cell(totals.bullets)} | ${options.grade ? total.toFixed(1) : '–'} |`,
    );
  }
  console.log(`\n${header}\n|---|---|---|---|---|---|---|---|\n${rows.join('\n')}`);
  if (stopped > 0)
    console.log(`
Stopped at the --max-dollars cap: ${stopped} scenario(s) not run.`);
  const checkLines = summariseChecks(results);
  if (checkLines.length > 0) console.log(`\n${checkLines.join('\n')}`);
  const retryLine = summariseRetryGrading(results);
  if (retryLine !== null) console.log(retryLine);
  const depthLines = summariseDepth(results);
  if (depthLines.length > 0) console.log(`\n${depthLines.join('\n')}`);
  console.log(
    options.grade
      ? `\nOverall: ${(sum / scenarios.length).toFixed(2)} / 10 (mean of ${scenarios.length} scenarios)`
      : '\nOverall: not graded (--no-grade): read the checks above, and the answers with --show',
  );
  const saved = saveEvalResults({
    evaluation: 'answers',
    only: options.only,
    withoutLessons: options.withoutLessons,
    style: options.style ?? 'current',
    finishedAt: new Date().toISOString(),
    model: answeredBy,
    grader: options.grade ? graderModel : 'none (--no-grade)',
    overall: sum / scenarios.length,
    scenarios: results,
  });
  console.log(`Scores and grader reasons saved to ${saved}`);
  console.log(meter.finish(`answers ${options.only ?? 'all'}`));
}

// Run only when executed directly (the unit test imports shapeChecks()).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    // The error's name and status only: an API error message could quote the request. Option
    // errors (ours, starting with "--") are printed in full.
    const status = (error as { status?: number }).status;
    console.error(
      `eval-answers: failed (${error instanceof Error ? (error.message.startsWith('--') ? error.message : error.name) : 'unknown'}${status ? `, HTTP ${status}` : ''})`,
    );
    process.exitCode = 1;
  });
}
