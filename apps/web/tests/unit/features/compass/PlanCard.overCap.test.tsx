/**
 * Tests apps/web/src/features/compass/setup/{PlanCard,GoalsEditor,InlineText}.tsx: the one-screen plan editor
 * (ADR-0176): every row shows its kind, title and "done when"; a click turns text into a box (Enter keeps, Escape drops);
 * one click changes the kind, deletes, or moves a goal between Must-have and Nice to have; the arrows reorder; the state
 * (Draft, Edited, Locked) shows; and (ADR-0175) past ten must-haves "Looks good" waits. Rendered for real in happy-dom.
 * Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CompassGoal } from '@kite/shared';
import {
  editedDraft,
  emptyCompassDraft,
  lockedDraft,
  type CompassDraft,
} from '@/features/compass/setup/draft';
import { nextKind } from '@/features/compass/setup/GoalsEditor';
import { PlanCard } from '@/features/compass/setup/PlanCard';
import { goal } from '../../core/compass/helpers';

let host: HTMLDivElement;
let root: Root;
/** The newest draft the card handed back. */
let current: CompassDraft;
/** How often "Looks good" was pressed. */
let confirmed = 0;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  confirmed = 0;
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
      state: 'draft',
      edits: { added: 0, removed: [], changed: [] },
    },
  };
};

/**
 * Renders the card as PlanStep does: every change goes back in as the new draft (made "edited").
 *
 * @param draft The draft.
 */
const render = (draft: CompassDraft) => {
  current = draft;
  act(() =>
    root.render(
      <PlanCard
        draft={draft}
        onEdit={(changes) => render(editedDraft(current, changes))}
        onConfirm={() => {
          confirmed += 1;
          render(lockedDraft(current));
        }}
      />,
    ),
  );
};

/**
 * A button by its label or its words.
 *
 * @param name The aria-label or the text.
 * @returns The buttons.
 */
const buttons = (name: string) =>
  [...host.querySelectorAll('button')].filter(
    (button) => button.getAttribute('aria-label') === name || button.textContent === name,
  );

/**
 * Clicks the one button with a name.
 *
 * @param name The aria-label or the text.
 */
const click = (name: string) => {
  const [button] = buttons(name);
  if (!button) throw new Error(`no button "${name}"`);
  act(() => button.click());
};

/**
 * Types into the open box and presses a key.
 *
 * @param label The box's aria-label.
 * @param text  What to type.
 * @param key   'Enter' or 'Escape'.
 */
const typeInto = (label: string, text: string, key: 'Enter' | 'Escape') => {
  const box = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => {
    box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
};

describe('the one-screen plan editor (ADR-0176)', () => {
  it('shows every goal’s kind, title and "done when" in the row, and the plan’s state', () => {
    render(draftWith(2));
    const row = host.querySelector('[data-goal="g0"]')!;
    expect(row.querySelector('[data-kind]')!.textContent).toBe('Learn');
    expect(row.textContent).toContain('Goal 0');
    expect(row.textContent).toContain('Done when:');
    expect(row.textContent).toContain('Somebody clearly says this: Goal 0.');
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Draft');
  });

  it('edits the title by clicking it: Enter keeps the change, Escape drops it; the plan is then Edited', () => {
    render(draftWith(2));
    click('Edit Title of Goal 0');
    typeInto('Title of Goal 0', 'Budget for the pilot', 'Enter');
    expect(current.goals[0]!.title).toBe('Budget for the pilot');
    expect(current.goals[0]!.source).toEqual({ kind: 'user' });
    expect(current.plan!.state).toBe('edited');
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Edited');
    click('Edit Done when of Goal 1');
    typeInto('Done when of Goal 1', 'They never say anything about it.', 'Escape');
    expect(current.goals[1]!.doneWhen).toBe('Somebody clearly says this: Goal 1.');
  });

  it('changes the kind with one click; the side follows', () => {
    expect(['learn', 'say', 'agree'].map((one) => nextKind(one as CompassGoal['kind']))).toEqual([
      'say',
      'agree',
      'learn',
    ]);
    render(draftWith(1));
    click('Kind of Goal 0: Learn, they say it. Change');
    expect(current.goals[0]).toMatchObject({ kind: 'say', completedBy: 'you' });
    click('Kind of Goal 0: Say, you say it. Change');
    expect(current.goals[0]).toMatchObject({ kind: 'agree', completedBy: 'either' });
  });

  it('deletes, moves to Nice to have and back, and reorders, each with one click', () => {
    render(draftWith(3));
    click('Delete Goal 1');
    expect(current.goals.map((one) => one.id)).toEqual(['g0', 'g2']);
    click('Move Goal 2 up');
    expect(current.goals.map((one) => one.id)).toEqual(['g2', 'g0']);
    click('Move Goal 0 to Nice to have');
    expect(current.goals.find((one) => one.id === 'g0')!.nice).toBe(true);
    expect(host.querySelector('section[aria-label="Nice to have"]')!.textContent).toContain(
      'Goal 0',
    );
    click('Make Goal 0 a must-have');
    expect(current.goals.find((one) => one.id === 'g0')!.nice).toBeUndefined();
  });

  it('adds a goal of each kind, its title box open at once', () => {
    render(draftWith(1));
    click('Agree');
    const added = current.goals.at(-1)!;
    expect(added).toMatchObject({ kind: 'agree', completedBy: 'either', title: '' });
    expect(host.querySelector('input[aria-label="Title of this goal"]')).not.toBeNull();
  });

  it('locks with "Looks good", and any later change makes it Edited again', () => {
    render(draftWith(2));
    click('Looks good');
    expect(confirmed).toBe(1);
    expect(current.plan!.state).toBe('locked');
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Locked');
    expect(host.textContent).toContain('Compass uses this plan exactly as it is');
    click('Delete Goal 0');
    expect(current.plan!.state).toBe('edited');
  });
});

describe('PlanCard past ten goals (ADR-0175)', () => {
  it('lets "Looks good" through with ten must-haves', () => {
    render(draftWith(10));
    expect(buttons('Looks good')[0]!.disabled).toBe(false);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('asks which to move past ten, and keeps "Looks good" back until then', () => {
    render(draftWith(12));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('Move 2 to Nice to have');
    expect(buttons('Looks good')[0]!.disabled).toBe(true);
    click('Move Goal 11 to Nice to have');
    click('Move Goal 10 to Nice to have');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(buttons('Looks good')[0]!.disabled).toBe(false);
  });
});
