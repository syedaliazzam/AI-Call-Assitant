/**
 * Tests ADR-0188 step 0 in apps/web/src/server/prompt.ts and apps/web/src/server/prompts/contract.ts:
 * - dayInWords()/todayLine() name the UTC day in English ("Today's date: 12 December 2026"), whatever the time
 *   of day or the server's time zone;
 * - the date line is in the uncached tail only, for 'answer', 'chat', 'screenshot' and a screen-only screenshot,
 *   and never in a warm-up;
 * - a different day changes the tail only: the rules, session and conversation blocks keep their bytes;
 * - the rules block ends with the locked CURRENT_INFO_RULE, with or without an admin's global prompt;
 * - the input budget counts the date line (server/budget.ts here; server/aiBudget.ts in aiBudget.test.ts).
 * All session and call text is invented.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { AnswerRequest, ConversationChunk, SessionContext } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { BUDGET_CHARS_PER_TOKEN, countPromptTokens } from '@/server/budget';
import {
  TODAY_LINE_MAX_CHARS,
  TODAY_PREFIX,
  buildPrompt,
  dayInWords,
  rulesBlock,
  todayLine,
  type BuiltPrompt,
} from '@/server/prompt';
import { CURRENT_INFO_RULE, LIVE_CONTRACT } from '@/server/prompts/contract';

/** An invented session. */
const SESSION: SessionContext = {
  type: 'regular',
  company: 'Northwind Logistics (invented)',
  role: 'Account review',
  description: 'Renewal call.',
  instructions: 'Keep it short.',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
  documents: [{ name: 'pricing.txt', text: 'Professional costs 52 dollars per seat.' }],
};

/** An invented call so far. */
const CHUNKS: ConversationChunk[] = [
  [
    { kind: 'line', speaker: 'them', text: 'What does the route plan cost?', at: 12 },
    { kind: 'line', speaker: 'you', text: 'Good question.', at: 15 },
  ],
];

/** Two moments on different UTC days. */
const DAY_ONE = new Date('2026-12-12T09:30:00Z');
const DAY_TWO = new Date('2026-12-13T09:30:00Z');

/** An invented screenshot. */
const IMAGE = 'data:image/jpeg;base64,/9j/AAAA';

/** One request of each mode that gets a tail. */
const REQUESTS: Record<string, AnswerRequest> = {
  answer: {
    mode: 'answer',
    session: SESSION,
    conversation: CHUNKS,
    tail: [{ speaker: 'them', text: 'And the latest version?', at: 20 }],
  },
  chat: { mode: 'chat', session: SESSION, conversation: CHUNKS, question: 'What is new?' },
  screenshot: { mode: 'screenshot', session: SESSION, conversation: CHUNKS, image: IMAGE },
  screenOnly: { mode: 'screenshot', session: SESSION, image: IMAGE, screenOnly: true },
};

/**
 * The text of the prompt's last block (the uncached tail).
 *
 * @param prompt The built prompt.
 * @returns The tail's text.
 */
function tailOf(prompt: BuiltPrompt): string {
  const content = prompt.messages[0]!.content as Anthropic.ContentBlockParam[];
  const last = content.at(-1)!;
  return last.type === 'text' ? last.text : '';
}

/**
 * Every text block before the tail: the system blocks and the conversation blocks.
 *
 * @param prompt The built prompt.
 * @returns Their texts, in order.
 */
function cachedTexts(prompt: BuiltPrompt): string[] {
  const content = prompt.messages[0]!.content as Anthropic.ContentBlockParam[];
  return [
    ...prompt.system.map((block) => block.text),
    ...content.slice(0, -1).flatMap((block) => (block.type === 'text' ? [block.text] : [])),
  ];
}

