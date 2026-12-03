/**
 * Tests apps/web/src/features/compass/setup/PlanCard.tsx (ADR-0175): with ten active goals or fewer the card is as it
 * was ("Looks good", no move buttons); past ten it says how many to move, each active goal has a "Nice to have"
 * button that moves that goal, and "Looks good" waits until ten or fewer are active. Rendered for real in happy-dom.
 * Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassGoal } from '@kite/shared';
import { emptyCompassDraft, type CompassDraft } from '@/features/compass/setup/draft';
import { PlanCard } from '@/features/compass/setup/PlanCard';
import { goal } from '../../core/compass/helpers';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/**
 * A draft with a plan and some active goals.
 *
 * @param count How many active goals.
 * @returns The draft.
 */
const draftWith = (count: number): CompassDraft => {
  const goals: CompassGoal[] = Array.from({ length: count }, (_, index) =>
    goal(`g${index}`, `Goal ${index}`, { priority: index }),
  );
  return {
    ...emptyCompassDraft('sales'),
    enabled: true,
    goals,
    plan: {
      talkingPoints: [],
      keyTerms: [],
      confirmed: false,
      edits: { added: 0, removed: [], changed: [] },
    },
  };
};

/**
 * Renders the card.
 *
 * @param draft The draft.
 * @returns The handlers' spies.
 */
const render = (draft: CompassDraft) => {
  const onMoveToNice = vi.fn();
  const onConfirm = vi.fn();
  act(() =>
    root.render(
      <PlanCard
        draft={draft}
        onEdit={() => undefined}
        onConfirm={onConfirm}
        onMoveToNice={onMoveToNice}
      />,
    ),
  );
  return { onMoveToNice, onConfirm };
};

/**
 * The card's buttons with a label.
 *
 * @param label The button's text.
 * @returns The buttons.
 */
const buttons = (label: string) =>
  [...host.querySelectorAll('button')].filter((button) => button.textContent === label);

describe('PlanCard past ten goals (ADR-0175)', () => {
  it('is as before with ten goals', () => {
    render(draftWith(10));
    expect(buttons('Looks good')).toHaveLength(1);
    expect(buttons('Nice to have')).toHaveLength(0);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('asks which to move past ten, and keeps "Looks good" back', () => {
    const { onMoveToNice } = render(draftWith(12));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      'Choose 2 to move to Nice to have',
    );
    expect(buttons('Looks good')).toHaveLength(0);
    const move = buttons('Nice to have');
    expect(move).toHaveLength(12);
    act(() => move[11]!.click());
    expect(onMoveToNice).toHaveBeenCalledWith('g11');
  });
});
