/**
 * Tests packages/shared/src/freshness.ts (ADR-0188): needsFreshInfo() matches questions about things that change
 * over time (latest, newest, current, news, who holds a role now, who won, prices, years from 2025) and never
 * questions about the user ("your current role") or coding phrases ("current state", "latest commit"). Covers the
 * developer's 8 test questions plus a labelled table of positives and negatives. Invented questions only.
 */
import { needsFreshInfo } from '@kite/shared';
import { describe, expect, it } from 'vitest';

/** The developer's 8 test questions (ADR-0188), with the expected result. */
const TEST_QUESTIONS: ReadonlyArray<[string, boolean]> = [
  ["What's the latest model OpenAI has released?", true],
  ["What's the newest Claude model?", true],
  ['Any big AI news this week?', true],
  ["Who's the current CEO of OpenAI?", true],
  ["What's the latest version of Next.js?", true],
  ['Tell me about your current role.', false],
  ['How would you reverse a linked list in Python?', false],
  ['How do you manage current state in React?', false],
];

/** Questions that should be looked up. */
const POSITIVES: readonly string[] = [
  'What is the newest iPhone?',
  'What did Apple announce yesterday?',
  'Who won the match last night? Who won the final?',
  'What is the stock price of Nvidia?',
  'How is the stock market doing?',
  'What is the exchange rate between the euro and the dollar?',
  "What's the price of bitcoin?",
  'What were the big tech layoffs in 2026?',
  'Is there any news about the merger?',
  'What has Microsoft just released?',
  'Who is the current prime minister of the UK?',
  'Who is the new head of the Fed?',
  'What are the most recent changes to the GDPR?',
  'What is the latest stable release of Node?',
  'What happened in the markets today?',
  "What's happening with interest rates these days?",
  'Which AI models came out this month?',
  'What is the current inflation rate?',
  'Tell me the latest on the chip export rules.',
  'What did Google launch in 2025?',
  'What is the final score of the game?',
  'Has OpenAI recently changed its pricing?',
  // Curly apostrophes, as phones type them.
  'Who’s the current CEO of Tesla?',
];

/** Questions that must not be looked up: about the user, coding, or nothing time-sensitive. */
const NEGATIVES: readonly string[] = [
  // About the user.
  'What is your current salary?',
  'Walk me through your most recent project.',
  'What was your latest achievement?',
  'Tell me about our newest product line.',
  'What are you currently working on?',
  'What have you been doing recently?',
  'What did you ship this year?',
  'What are you working on right now?',
  'What is the price of your premium plan?',
  'What have we done this quarter?',
  'Tell me about my latest test results.',
  // Coding and technical phrases.
  'How do you store the current index in a loop?',
  'How do I revert the latest commit?',
  'Implement an LRU cache that evicts the least recently used item.',
  'Return the most recent element of the stack.',
  'How would you design a news feed?',
  'How do you compute an F1 score?',
  'Explain alternating current versus direct current.',
  'How do I get the current directory in Python?',
  'What is the current node when the loop ends?',
  // Nothing that changes over time.
  'What is the difference between TCP and UDP?',
  'Explain how a hash map works.',
  'Tell me about yourself.',
  'Why do you want this job?',
  'Can you hear me?',
  'What is the capital of France?',
  'How does photosynthesis work?',
  '',
];

describe('needsFreshInfo', () => {
  it.each(TEST_QUESTIONS)('the test question %j gives %s', (question, expected) => {
    expect(needsFreshInfo(question)).toBe(expected);
  });

  it.each(POSITIVES)('looks up %j', (question) => {
    expect(needsFreshInfo(question)).toBe(true);
  });

  it.each(NEGATIVES)('does not look up %j', (question) => {
    expect(needsFreshInfo(question)).toBe(false);
  });

  it('has at least 40 labelled questions besides the 8 test questions', () => {
    expect(POSITIVES.length + NEGATIVES.length).toBeGreaterThanOrEqual(40);
  });

  it('ignores case and extra white space', () => {
    expect(needsFreshInfo('  WHAT IS THE   LATEST\nRELEASE?  ')).toBe(true);
  });

  it('does not count years before 2025', () => {
    expect(needsFreshInfo('What happened in 2024?')).toBe(false);
    expect(needsFreshInfo('What happened in 2025?')).toBe(true);
  });
});
