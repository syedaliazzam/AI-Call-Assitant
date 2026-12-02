/**
 * Tests for apps/web/src/core/compass/resultsText.ts (ADR-0168): the PDF paragraphs of a call's Compass results
 * (status words, quotes, the suggestion log, "Practice"), and the plain text of the results and of a setup for an
 * Ask AI chat. All content is invented.
 */
import { describe, expect, it } from 'vitest';
import {
  compassParagraphs,
  compassResultsText,
  compassSetupText,
} from '@/core/compass/resultsText';
import type { StoredCompassResults } from '@/core/storage/types';
import { goal, setup } from './helpers';

/** Invented results. */
const ROW: StoredCompassResults = {
  callId: 'c1',
  sessionId: 's1',
  goals: [
    goal('budget', 'Budget range', { priority: 0 }),
    goal('pilot', 'Offer a pilot', { kind: 'say', priority: 1 }),
  ],
  results: {
    scorecard: [
      {
        goalId: 'budget',
        status: 'achieved',
        evidence: [{ lineId: 'l1', quote: 'about forty thousand' }],
        note: 'This year',
        answer: '~40k',
      },
      { goalId: 'pilot', status: 'missing', evidence: [], note: '' },
    ],
    facts: [{ key: 'Team', value: '12 people', evidence: { lineId: 'l2', quote: 'twelve of us' } }],
    missing: ['Decision date'],
    followUps: ['Who signs?'],
    nextSteps: ['Send the proposal'],
    summary: 'A good first call.',
    practice: false,
    actions: [
      {
        text: 'Send the proposal',
        owner: 'Sam',
        due: '',
        evidence: { lineId: 'l3', quote: 'send it' },
      },
    ],
    followUp: { kind: 'email', subject: 'Our call', body: 'Thank you.' },
  },
  log: [
    { text: 'Who signs?', goalId: 'budget', status: 'skipped', at: 1 },
    { text: 'What is the budget?', goalId: 'budget', status: 'used', at: 2 },
  ],
  minutesUsed: 32,
  plannedMinutes: 30,
  createdAt: 1,
};

describe('compassParagraphs', () => {
  it('writes every part, with quotes and the suggestion log', () => {
    const lines = compassParagraphs(ROW);
    const text = lines.map((line) => line.text);
    expect(text[1]).toBe('Compass results');
    expect(lines[1]?.bold).toBe(true);
    expect(text).toContain('32 min (planned 30 min)');
    expect(text).toContain('- Achieved: Budget range: ~40k (This year)');
    expect(text).toContain('- Send the proposal, Sam, no date');
    expect(text).toContain('Follow-up email (draft)');
    expect(text).toContain('Subject: Our call');
    expect(text).toContain('“about forty thousand”');
    expect(text).toContain('- Missing: Offer a pilot');
    expect(text).toContain('- Team: 12 people');
    expect(text).toContain('- Decision date');
    expect(text).toContain('- Who signs? (skipped)');
    expect(text).toContain('- What is the budget? (used)');
    expect(text).toContain('- Send the proposal');
  });

  it('says Practice, and leaves out empty parts and empty quotes', () => {
    const text = compassParagraphs({
      ...ROW,
      log: [],
      results: {
        ...ROW.results,
        practice: true,
        facts: [],
        missing: [],
        scorecard: [
          {
            goalId: 'budget',
            status: 'partial',
            evidence: [{ lineId: 'l1', quote: '' }],
            note: '',
          },
        ],
      },
    }).map((line) => line.text);
    expect(text).toContain('Compass results (Practice)');
    expect(text).not.toContain('Information gathered');
    expect(text).not.toContain('Questions Compass suggested');
    expect(text).not.toContain('“”');
  });
});

describe('the text for a chat', () => {
  it('holds the outcome without quotes', () => {
    const text = compassResultsText(ROW).join('\n');
    expect(text).toContain('Achieved: Budget range');
    expect(text).toContain('Team: 12 people');
    expect(text).not.toContain('forty thousand');
  });

  it('holds the setup, both kinds of goals in order', () => {
    const text = compassSetupText(
      setup(
        [
          goal('b', 'Second', { priority: 1 }),
          goal('a', 'First', { priority: 0 }),
          goal('c', 'Our price', { kind: 'say', priority: 2 }),
        ],
        {
          goal: 'Agree a pilot',
          ask: 'A paid pilot',
          instructions: 'Be brief',
          docIds: ['secret-doc'],
          plannedMinutes: 30,
        },
      ),
    );
    expect(text).toEqual([
      'Meeting goals (Sales):',
      'Meeting goal: Agree a pilot',
      'Wanted from the call: A paid pilot',
      'Information needed from them:',
      '- First: Somebody clearly says this: First.',
      '- Second: Somebody clearly says this: Second.',
      'Points to make:',
      '- Our price: Somebody clearly says this: Our price.',
      'How Compass should help: Be brief',
      'Planned length: 30 min',
    ]);
  });
});
