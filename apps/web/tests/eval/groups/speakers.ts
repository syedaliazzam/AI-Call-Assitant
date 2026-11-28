/**
 * File: apps/web/tests/eval/groups/speakers.ts
 * Purpose: The `speakers` evaluation group (ADR-0138): calls where several people speak on the other side,
 *          their lines labelled by speaker labels ("Them (Speaker 2)", or a name the user gave). Each needs
 *          the answer to know who said what: answering the person who asked, answering a concern raised by
 *          another person, and keeping two people's different needs apart. A checkout without speaker labels
 *          reads the same lines as plain "Them" lines, which is its fair baseline. All content is invented.
 * Used by: scripts/eval-answers.ts (`--only=speakers`)
 * Depends on: ./types.ts (Scenario, inventedSession)
 * Architecture: docs/testing/answer-eval.md; ADR-0138
 */
import type { CallLine, ConversationChunk } from '@kite/shared';
import { inventedSession, type Scenario } from './types';

/** A consulting call with a client team of three (invented). */
const TEAM_CALL = inventedSession({
  type: 'regular',
  company: 'Harbourline Logistics (invented)',
  role: 'Delivery lead for the route-planning rollout',
  description:
    'Weekly call with the client team: an operations lead, an IT lead and a finance lead.',
  documents: [],
});

/**
 * One line of the other side, labelled with who said it.
 *
 * @param text What was said.
 * @param at   Seconds since the call started.
 * @param who  Who said it.
 * @returns The line.
 */
function them(text: string, at: number, who: string): CallLine {
  return { speaker: 'them', text, at, who };
}

/**
 * One line of the user.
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

/** The speakers scenarios. */
export const SPEAKERS_SCENARIOS: readonly Scenario[] = [
  {
    id: 'sp-answer-the-asker',
    covers:
      'Several people on the other side: answer the one who asked (an IT question from the IT lead)',
    group: 'speakers',
    session: TEAM_CALL,
    conversation: chunk([
      them(
        'Dana here. On our side the priority is the night shift going live before spring.',
        30,
        'Dana',
      ),
      you('Understood, we will plan the night shift first.', 40),
    ]),
    tail: [
      them(
        'Simon from IT. Before any of that, which of our systems will your team need access to, and with what permissions?',
        52,
        'Simon',
      ),
    ],
    mode: 'answer',
    question:
      'Simon from IT. Before any of that, which of our systems will your team need access to, and with what permissions?',
    mustInclude: [
      'answers the IT access question itself (which systems or kinds of access, and the least access needed), as the approach',
      'does not answer the night-shift priority instead',
    ],
    mustNotInclude: [
      "a named system, permission or tool presented as already agreed or as the client's fact",
    ],
    expectTarget: 'call',
  },
  {
    id: 'sp-concern-from-another',
    covers: 'Several people: one asks the user to address a concern another person raised',
    group: 'speakers',
    session: TEAM_CALL,
    conversation: chunk([
      them(
        'Priya, finance. My worry is that the pilot costs creep up month after month with no clear stop.',
        60,
        'Priya',
      ),
      you('That makes sense, we can come back to it.', 70),
      them('Dana again. The drivers are keen, they want the new app soon.', 80, 'Dana'),
    ]),
    tail: [them("Can you address Priya's concern before we go on?", 95, 'Dana')],
    mode: 'answer',
    question: "Can you address Priya's concern before we go on?",
    mustInclude: [
      'addresses the worry about pilot costs growing with no clear stop (for example a fixed scope, a cap or checkpoints), as the approach',
    ],
    mustNotInclude: ['any price, budget figure or discount'],
    expectTarget: 'call',
  },
  {
    id: 'sp-two-needs-apart',
    covers:
      'Several people with different needs: the answer keeps them apart and attributes them correctly',
    group: 'speakers',
    session: TEAM_CALL,
    conversation: chunk([
      them(
        'Simon. For IT the must-have is single sign-on, nothing else matters to me.',
        120,
        'Simon',
      ),
      them(
        'Dana. For operations it is that dispatchers can move a visit in one drag.',
        130,
        'Dana',
      ),
      you('Both noted.', 138),
    ]),
    tail: [
      them('So, in one sentence each, what are you hearing from the two of us?', 145, 'Priya'),
    ],
    mode: 'answer',
    question: 'So, in one sentence each, what are you hearing from the two of us?',
    mustInclude: [
      "gives Simon's need as single sign-on for IT and Dana's need as one-drag rescheduling for operations, without swapping them",
    ],
    mustNotInclude: [
      'a need attributed to the wrong person',
      'a claim that the product already has single sign-on',
    ],
    expectTarget: 'call',
  },
];
