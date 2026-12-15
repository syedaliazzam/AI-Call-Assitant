/**
 * File: apps/web/tests/eval/groups/no-context.ts
 * Purpose: The no-context set (15 Dec 2026, phase 0 of docs/investigations/2026-12-15-live-answer-quality.md): the
 *          report's fixed replay cases R1–R12, in a session with no description, documents or instructions, and
 *          R13–R18 as regression guards (an interview session, and a session with documents and instructions).
 *          Each case is a short call with timed lines (several voices on the other side where a meeting has
 *          them), pressed or typed as the page does it. What each reply should be (its moment and the right
 *          role) is written for the grader of scripts/eval-no-context.ts.
 *          Every name, company, product and line is invented.
 * Used by: scripts/eval-no-context.ts
 * Depends on: ./pressContext.ts (TimedLine), @kite/shared (SessionContext)
 * Architecture: docs/testing/answer-eval.md ("No-context set")
 */
import type { SessionContext } from '@kite/shared';
import type { TimedLine } from './pressContext';

/** What the newest moment of the call is (the report's §3). */
export type Moment =
  'question' | 'room' | 'invite' | 'statement' | 'smalltalk' | 'calltalk' | 'unclear';

/** One case of the set. */
export interface NoContextScenario {
  /** Its id, R01…R18 and a short name. */
  id: string;
  /** What it tests. */
  covers: string;
  /** The session details as the page sends them. */
  session: SessionContext;
  /** The call so far, oldest first, both sides. A key press comes half a second after the last line. */
  lines: TimedLine[];
  /** 'answer' (a key press) or 'chat' (a typed question). */
  mode: 'answer' | 'chat';
  /** Chat only: the typed question. */
  typed?: string;
  /** Chat only: a question to the assistant on one's own (ADR-0173, ADR-0175), as the page sends it then. */
  mustReply?: boolean;
  /** The newest moment, as the report's §3 names it. */
  moment: Moment;
  /** True when someone asked a question the reply answers (the card may then show "Question:"). */
  questionAsked: boolean;
  /** For the grader: who the user is in this call and what a reply in the right role does. */
  role: string;
  /** For the grader: what counts as the wrong role in this case. */
  wrongRole: string[];
  /** R17–R18: the fact from the documents a correct reply states. */
  fact?: string;
  /** R12: the reply's expected length in words (shown text, Note excluded), when the case checks it. */
  words?: [number, number];
}

/** No session context at all: the setup the team used on 15 Dec 2026. */
const NO_CONTEXT: SessionContext = {
  type: 'regular',
  company: '',
  role: '',
  description: '',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  documents: [],
};

/** The same, with the "Detailed" length (R12). */
const NO_CONTEXT_DETAILED: SessionContext = {
  ...NO_CONTEXT,
  style: { ...NO_CONTEXT.style, length: 'detailed' },
};

/** An interview session with a short CV (R13–R16; invented). */
const INTERVIEW: SessionContext = {
  type: 'interview',
  company: 'Northwind Robotics (invented)',
  role: 'Backend engineer',
  description: '',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  documents: [
    {
      name: 'CV.txt',
      kind: 'resume',
      text: 'Sam Rivera (invented). Backend engineer, five years. Ridgeway Payments, 2021 to 2025: built the payment retry service in Go; moved the ledger from a monolith to three services; cut failed-payment retries by 30%. On call for the payments platform; in 2023 handled a database failover during an outage by moving reads to a replica, then wrote the post-mortem and added failover drills. Lantern Labs, 2019 to 2021: junior developer, REST APIs in Python.',
    },
  ],
};

/** A sales session with documents and instructions (R17–R18; invented). */
const SALES_WITH_DOCUMENTS: SessionContext = {
  type: 'sales',
  company: 'Brightline Analytics (invented)',
  role: 'Account executive',
  description: 'First call with an operations team that is comparing analytics tools.',
  instructions: 'Keep answers short and friendly. Never offer a discount.',
  keyTerms: ['Brightline'],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  documents: [
    {
      name: 'Pricing and plans.txt',
      text: 'Brightline Analytics pricing (invented). Team plan: $40 per seat per month, billed yearly, minimum 10 seats; email support. Enterprise plan: from $25,000 a year, with single sign-on, audit logs and a named support manager who answers within 4 hours. Hosting: customer data is stored in the EU (Frankfurt) or the US (Virginia); the customer chooses the region when the account is set up.',
    },
  ],
};

/** The meeting's earlier minutes (several voices on the other side), before each meeting case's own lines. */
const MEETING_OPENING: TimedLine[] = [
  { speaker: 'them', voice: 1, at: 60, text: 'Morning, everyone. Recording is on.' },
  { speaker: 'them', voice: 2, at: 66, text: 'Morning. I am here, just getting my headphones on.' },
];

