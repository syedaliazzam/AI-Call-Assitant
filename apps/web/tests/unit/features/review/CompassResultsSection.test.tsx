/**
 * Tests for apps/web/src/features/review/CompassResultsSection.tsx and transcriptLink.ts (ADR-0168): the section
 * shows the goals, facts and the suggestion log; a quote whose line is saved is a button that asks for that line,
 * any other quote is plain words; without results it says where they stand, or shows nothing; and a line id leads
 * to the turn that holds it, which is marked for a moment. All content is invented.
 *
 * @vitest-environment happy-dom
 */
import type { CompassGoal } from '@kite/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoredCompassResults } from '@/core/storage/types';
import {
  CompassResultsSection,
  compassEmptyText,
  type CompassResultsSectionProps,
} from '@/features/review/CompassResultsSection';
import { LINE_MARK_MS, lineIdsOf, showTranscriptLine } from '@/features/review/transcriptLink';

/** Invented results. */
const ROW: StoredCompassResults = {
  callId: 'c1',
  sessionId: 's1',
  // As the first version saved them: still read.
  goals: [
    { id: 'budget', label: 'Budget range', kind: 'learn', priority: 0 },
  ] as unknown as CompassGoal[],
  results: {
    scorecard: [
      {
        goalId: 'budget',
        status: 'achieved',
        evidence: [{ lineId: 's1:c1:u2', quote: 'about forty' }],
        note: '',
      },
    ],
    facts: [{ key: 'Team', value: '12', evidence: { lineId: 'gone', quote: 'twelve of us' } }],
    missing: ['Decision date'],
    followUps: [],
    nextSteps: [],
    summary: 'Fine',
    practice: true,
  },
  log: [{ text: 'Who signs?', goalId: 'budget', status: 'skipped', at: 1 }],
  minutesUsed: 5,
  createdAt: 1,
};

/** The page. */
let host: HTMLDivElement;

/** Its root. */
let root: Root;

/**
 * Shows the section.
 *
 * @param props What differs.
 */
async function show(props: Partial<CompassResultsSectionProps>): Promise<void> {
  await act(async () => {
    root.render(
      <CompassResultsSection
        row={null}
        lineIds={new Set()}
        onShowLine={() => undefined}
        {...props}
      />,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('CompassResultsSection', () => {
  it('shows the results, with a link only for a saved line', async () => {
    const onShowLine = vi.fn();
    await show({ row: ROW, lineIds: new Set(['s1:c1:u2']), onShowLine });
    expect(host.textContent).toContain('Compass results (Practice)');
    expect(host.textContent).toContain('Budget range');
    expect(host.textContent).toContain('Decision date');
    expect(host.textContent).toContain('Who signs? (skipped)');
    const buttons = [...host.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['“about forty”']);
    await act(async () => buttons[0]!.click());
    expect(onShowLine).toHaveBeenCalledWith('s1:c1:u2');
    // No native tooltips.
    expect(host.querySelector('[title]')).toBeNull();
  });

  it('shows answers, actions, the follow-up with Copy, and the template offer until it is answered', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await show({
      row: {
        ...ROW,
        offer: 'few-edits',
        setup: { enabled: true, meetingType: 'sales', goal: 'G', goals: [], docIds: [] },
        results: {
          ...ROW.results,
          scorecard: [{ ...ROW.results.scorecard[0]!, answer: '~40k' }],
          actions: [
            { text: 'Send it', owner: 'Sam', due: '', evidence: { lineId: '', quote: '' } },
          ],
          followUp: { kind: 'message', subject: '', body: 'Team, we agreed.' },
        },
      },
    });
    expect(host.textContent).toContain('Budget range: ~40k');
    expect(host.textContent).toContain('Send it, Sam, no date');
    expect(host.textContent).toContain('Team message (draft)');
    const button = (name: string) =>
      [...host.querySelectorAll('button')].find((one) => one.textContent === name)!;
    await act(async () => button('Copy').click());
    expect(writeText).toHaveBeenCalledWith('Team, we agreed.');
    expect(host.textContent).toContain('Save it as your template?');
    await act(async () => button('No, thanks').click());
    expect(host.textContent).not.toContain('Save it as your template?');
    vi.unstubAllGlobals();
  });

  it('says where they stand, or shows nothing when Compass was off', async () => {
    await show({ emptyText: compassEmptyText('waiting') });
    expect(host.textContent).toContain('Writing the Compass results');
    await show({ emptyText: compassEmptyText(undefined) });
    expect(host.innerHTML).toBe('');
    expect(compassEmptyText('retry')).toContain('tries again');
    expect(compassEmptyText('skipped')).toContain('nothing was heard');
    expect(compassEmptyText('failed')).toContain('could not be written');
  });
});

describe('transcriptLink', () => {
  it('finds the turn that holds the line and marks it for a moment', () => {
    vi.useFakeTimers();
    const turn = document.createElement('li');
    turn.setAttribute(
      'data-line-ids',
      lineIdsOf([{ lineIds: ['s1:c1:u1'] }, { lineIds: ['s1:c1:u2'] }]),
    );
    host.append(turn);
    expect(showTranscriptLine('s1:c1:u2')).toBe(true);
    expect(turn.hasAttribute('data-marked')).toBe(true);
    vi.advanceTimersByTime(LINE_MARK_MS);
    expect(turn.hasAttribute('data-marked')).toBe(false);
    expect(showTranscriptLine('s1:c1:u')).toBe(false);
    turn.remove();
  });
});
