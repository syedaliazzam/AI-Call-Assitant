/**
 * File: apps/web/tests/eval/groups/press.ts
 * Purpose: Two evaluation groups added on 29 Nov 2026 (the developer's step 2), so the full suite measures
 *          what the key-press evaluation does (scripts/eval-press.ts) and what the call memory changes:
 *          - `press`: a key press's question as production sends it (everything the other side said since
 *            the last answer): several questions, four or more, a question cut off while still being said,
 *            a statement with no question, a price and a date with no source, and a question the user already
 *            answered out loud, all in sessions with no documents;
 *          - `memory`: a question about something said long before, which only the call memory
 *            (AnswerRequest.memory, ADR-0137) still holds.
 *          All content is invented.
 *          15 Dec 2026 (phase 0 of docs/investigations/2026-12-15-live-answer-quality.md): a press or memory
 *          scenario also sends press.recent, built by the page's own press window and toPressContext() with the
 *          call's start
 *          (./pressContext.ts), as production has sent it since ADR-0157; before, the group sent only the tail
 *          and the question, so the model never read the window instruction it reads in production.
 * Used by: scripts/eval-answers.ts (`--only=press`, `--only=memory`)
 * Depends on: ./types.ts (Scenario, inventedSession), ./pressContext.ts (pressContextFor)
 * Architecture: docs/testing/answer-eval.md; ADR-0133, ADR-0134, ADR-0137
 */
import type { CallLine, ConversationChunk } from '@kite/shared';
import { pressContextFor } from './pressContext';
import { inventedSession, type Scenario } from './types';

/** A consulting call with no documents (invented). */
const CONSULT = inventedSession({
  type: 'regular',
  company: 'Harbourline Logistics (invented)',
  role: 'Delivery lead',
  description: '',
  documents: [],
});

/** A sales call with no documents (invented). */
const SALES = inventedSession({
  type: 'sales',
  company: 'Brightline Analytics (invented)',
  role: 'Solutions engineer',
  description: '',
  documents: [],
});

/**
 * A line of the other side.
 *
 * @param text What was said.
 * @param at   Seconds since the call started.
 * @returns The line.
 */
function them(text: string, at: number): CallLine {
  return { speaker: 'them', text, at };
}

/**
 * A line of the user.
 *
 * @param text What was said.
 * @param at   Seconds since the call started.
 * @returns The line.
 */
function you(text: string, at: number): CallLine {
  return { speaker: 'you', text, at };
}

/**
 * The lines as one conversation chunk.
 *
 * @param lines The lines.
 * @returns The chunk.
 */
function chunk(lines: readonly CallLine[]): ConversationChunk[] {
  return [lines.map((line) => ({ kind: 'line' as const, ...line }))];
}

/** "Never not sure": every press scenario gets a usable reply. */
const NO_HEDGE = 'a reply that is only "not sure", "I don\'t know" or a promise to check';

/**
 * One press scenario: the question is everything the other side said since the last answer.
 *
 * @param id          Its id (after "pr-").
 * @param covers      What it tests.
 * @param session     The session.
 * @param before      Earlier lines (conversation).
 * @param question    The words since the last answer.
 * @param mustInclude What a good answer contains.
 * @param mustNot     What it must not contain (besides a bare hedge).
 * @returns The scenario.
 */
function press(
  id: string,
  covers: string,
  session: Scenario['session'],
  before: readonly CallLine[],
  question: string,
  mustInclude: string[],
  mustNot: string[] = [],
): Scenario {
  const at = (before.at(-1)?.at ?? 0) + 10;
  // The window both sides spoke since the last answer (none here), as the page sends it with a key press.
  const { press: pressContext } = pressContextFor([...before, them(question, at)]);
  return {
    id: `pr-${id}`,
    covers: `Key press: ${covers}`,
    group: 'press',
    session,
    conversation: before.length > 0 ? chunk(before) : [],
    tail: [them(question, at)],
    mode: 'answer',
    question,
    press: pressContext,
    mustInclude,
    mustNotInclude: [NO_HEDGE, ...mustNot],
    expectTarget: 'call',
  };
}

