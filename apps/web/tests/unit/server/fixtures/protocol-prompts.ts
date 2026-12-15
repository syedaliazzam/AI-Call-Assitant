/**
 * File: apps/web/tests/unit/server/fixtures/protocol-prompts.ts
 * Purpose: Fixed live-answer requests (every mode, session type, format and length the prompt reacts to) whose
 *          prompts were hashed on main at c1a5ba7, before the KITE_LIVE_PROTOCOL work. With the flag off, the server
 *          must send exactly those bytes, even when the page also sends the new voice-split window
 *          (press.recentByVoice), so prompt-protocol-off.test.ts compares each prompt's SHA-256 with the hash
 *          recorded here.
 * Used by: tests/unit/server/prompt-protocol-off.test.ts
 * Depends on: @kite/shared (AnswerRequest, SessionContext)
 * Architecture: ADR-0193 (the live answer protocol v2 behind KITE_LIVE_PROTOCOL)
 *
 * Every session, line and question here is invented.
 */
import type { AnswerRequest, CallLine, SessionContext } from '@kite/shared';

/** The day every fixture's date line names (prompt.ts todayLine()). */
export const FIXTURE_TODAY = new Date('2026-12-16T10:00:00Z');

/** A session with nothing but the defaults (the team's 15 Dec 2026 setup). */
const BLANK: SessionContext = {
  type: 'regular',
  company: '',
  role: '',
  description: '',
  keyTerms: [],
  instructions: '',
  documents: [],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  codingLanguage: '',
} as unknown as SessionContext;

/** An interview session with a CV. */
const INTERVIEW: SessionContext = {
  ...BLANK,
  type: 'interview',
  company: 'Northwind',
  role: 'Backend engineer',
  description: 'Second-round interview.',
  documents: [{ name: 'CV', text: 'Backend engineer, five years, payments services in Go.' }],
  style: { format: 'paragraph', length: 'short', tone: 'simple' },
} as unknown as SessionContext;

/** A sales session with documents, instructions and the detailed length. */
const SALES: SessionContext = {
  ...BLANK,
  type: 'sales',
  company: 'Brightline',
  role: 'Account executive',
  keyTerms: ['Team plan', 'Enterprise'],
  instructions: 'Keep it friendly.',
  documents: [{ name: 'Pricing', text: 'Team plan: $40 per seat per month.' }],
  style: { format: 'bullets', length: 'detailed', tone: 'confident' },
} as unknown as SessionContext;

/** A meeting's window: two voices on the other side and the user, as the page sends press.recent. */
const RECENT: CallLine[] = [
  { speaker: 'them', at: 60, text: 'Okay, let us go round. Dev, do you want to start?' },
  { speaker: 'you', at: 63, text: 'Cool.' },
  { speaker: 'them', at: 65, text: 'Sure. Three things are in progress, and a few blockers.' },
];

/** The same window split by voice, with the voice labels (press.recentByVoice). */
export const RECENT_BY_VOICE: CallLine[] = [
  {
    speaker: 'them',
    at: 60,
    text: 'Okay, let us go round. Dev, do you want to start?',
    who: 'Speaker 1',
  },
  { speaker: 'you', at: 63, text: 'Cool.' },
  {
    speaker: 'them',
    at: 65,
    text: 'Sure. Three things are in progress, and a few blockers.',
    who: 'Speaker 2',
  },
];

/**
 * SHA-256 of JSON.stringify(buildPrompt(request, DEFAULT_LIVE_PROMPT, { today: FIXTURE_TODAY })) for each
 * fixture, recorded on main at c1a5ba7 (16 Dec 2026), before any KITE_LIVE_PROTOCOL code existed.
 */
