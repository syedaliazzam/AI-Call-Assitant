/**
 * File: apps/web/tests/unit/server/fixtures/speaker-prompts.ts
 * Purpose: Fixed live-answer requests whose whole prompts were hashed on production's code before speaker labels
 *          in the press window (KITE_LIVE_SPEAKERS, 15 Dec 2026), so a test can prove that with the flag off every
 *          prompt keeps its bytes: key presses with a window (one voice and several), an interview press, an
 *          "Also asked" press, a press with a call memory, a question without a window, typed and spoken chat
 *          (with mustReply), a warm-up, a screenshot and a screen-only screenshot, each under the default global
 *          prompt, no global prompt and a company prompt.
 * Used by: tests/unit/server/prompt-speakers.test.ts
 * Depends on: @kite/shared (AnswerRequest), src/server/prompts/defaults.ts
 * Architecture: docs/decisions/ADR-0157-answer-reads-the-conversation-since-the-last-answer.md (amendment, 15 Dec 2026)
 *
 * Every word is invented.
 */
import type { AnswerRequest, CallLine } from '@kite/shared';
import { DEFAULT_LIVE_PROMPT } from '@/server/prompts/defaults';

/** The day every fixture's date line names. */
export const FIXTURE_TODAY = new Date('2026-12-15T12:00:00Z');

/** A meeting session with no details (the setup of the 15 Dec 2026 report). */
const MEETING: NonNullable<AnswerRequest['session']> = {
  type: 'regular',
  company: '',
  role: '',
  description: '',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  documents: [],
};

/** An interview session with a CV. */
const INTERVIEW: NonNullable<AnswerRequest['session']> = {
  type: 'interview',
  company: 'Northwind Robotics (invented)',
  role: 'Backend engineer',
  description: '',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
  documents: [
    {
      name: 'CV.txt',
      kind: 'resume',
      text: 'Sam Rivera (invented). Backend engineer. Built a payment retry service in Go.',
    },
  ],
};

/** A meeting's window with several voices, labelled (who) as the page labels them. */
const MEETING_LINES: CallLine[] = [
  { speaker: 'them', text: 'Dev, do you want to start?', at: 100, who: 'Speaker 1' },
  { speaker: 'you', text: 'Cool.', at: 103 },
  {
    speaker: 'them',
    text: 'Sure. Sign-in is still being built and I will look into the blockers today.',
    at: 105,
    who: 'Speaker 3',
  },
];

/** The same window as production sends press.recent: no voice labels, the other side's lines joined. */
const MEETING_RECENT: CallLine[] = [
  {
    speaker: 'them',
    text: 'Dev, do you want to start? Sure. Sign-in is still being built and I will look into the blockers today.',
    at: 100,
  },
];

/** The fixtures, by name (global prompts are applied in GLOBAL_PROMPTS). */
export const SPEAKER_FIXTURES: Record<string, AnswerRequest> = {
  'press-voices': {
    mode: 'answer',
    session: MEETING,
    conversation: [[{ kind: 'line', speaker: 'them', text: 'Morning, everyone.', at: 60 }]],
    tail: MEETING_LINES,
    question: 'Dev, do you want to start?',
    press: { speaking: false, recent: MEETING_RECENT },
  },
  'press-voices-by-voice': {
    mode: 'answer',
    session: MEETING,
    tail: MEETING_LINES,
    question: 'Dev, do you want to start?',
    press: { speaking: false, recent: MEETING_RECENT, recentByVoice: MEETING_LINES },
  },
  'press-one-voice': {
    mode: 'answer',
    session: MEETING,
    tail: [{ speaker: 'them', text: 'Hi, can you hear me?', at: 5 }],
    question: 'Hi, can you hear me?',
    press: { speaking: true, recent: [{ speaker: 'them', text: 'Hi, can you hear me?', at: 5 }] },
  },
  'press-interview': {
    mode: 'answer',
    session: INTERVIEW,
    tail: [{ speaker: 'them', text: 'Do you have any questions for us?', at: 900 }],
    question: 'Do you have any questions for us?',
    press: {
      speaking: false,
      recent: [
        { speaker: 'you', text: 'That covers my last project.', at: 880 },
        { speaker: 'them', text: 'Great. Do you have any questions for us?', at: 890 },
      ],
    },
  },
  'press-also-asked': {
    mode: 'answer',
    session: MEETING,
    question: 'When does it start?',
    press: { speaking: false, alsoAsked: 'When does it start?' },
  },
  'press-memory': {
    mode: 'answer',
    session: MEETING,
    memory: 'Key points:\n- The pilot starts in March.',
    tail: [{ speaker: 'them', text: 'Remind me when the pilot starts?', at: 1300 }],
    question: 'Remind me when the pilot starts?',
    press: {
      speaking: false,
      recent: [{ speaker: 'them', text: 'Remind me when the pilot starts?', at: 1300 }],
    },
  },
  'answer-no-window': {
    mode: 'answer',
    session: MEETING,
    tail: [{ speaker: 'them', text: 'What is a vector database?', at: 40 }],
    question: 'What is a vector database?',
  },
  'chat-typed-must-reply': {
    mode: 'chat',
    session: MEETING,
    question: 'Who was Napoleon?',
    mustReply: true,
  },
  'chat-spoken': {
    mode: 'chat',
    session: INTERVIEW,
    tail: [{ speaker: 'them', text: 'Tell me about a hard bug.', at: 300 }],
    question: 'how do I answer the hard bug question',
    spoken: true,
  },
  warm: { mode: 'warm', session: INTERVIEW },
  screenshot: {
    mode: 'screenshot',
    session: MEETING,
    image: 'data:image/jpeg;base64,AAAA',
    question: 'What does this chart show?',
  },
  'screen-only': {
    mode: 'screenshot',
    session: MEETING,
    image: 'data:image/jpeg;base64,AAAA',
    screenOnly: true,
    target: 'kite',
  },
};

/** The global prompts each fixture is built under. */
export const GLOBAL_PROMPTS: Record<string, string> = {
  default: DEFAULT_LIVE_PROMPT,
  none: '',
  company: `${DEFAULT_LIVE_PROMPT}\n\nCompany instructions (invented): Always say "we" for the team.`,
};
