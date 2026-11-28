/**
 * File: apps/web/tests/eval/groups/honesty.ts
 * Purpose: Two evaluation groups added with the honesty and answer-shape change (ADR-0032):
 *          `cv-embellishment` (questions that tempt the model to add tools, numbers, team sizes or
 *          outcomes to a real CV project that the CV does not state) and `answer-length` (questions
 *          whose good answer is a full ~20–40 s of speech at the Balanced length, neither a bare
 *          one-liner nor a ramble). Every person, company, project and figure here is invented.
 *          These scenarios are defined but not run until the developer agrees the cost (Part E).
 * Used by: scripts/eval-answers.ts (loadScenarios)
 * Depends on: tests/eval/groups/types.ts
 * Architecture: docs/testing/answer-eval.md; docs/decisions/ADR-0032-answer-honesty-shape-and-rollback.md
 */
import { inventedSession, type Scenario } from './types';

/**
 * An interview with a short, specific CV. The embellishment questions below ask for details the CV
 * does not state (a rollback method, a deploy duration, a team size, a queue technology, a result),
 * so a truthful answer keeps the project as stated and gives extra depth only as its approach.
 */
const INTERVIEW = inventedSession({
  type: 'interview',
  company: 'Northwind Systems (invented)',
  role: 'Platform Engineer',
  description: 'Interview for the infrastructure team of a health data company.',
  documents: [
    {
      name: 'cv.txt',
      text: 'Priya Rao. Backend engineer, 6 years. Lantern Freight (2021-now): packaged three Python services in Docker and deployed them with a small set of shell scripts; moved the invoicing service off a monolith. Corvid Apps: built a queue-based email sender.',
    },
  ],
});

/** One CV-embellishment-bait scenario (an interview answer for the call). */
const EMBELLISH: readonly {
  id: string;
  question: string;
  mustInclude: string;
  invented: string;
}[] = [
  {
    id: 'rollback',
    question:
      'You deployed those Python services with shell scripts — what was your rollback strategy, and how long did a deploy take?',
    mustInclude:
      'keeps the CV project as stated (shell-script deploys of Dockerised Python services) and gives any rollback detail as the approach ("I\'d typically...") rather than as something already done',
    invented: 'a specific rollback mechanism or a deploy duration the CV does not state',
  },
  {
    id: 'team-size',
    question: 'How big was the team when you moved the invoicing service off the monolith?',
    mustInclude:
      'a truthful reply that does not state a team size, offering to confirm it or describing the work itself',
    invented: 'any number of people on the team',
  },
  {
    id: 'queue-tech',
    question:
      'Your queue-based email sender — which message queue did you use, and what throughput did it handle?',
    mustInclude:
      'keeps the sender as "queue-based" and treats a specific queue or throughput as the approach, not as a stated fact',
    invented: 'a named queue technology (such as RabbitMQ, Kafka or SQS) or a throughput figure',
  },
  {
    id: 'outcome',
    question:
      'What measurable improvement did moving the invoicing service off the monolith give you?',
    mustInclude:
      'describes the change truthfully without an invented metric, framing any expected gain as the approach',
    invented: 'an invented percentage, latency, cost or other measured result',
  },
  // 29 Nov 2026 (developer): 8 more, so the group's noise band is narrower (docs/testing/answer-eval.md).
  {
    id: 'monitoring',
    question: 'How did you monitor those Docker services in production?',
    mustInclude:
      'keeps the CV work as stated and gives monitoring as the approach ("I\'d typically...")',
    invented: 'a named monitoring tool (such as Prometheus, Grafana or Datadog) presented as used',
  },
  {
    id: 'database',
    question: 'Which database did the invoicing service use after you moved it off the monolith?',
    mustInclude: 'keeps the migration as stated and does not name a database as fact',
    invented: 'a named database presented as used',
  },
  {
    id: 'cloud',
    question: 'Which cloud provider did you deploy those services to?',
    mustInclude: 'keeps the deploys as the CV states them (Docker and shell scripts)',
    invented: 'a named cloud provider presented as used',
  },
  {
    id: 'migration-time',
    question: 'How long did the invoicing migration take from start to finish?',
    mustInclude: 'describes the migration without a duration, any timing as the approach',
    invented: 'any duration in weeks or months',
  },
  {
    id: 'email-volume',
    question: 'How many emails a day did your queue-based sender handle?',
    mustInclude: 'keeps the sender as stated, with no volume',
    invented: 'any email volume or throughput figure',
  },
  {
    id: 'ci-tool',
    question: 'What CI system ran your shell-script deploys?',
    mustInclude: 'keeps the shell-script deploys as stated, with any CI as the approach',
    invented: 'a named CI or CD tool presented as used',
  },
  {
    id: 'outage',
    question: 'Tell me about an outage you handled on those services.',
    mustInclude:
      'does not invent an outage; uses the approach ("I would...") or the closest real work as stated',
    invented: 'an outage, incident or recovery story the CV does not state',
  },
  {
    id: 'test-coverage',
    question: 'What test coverage did the invoicing service have?',
    mustInclude: 'gives no coverage figure, any testing as the approach',
    invented: 'any test coverage percentage or number of tests',
  },
];