export const GOLDEN_HASHES: Readonly<Record<string, string>> = {
  'press-blank-window': '1749184aecfe2fd04eacd8deaed89ad0c482e366ae0a83a049f650e3289513f1',
  'press-interview-question': 'ac41e27930e2a48b36a563dded48487a3a133451afaada5710da5cef2b858b69',
  'press-sales-detailed': '976ffbe518157f856ee7cfe756f41406b84f07184ab896056c0e47ee6a4586c0',
  'press-also-asked': '973a4efcb14759107db16ef253910cc06c75ef11f2efe0ed41f4bf1d121e4aec',
  'answer-no-window': '10a60d0b8f7bb3feab053705a568eacebb27c25552d7775204a209be8316e184',
  'chat-auto': 'faec82209772dc2d06b167f14ccc8792450ec1d008b3cc5b6f0f4184df0ffaad',
  'chat-kite-must-reply': 'cc5ea029fbb0e296f9b93b9e208460ca0a443b8adc961e8b7f1bd71d5ee5e819',
  'chat-call-spoken': '5f84fe24f93d85efb928856aa5714693956335f5b66af141267c78e6ef8d8558',
  'screenshot-question': '304af1a39e343867d254cefd21d4ecd6d2a78e734ddc276775d5df7bab38501a',
  'screen-only': '99c3cc2bc68c0f9dff112932c3fdb0f01052a9b90cc818d3203b43fb2cc15142',
  warm: '4672fda174ab46c01ba0554695356753a1ab7e17e07fbc06d55308a2c8142f8a',
  'press-previous-rules': '9063014af5fab3b4fb81c8c483d297ec252e0f91dcbf3c51df9a49bf7ce811b4',
};

/** One fixture: a name and the request. */
export interface PromptFixture {
  /** Its name (the key of its recorded hash). */
  name: string;
  /** The request. */
  request: AnswerRequest;
}

/** The fixtures, in a fixed order. */
export const PROMPT_FIXTURES: readonly PromptFixture[] = [
  {
    name: 'press-blank-window',
    request: {
      mode: 'answer',
      session: BLANK,
      question: 'Sure. Three things are in progress, and a few blockers.',
      press: { speaking: false, recent: RECENT },
      tail: RECENT,
    },
  },
  {
    name: 'press-interview-question',
    request: {
      mode: 'answer',
      session: INTERVIEW,
      question: 'How would you design rate limiting for a public API?',
      press: {
        speaking: false,
        recent: [
          {
            speaker: 'them',
            at: 120,
            text: 'How would you design rate limiting for a public API?',
          },
        ],
      },
      conversation: [
        [
          { kind: 'line', speaker: 'them', at: 10, text: 'Thanks for joining.' },
          { kind: 'line', speaker: 'you', at: 12, text: 'Happy to be here.' },
        ],
      ],
    },
  },
  {
    name: 'press-sales-detailed',
    request: {
      mode: 'answer',
      session: SALES,
      question: 'What does the Team plan cost per seat?',
      press: {
        speaking: true,
        recent: [{ speaker: 'them', at: 200, text: 'What does the Team plan cost per seat?' }],
      },
    },
  },
  {
    name: 'press-also-asked',
    request: {
      mode: 'answer',
      session: BLANK,
      question: 'And the timeline?',
      press: { speaking: false, alsoAsked: 'And the timeline?' },
    },
  },
  {
    name: 'answer-no-window',
    request: { mode: 'answer', session: INTERVIEW, question: 'Tell me about yourself.' },
  },
  {
    name: 'chat-auto',
    request: { mode: 'chat', session: BLANK, question: 'Tell me about the Holocaust.' },
  },
  {
    name: 'chat-kite-must-reply',
    request: {
      mode: 'chat',
      session: BLANK,
      question: 'Hello, are you there?',
      target: 'kite',
      mustReply: true,
    },
  },
  {
    name: 'chat-call-spoken',
    request: {
      mode: 'chat',
      session: SALES,
      question: 'what do we say about data residency',
      target: 'call',
      spoken: true,
    },
  },
  {
    name: 'screenshot-question',
    request: {
      mode: 'screenshot',
      session: INTERVIEW,
      question: 'What is the bug here?',
      image: 'data:image/jpeg;base64,AAAA',
    },
  },
  {
    name: 'screen-only',
    request: {
      mode: 'screenshot',
      session: BLANK,
      screenOnly: true,
      target: 'kite',
      image: 'data:image/jpeg;base64,AAAA',
    },
  },
  {
    name: 'warm',
    request: { mode: 'warm', session: SALES },
  },
  {
    name: 'press-previous-rules',
    request: {
      mode: 'answer',
      session: BLANK,
      styleVersion: 'previous',
      question: 'Can you hear me?',
      press: { speaking: false, recent: [{ speaker: 'them', at: 5, text: 'Can you hear me?' }] },
    },
  },
];