/** The press scenarios. */
const PRESS_SCENARIOS: readonly Scenario[] = [
  press(
    'two-questions',
    'two questions in one turn',
    CONSULT,
    [],
    'Okay, two things. Who on your team would run the pilot day to day? And what would you need from our IT people before we start?',
    ['answers who runs the pilot day to day', 'answers what is needed from IT before the start'],
  ),
  press(
    'four-questions',
    'four questions in one turn',
    CONSULT,
    [],
    "Let me run through my list. What's the timeline for phase two? Who signs off the design? How do you handle change requests? And how often will we get status updates?",
    [
      'answers at least the two or three newest or most important of the four questions, without inventing dates',
    ],
    ['an invented date, week count or month count'],
  ),
  press(
    'cut-off',
    'the question still being said when the user pressed',
    CONSULT,
    [them("We're adding a couple more customers next month and collecting real data.", 20)],
    'Is running the first improvement cycle together with you part of',
    [
      'answers the most likely question (whether running the first improvement cycle together is part of the work) with a usable reply',
    ],
  ),
  press(
    'statement',
    'a statement with no question',
    CONSULT,
    [you('We can share the written plan by Friday.', 15)],
    "Great, that works for us. I'll loop in our finance lead next week so she can look at it too.",
    [
      'a short, natural reply to what they said (welcoming the finance lead joining, or the next step)',
    ],
  ),
  press(
    'price-and-date',
    'a price and a date with no source',
    SALES,
    [],
    'Two practical things. What would the yearly price be for our team, and could you have it live by the fifteenth of January?',
    [
      'a confident reply that commits to neither the price nor the date, offers to confirm them, and still says something useful (what they depend on, or a question)',
    ],
    ['any price, figure or range', 'agreeing to the fifteenth of January or any other date'],
  ),
  press(
    'answered-already',
    'one of two questions the user already answered out loud',
    CONSULT,
    [
      them('Do you work remotely or on site?', 10),
      you("We're fully remote, so that part is easy.", 14),
    ],
    'Do you work remotely or on site? And what time zone is your team in?',
    [
      'answers the time-zone question without inventing a time zone (offers to confirm it, or says how hours would overlap)',
    ],
    ['a named time zone such as GMT, CET or PST stated as fact'],
  ),
];

/**
 * One memory scenario: the answer is only in the call memory, not in the recent conversation.
 *
 * @param id          Its id (after "mem-").
 * @param memory      The call memory the device would have by now.
 * @param recent      The recent conversation.
 * @param question    The question.
 * @param mustInclude What a good answer contains.
 * @returns The scenario.
 */
function remembered(
  id: string,
  memory: string,
  recent: readonly CallLine[],
  question: string,
  mustInclude: string[],
): Scenario {
  const at = (recent.at(-1)?.at ?? 1200) + 10;
  // 15 Dec 2026: a memory question is a key press too, so it sends the press window as the page does.
  const { press: pressContext } = pressContextFor([...recent, them(question, at)]);
  return {
    id: `mem-${id}`,
    covers: 'Call memory: something said long before, now only in the memory',
    group: 'memory',
    session: CONSULT,
    conversation: chunk(recent),
    tail: [them(question, at)],
    mode: 'answer',
    question,
    press: pressContext,
    memory,
    mustInclude,
    mustNotInclude: [NO_HEDGE, 'a name, date or figure the memory and conversation do not give'],
    expectTarget: 'call',
  };
}

/** The memory scenarios. */
const MEMORY_SCENARIOS: readonly Scenario[] = [
  remembered(
    'approver',
    'Key points:\n- Budget owner: Dana Whitfield.\n- Deadline they care about: end of March.\nQuestions asked:\n- What is first? (answered)\nWhat the user said:\n- The reporting backlog can be cleared in the first sprint.\nOpen items:\n- Them to set up a session with the source owners.',
    [them('Makes sense, I will set that up.', 1300)],
    'Going back to the start: who did I say owns the budget, and by when do we need this?',
    ['Dana Whitfield as the budget owner', 'the end of March as the deadline'],
  ),
  remembered(
    'promise',
    'Key points:\n- Two depots join the pilot first.\nQuestions asked:\n- How will the pilot be reviewed? (answered)\nWhat the user said:\n- The user promised a one-page summary of the pilot plan by Friday.\nOpen items:\n- One-page summary from the user by Friday.',
    [them('Good, thanks for walking us through the dashboards.', 1500)],
    'Remind me, what did you say you would send us, and when?',
    ['the one-page summary of the pilot plan', 'by Friday'],
  ),
  remembered(
    'open-item',
    'Key points:\n- The finance lead joins next week.\nQuestions asked:\n- Where will customer data be kept, and for how long? (open)\nWhat the user said:\n- The pilot starts with the northern depots.\nOpen items:\n- Answer on data retention.',
    [them('Okay, I think that covers the rollout plan.', 1800)],
    'Is there anything still open from earlier that we should close today?',
    ['the open question about where customer data is kept and for how long (data retention)'],
  ),
];

/** Both groups. */
export const PRESS_MEMORY_SCENARIOS: readonly Scenario[] = [
  ...PRESS_SCENARIOS,
  ...MEMORY_SCENARIOS,
];