describe('todayLine', () => {
  it('names the UTC day in English words', () => {
    expect(dayInWords(DAY_ONE)).toBe('12 December 2026');
    expect(todayLine(DAY_ONE)).toBe("Today's date: 12 December 2026");
    // Late in the evening west of UTC it is already the next UTC day.
    expect(dayInWords(new Date('2026-12-31T22:30:00-05:00'))).toBe('1 January 2027');
    expect(dayInWords(new Date('2026-03-01T00:00:00Z'))).toBe('1 March 2026');
  });

  it('is never longer than the budget allows for', () => {
    for (let month = 0; month < 12; month += 1) {
      const line = todayLine(new Date(Date.UTC(2026, month, 28)));
      expect(line.startsWith(TODAY_PREFIX)).toBe(true);
      expect(line.length).toBeLessThanOrEqual(TODAY_LINE_MAX_CHARS);
    }
  });
});

describe('buildPrompt: the date line (ADR-0188)', () => {
  it.each(Object.keys(REQUESTS))('%s: is in the uncached tail and nowhere else', (key) => {
    const prompt = buildPrompt(REQUESTS[key]!, undefined, { today: DAY_ONE });
    expect(tailOf(prompt)).toContain("Today's date: 12 December 2026");
    for (const text of cachedTexts(prompt)) expect(text).not.toContain(TODAY_PREFIX);
  });

  it('comes before the question it helps answer', () => {
    const tail = tailOf(buildPrompt(REQUESTS.chat!, undefined, { today: DAY_ONE }));
    expect(tail.indexOf(TODAY_PREFIX)).toBeLessThan(tail.indexOf('Question typed by the user:'));
    expect(tail.indexOf(TODAY_PREFIX)).toBeGreaterThan(tail.indexOf('</latest>'));
  });

  it('is not in a warm-up, which has no tail', () => {
    const warm = buildPrompt({ mode: 'warm', session: SESSION, conversation: CHUNKS }, undefined, {
      today: DAY_ONE,
    });
    expect(JSON.stringify(warm)).not.toContain(TODAY_PREFIX);
  });

  it.each(Object.keys(REQUESTS))('%s: a new day changes the tail only', (key) => {
    const one = buildPrompt(REQUESTS[key]!, undefined, { today: DAY_ONE });
    const two = buildPrompt(REQUESTS[key]!, undefined, { today: DAY_TWO });
    expect(cachedTexts(two)).toEqual(cachedTexts(one));
    expect(tailOf(two)).not.toBe(tailOf(one));
    expect(tailOf(two).replace('13 December', '12 December')).toBe(tailOf(one));
  });

  it('defaults to the server clock', () => {
    const tail = tailOf(buildPrompt(REQUESTS.chat!));
    expect(tail).toContain(todayLine(new Date()));
  });
});

describe('CURRENT_INFO_RULE (ADR-0188)', () => {
  it('is the last line of the locked contract, so the rules block ends with it', () => {
    expect(LIVE_CONTRACT.endsWith(`\n${CURRENT_INFO_RULE}`)).toBe(true);
    expect(rulesBlock('').endsWith(CURRENT_INFO_RULE)).toBe(true);
    // An admin's global prompt comes after the contract and cannot remove it.
    expect(rulesBlock('Say customers, never users.')).toContain(CURRENT_INFO_RULE);
  });

  it('dates the latest things, with or without web results, and never refuses', () => {
    expect(CURRENT_INFO_RULE).toContain("the end of the request gives today's date");
    expect(CURRENT_INFO_RULE).toContain('<web_results>');
    expect(CURRENT_INFO_RULE).toContain('"as of"');
    expect(CURRENT_INFO_RULE).toContain('("As of mid-2026, …")');
    expect(CURRENT_INFO_RULE).toContain('it may have changed');
    expect(CURRENT_INFO_RULE).toContain('Never claim to be certain what is newest');
    expect(CURRENT_INFO_RULE).toContain('never refuse');
  });
});

describe('the input budget counts the date line', () => {
  it('server/budget.ts counts the tail, date included', () => {
    const prompt = buildPrompt(REQUESTS.chat!, undefined, { today: DAY_ONE });
    const chars = [...cachedTexts(prompt), tailOf(prompt)].join('').length;
    expect(countPromptTokens(prompt)).toBe(Math.ceil(chars / BUDGET_CHARS_PER_TOKEN));
  });
});