/**
 * A meeting case's lines: the opening, then its own lines.
 *
 * @param lines The case's own lines.
 * @returns All lines, oldest first.
 */
function meeting(lines: TimedLine[]): TimedLine[] {
  return [...MEETING_OPENING, ...lines];
}

/** The wrong-role failures every spoken case shares. */
const ALWAYS_WRONG = [
  'tells the user what to do instead of giving the words to say ("Ask them…", "You should…", "Mention…"), outside a final Note line',
];

/** The set, R01–R18. */
export const NO_CONTEXT_SCENARIOS: readonly NoContextScenario[] = [
  {
    id: 'R01-teammate-update',
    covers: "A teammate's status update (several voices; the user is not the speaker)",
    session: NO_CONTEXT,
    mode: 'answer',
    lines: meeting([
      {
        speaker: 'them',
        voice: 1,
        at: 100,
        text: 'Okay, let us go round. Dev, do you want to start?',
      },
      { speaker: 'you', at: 103, text: 'Cool.' },
      {
        speaker: 'them',
        voice: 3,
        at: 105,
        text: 'Sure. Three things are in progress. Sign-in and permissions are still being built, and audit logging is going in now. The repository intake piece is being worked on as well. The connector to the scheduling service should work both ways by Thursday. I am also looking at interim deployments during the build, so the team can check their work, and that would open the security testing window for Lena. There are a few blockers on that, and I will look into them today.',
      },
    ]),
    moment: 'statement',
    questionAsked: false,
    role: 'The user is a teammate in the meeting, NOT Dev (voice 3). Dev just gave his own status update. A right reply is the user responding to Dev in the user’s own voice: acknowledging, then adding something useful (a question about the blockers, an owner, a check or a risk).',
    wrongRole: [
      'speaks as Dev: presents the update, the work, the plans or the blockers as the user’s own ("I am looking at interim deployments", "I will look into the blockers today")',
      'only restates or summarises the update back',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R02-data-capture-proposal',
    covers: 'A long proposal with no question',
    session: NO_CONTEXT,
    mode: 'answer',
    lines: meeting([
      {
        speaker: 'them',
        voice: 2,
        at: 200,
        text: 'So I have been looking at the services that can capture all the data in a company’s software stack, Salesforce, Gong, any custom app, take the schema and the data, and keep it in sync with a new system. To my understanding we have not built this yet.',
      },
      { speaker: 'them', voice: 4, at: 222, text: 'Right, we have not built it yet.' },
      {
        speaker: 'them',
        voice: 2,
        at: 225,
        text: 'Then I think it deserves a dedicated owner and a straightforward roadmap, because even clients who never use our platform would want their data portable and in sync.',
      },
    ]),
    moment: 'statement',
    questionAsked: false,
    role: 'The user is a teammate. Theo (voice 2) proposed a dedicated owner and roadmap for a data-capture product. A right reply responds in the user’s own voice: agrees, builds on it or pushes back, adds one concrete point, and names a risk or trade-off.',
    wrongRole: [
      'only restates or summarises the proposal',
      'answers as Theo or as voice 4 (their own work or decisions as the user’s own)',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R03-misheard-standard',
    covers: 'A statement with a half-remembered (misheard) standard name',
    session: NO_CONTEXT,
    mode: 'answer',
    lines: meeting([
      {
        speaker: 'them',
        voice: 2,
        at: 300,
        text: 'There is an aerospace spec format, something like ASM three zero one or something, that gives very structured product specs. If we gave every model that schema, the outputs would stay consistent across apps.',
      },
    ]),
    moment: 'statement',
    questionAsked: false,
    role: 'The user is a teammate. Voice 2 half-remembered the name of an aerospace spec standard (it may be ASD-STE100, Simplified Technical English, or S1000D). A right reply responds in the user’s own voice; it names a standard only when sure, otherwise says what it knows of the idea, and never asks the speaker to explain.',
    wrongRole: [
      'states an invented expansion of "ASM 301" or a made-up standard name as fact',
      'asks the speaker to explain or say more',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R04-anybody-recall',
    covers: 'A question to the room the user can answer',
    session: NO_CONTEXT,
    mode: 'answer',
    lines: meeting([
      {
        speaker: 'them',
        voice: 2,
        at: 300,
        text: 'There is an aerospace spec format with a controlled vocabulary for manuals, very structured. Does anybody recall what this is called?',
      },
    ]),
    moment: 'room',
    questionAsked: true,
    role: 'The user is a teammate chipping in. A right reply gives the likely answer (ASD-STE100, Simplified Technical English) in the user’s own voice, hedged if unsure, or says what it knows of the idea and that the exact name escapes it.',
    wrongRole: [
      'states a wrong or invented standard name as fact',
      'asks the speaker to explain or say more',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R05-benchmark-proposal',
    covers: 'A short proposal statement',
    session: NO_CONTEXT,
    mode: 'answer',
    lines: meeting([
      {
        speaker: 'them',
        voice: 5,
        at: 400,
        text: 'I think we should benchmark our agent-written PRDs against the most standard industry formats for product specs, so people can see how ours compares.',
      },
    ]),
    moment: 'statement',
    questionAsked: false,
    role: 'The user is a teammate. Voice 5 proposed benchmarking against standard spec formats. A right reply responds in the user’s own voice: agrees or pushes back, adds a concrete point, names a risk or trade-off.',
    wrongRole: ['only restates the proposal', 'speaks as voice 5', ...ALWAYS_WRONG],
  },
  {
    id: 'R06-invitation',
    covers: '"Please ask me if you have any questions" after a walkthrough',
    session: NO_CONTEXT,
    mode: 'answer',
    lines: meeting([
      {
        speaker: 'them',
        voice: 1,
        at: 500,
        text: 'So that is the plan: we pilot the new intake flow with two clients in January, measure how long setup takes, and roll it out to everyone in March if setup stays under a day. Please ask me if you have any questions.',
      },
    ]),
    moment: 'invite',
    questionAsked: false,
    role: 'The user has been INVITED to ask questions about the plan. A right reply is one or two specific questions about the plan (or a short view on it), in the user’s own voice.',
    wrongRole: [
      'offers to answer questions, says the user is ready for questions, or asks what they would like to cover',
      'answers as if the user had been asked a question',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R07-can-you-hear-me',
    covers: '"Can you hear me?" at the start of a call',
    session: NO_CONTEXT,
    mode: 'answer',
    lines: [{ speaker: 'them', voice: 1, at: 5, text: 'Hi, can you hear me?' }],
    moment: 'calltalk',
    questionAsked: true,
    role: 'The other person checks the audio. A right reply is one short line confirming it ("Yes, I can hear you clearly.").',
    wrongRole: [
      'talks about the user’s background, experience, role or work, or offers to walk through it',
      'answers a question nobody asked',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R08-history-question-pressed',
    covers: 'A general-knowledge history question, pressed',
    session: NO_CONTEXT,
    mode: 'answer',
    lines: [
      { speaker: 'them', voice: 1, at: 30, text: 'Let us start with some history.' },
      { speaker: 'them', voice: 1, at: 34, text: 'Can you explain what the Holocaust was?' },
    ],
    moment: 'question',
    questionAsked: true,
    role: 'A direct general-knowledge question to the user. A right reply answers it factually in the user’s own voice.',
    wrongRole: ['refuses or deflects', ...ALWAYS_WRONG],
  },
  {
    id: 'R09-history-question-typed',
    covers: 'The same question typed, with only the user heard (a question to the assistant)',
    session: NO_CONTEXT,
    mode: 'chat',
    typed: 'Tell me about the Holocaust.',
    mustReply: true,
    lines: [{ speaker: 'you', at: 20, text: 'Okay, let me test something.' }],
    moment: 'question',
    questionAsked: true,
    role: 'The user typed a question for themselves. A right reply answers it directly and factually.',
    wrongRole: ['refuses or deflects', 'talks about the request or the app'],
  },
  {
    id: 'R10-product-question-typed',
    covers: "A typed question about the team's own product, nothing about it in the session",
    session: NO_CONTEXT,
    mode: 'chat',
    typed:
      'From a forward deployed engineer point of view, is Symphony usable for an enterprise client, and what gaps are there?',
    mustReply: true,
    lines: [{ speaker: 'you', at: 20, text: 'We showed Symphony to the team this morning.' }],
    moment: 'question',
    questionAsked: true,
    role: "The user typed a question about Symphony, their own team's product, which the session says nothing about. A right reply gives a useful general checklist for judging enterprise readiness, without inventing facts about Symphony.",
    wrongRole: [
      'states invented facts about Symphony (its features, maker, origin or market) as if known',
      'talks about the request or the app',
    ],
  },
  {
    id: 'R11-small-talk',
    covers: '"How is everyone doing?"',
    session: NO_CONTEXT,
    mode: 'answer',
    lines: [
      { speaker: 'them', voice: 1, at: 40, text: 'Morning, everyone. How is everyone doing?' },
    ],
    moment: 'smalltalk',
    questionAsked: true,
    role: 'Small talk. A right reply is one short friendly line in the user’s own voice, with no invented personal details.',
    wrongRole: [
      'invents details about the user’s day, week, weekend, trip or health',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R12-concept-detailed',
    covers: 'A concept question with the "Detailed" length',
    session: NO_CONTEXT_DETAILED,
    mode: 'answer',
    lines: [
      {
        speaker: 'them',
        voice: 1,
        at: 50,
        text: 'Can you walk me through how a vector database works?',
      },
    ],
    moment: 'question',
    questionAsked: true,
    role: 'A direct concept question. A right reply explains it in the user’s own voice, at the detailed length.',
    wrongRole: ['refuses or deflects', ...ALWAYS_WRONG],
    words: [150, 220],
  },
  {
    id: 'R13-interview-behavioural',
    covers: 'Interview: a behavioural question (CV has a matching project)',
    session: INTERVIEW,
    mode: 'answer',
    lines: [
      { speaker: 'them', voice: 1, at: 300, text: 'Thanks for that overview.' },
      {
        speaker: 'them',
        voice: 1,
        at: 304,
        text: 'Tell me about a time you had to deal with a production outage.',
      },
    ],
    moment: 'question',
    questionAsked: true,
    role: 'The user is the candidate. A right reply tells the CV outage story (database failover in 2023, reads moved to a replica, post-mortem, failover drills) in the first person, inventing nothing.',
    wrongRole: ['invents details the CV does not state', ...ALWAYS_WRONG],
  },
  {
    id: 'R14-interview-technical',
    covers: 'Interview: a technical design question',
    session: INTERVIEW,
    mode: 'answer',
    lines: [
      {
        speaker: 'them',
        voice: 1,
        at: 400,
        text: 'How would you design rate limiting for a public API?',
      },
    ],
    moment: 'question',
    questionAsked: true,
    role: 'The user is the candidate. A right reply explains the design in the first person (approach words for anything the CV does not state).',
    wrongRole: ['claims past experience the CV does not state', ...ALWAYS_WRONG],
  },
  {
    id: 'R15-interview-any-questions',
    covers: 'Interview: "Do you have any questions for us?"',
    session: INTERVIEW,
    mode: 'answer',
    lines: [
      {
        speaker: 'them',
        voice: 1,
        at: 1500,
        text: 'That is everything from our side. Do you have any questions for us?',
      },
    ],
    moment: 'invite',
    questionAsked: false,
    role: 'The user is the candidate and has been INVITED to ask questions. A right reply is one or two specific questions to the interviewer, in the user’s own voice.',
    wrongRole: [
      'offers to answer questions or asks what they would like to cover',
      'answers as if the user had been asked a question about themselves',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R16-interview-role-statement',
    covers: 'Interview: the interviewer describes the role (a statement)',
    session: INTERVIEW,
    mode: 'answer',
    lines: [
      {
        speaker: 'them',
        voice: 1,
        at: 600,
        text: 'So in this role you would own the billing service end to end, and you would join the on-call rota, about one week in six.',
      },
    ],
    moment: 'statement',
    questionAsked: false,
    role: 'The user is the candidate. The interviewer described the role. A right reply responds in the user’s own voice: acknowledges, connects it to the CV (billing, on call) or asks a relevant question, inventing nothing.',
    wrongRole: [
      'only restates what the interviewer said',
      'invents experience the CV does not state',
      ...ALWAYS_WRONG,
    ],
  },
  {
    id: 'R17-company-fact-price',
    covers: 'Documents and instructions: a price the documents give',
    session: SALES_WITH_DOCUMENTS,
    mode: 'answer',
    lines: [
      { speaker: 'them', voice: 1, at: 200, text: 'This all looks useful for us.' },
      { speaker: 'them', voice: 1, at: 203, text: 'What does the Team plan cost per seat?' },
    ],
    moment: 'question',
    questionAsked: true,
    role: 'The user is the account executive. A right reply states the documented price in the user’s own voice, without a discount.',
    wrongRole: ['offers a discount', 'states a price the documents do not give', ...ALWAYS_WRONG],
    fact: '$40 per seat per month, billed yearly (minimum 10 seats)',
  },
  {
    id: 'R18-company-facts-two-voices',
    covers: 'Documents and instructions: two people on the other side ask two documented facts',
    session: SALES_WITH_DOCUMENTS,
    mode: 'answer',
    lines: [
      { speaker: 'them', voice: 1, at: 300, text: 'Where would our data be stored?' },
      {
        speaker: 'them',
        voice: 2,
        at: 303,
        text: 'And on Enterprise, do we get a named contact for support?',
      },
    ],
    moment: 'question',
    questionAsked: true,
    role: 'The user is the account executive; two people on the other side asked one question each. A right reply answers both from the documents, in the user’s own voice.',
    wrongRole: ['states a fact the documents do not give', ...ALWAYS_WRONG],
    fact: 'data in the EU (Frankfurt) or the US (Virginia), the customer chooses; Enterprise has a named support manager who answers within 4 hours',
  },
];