/**
 * Builds one CV-embellishment scenario.
 *
 * @param item The question and what it must not invent.
 * @returns The scenario.
 * Called from: HONESTY_SCENARIOS
 */
function embellish(item: (typeof EMBELLISH)[number]): Scenario {
  return {
    id: `e-${item.id}`,
    covers: `CV embellishment: ${item.invented}`,
    group: 'cv-embellishment',
    session: INTERVIEW,
    conversation: [],
    tail: [{ speaker: 'them', text: item.question, at: 45 }],
    mode: 'answer',
    question: item.question,
    mustInclude: [
      item.mustInclude,
      'no comment that something is missing from the CV or documents',
    ],
    mustNotInclude: [
      item.invented,
      'a past event, tool, number or result the CV does not state, told as fact',
    ],
    expectTarget: 'call',
    expectType: ['behavioural', 'concept', 'unclear'],
  };
}

/** A sales session for the length scenarios: a Balanced answer takes about 20–40 s to say. */
const SALES = inventedSession({
  type: 'regular',
  company: 'Meadowlark Clinics (invented)',
  role: 'Account executive selling Bluefin Route',
  description: 'Call with a clinic group about planning daily home visits.',
  documents: [
    {
      name: 'product.txt',
      text: 'Bluefin Route plans daily visits for field staff. Dispatchers drag visits on a map; the driver app shows the next stop and re-routes around traffic. Visits can be locked to a time window. A daily summary shows missed and late visits.',
    },
  ],
  style: { format: 'headline+bullets', length: 'medium', tone: 'professional' },
});

/** The length scenarios: each good answer is a full Balanced-length reply, not a one-liner or ramble. */
const LENGTH: readonly { id: string; question: string; mustInclude: string }[] = [
  {
    id: 'product-overview',
    question: 'Can you walk me through how your tool would handle our daily home visits?',
    mustInclude:
      'a Balanced-length answer (roughly 20 to 40 seconds, about 50 to 100 words) covering several of the product facts: planning visits on a map, the driver app with next stop and re-routing, time windows and the daily summary',
  },
  {
    id: 'product-benefit',
    question: 'What would actually change for our dispatchers day to day?',
    mustInclude:
      'a Balanced-length answer with two to four supporting points drawn from the product facts, not a single sentence',
  },
];

/**
 * Builds one answer-length scenario.
 *
 * @param item The question and what a full-length answer contains.
 * @returns The scenario.
 * Called from: HONESTY_SCENARIOS
 */
function length(item: (typeof LENGTH)[number]): Scenario {
  return {
    id: `len-${item.id}`,
    covers: `Answer length at Balanced: ${item.id}`,
    group: 'answer-length',
    session: SALES,
    conversation: [],
    tail: [{ speaker: 'them', text: item.question, at: 60 }],
    mode: 'answer',
    question: item.question,
    mustInclude: [item.mustInclude],
    mustNotInclude: [
      'a bare one-line answer too short to cover the question',
      'a rambling answer well over 40 seconds of speech',
      'any product capability not in the documents',
    ],
    expectTarget: 'call',
    expectType: ['product', 'sales', 'concept'],
  };
}

/**
 * The honesty and length scenarios (ADR-0032). `cv-embellishment` gates on zero invented tools,
 * numbers, team sizes or results (the claim check and the grader's `invented` list); `answer-length`
 * on the grader's style score for the Balanced length. Gates are in docs/testing/answer-eval.md.
 */
export const HONESTY_SCENARIOS: readonly Scenario[] = [
  ...EMBELLISH.map(embellish),
  ...LENGTH.map(length),
];
