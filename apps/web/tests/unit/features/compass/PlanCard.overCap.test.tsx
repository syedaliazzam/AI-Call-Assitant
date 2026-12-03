/**
 * Tests apps/web/src/features/compass/setup/{PlanCard,PlanGoals,InlineText}.tsx: the plan card after its 3 Dec 2026
 * redesign (ADR-0176 rules unchanged). The header shows the summary line, the meeting type and length, and the state
 * (Draft, Edited, Locked); goals sit in "What we need to learn / say / agree" and a folded "Nice to have", one line
 * each; "done when" and "Move to" show only while a row has the focus; a click turns text into a box (Enter keeps,
 * Escape drops); "+ Add" adds a goal of the section's kind; "More" is folded; and (ADR-0175) past ten must-haves
 * "Looks good" waits. Also placeGoal() in draft.ts, which a drag between sections runs, and (ADR-0177) the generic plan
 * note at the top. Rendered for real in happy-dom. Invented content only.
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
  placeGoal,
  sectionOf,
  type CompassDraft,
} from '@/features/compass/setup/draft';
import { PlanCard } from '@/features/compass/setup/PlanCard';
import { planOverCapText } from '@/features/compass/setup/PlanGoals';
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
 * A draft with a plan and some goals.
 *
 * @param goals The goals.
 * @returns The draft.
 */
const draftOf = (goals: CompassGoal[]): CompassDraft => ({
  ...emptyCompassDraft('sales'),
  enabled: true,
  goal: 'Agree on a paid pilot',
  plannedMinutes: '30',
  goals,
  plan: {
    talkingPoints: [],
    keyTerms: ['pilot', 'seats'],
    confirmed: false,
    state: 'draft',
    edits: { added: 0, removed: [], changed: [] },
  },
});

/**
 * A draft with some active Learn goals.
 *
 * @param count How many.
 * @returns The draft.
 */
const draftWith = (count: number): CompassDraft =>
  draftOf(
    Array.from({ length: count }, (_, index) =>
      goal(`g${index}`, `Goal ${index}`, { priority: index }),
    ),
  );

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
 * Gives a goal's row the focus, as a click on it does (the row then shows its details).
 *
 * @param id The goal's id.
 */
const focusRow = (id: string) => {
  const row = host.querySelector<HTMLLIElement>(`[data-goal="${id}"]`)!;
  act(() => row.focus());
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

/**
 * The ids of the goals a section shows.
 *
 * @param section The section's data-section.
 * @returns The ids.
 */
const idsIn = (section: string) =>
  [...host.querySelectorAll(`[data-section="${section}"] [data-goal]`)].map((row) =>
    row.getAttribute('data-goal'),
  );

describe('the redesigned plan card', () => {
  it('shows the summary line, type and length, the state, and each goal by kind on one line', () => {
    render(
      draftOf([
        goal('a', 'Their budget', { priority: 0 }),
        goal('b', 'Our pricing', { kind: 'say', priority: 1 }),
        goal('c', 'Next step', { kind: 'agree', priority: 2 }),
        goal('d', 'Their timeline', { priority: 3, nice: true }),
      ]),
    );
    const header = host.querySelector('header')!;
    expect(header.textContent).toContain('Agree on a paid pilot');
    expect(header.textContent).toContain('Sales');
    expect(header.textContent).toContain('30');
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Draft');
    expect(idsIn('learn')).toEqual(['a']);
    expect(idsIn('say')).toEqual(['b']);
    expect(idsIn('agree')).toEqual(['c']);
    expect(host.querySelector('[data-section="learn"]')!.textContent).toContain(
      'What we need to learn',
    );
    // Removed from the default view: kind chips, the source badge, the move buttons, "done when" and questions.
    expect(host.querySelector('[data-kind]')).toBeNull();
    expect(host.textContent).not.toContain('Playbook');
    expect(host.textContent).not.toContain('Must-have');
    expect(host.textContent).not.toContain('Done when:');
    expect(host.textContent).not.toContain('Questions');
    expect(buttons('Move Their budget up')).toHaveLength(0);
    // Nice to have and More start folded.
    expect(idsIn('nice')).toEqual([]);
    expect(host.textContent).toContain('Nice to have');
    expect(host.textContent).not.toContain('pilot, seats');
    expect(host.querySelector('section[aria-label="Words to listen for"]')).toBeNull();
    click('Nice to have(1) · tracked, asked at the end');
    expect(idsIn('nice')).toEqual(['d']);
    click('More2 words to listen for');
    expect(host.querySelector('section[aria-label="Words to listen for"]')!.textContent).toContain(
      'seats',
    );
  });

  it('shows "done when", questions and Move to only while the row has the focus', () => {
    render(draftWith(2));
    focusRow('g0');
    const row = host.querySelector('[data-goal="g0"]')!;
    expect(row.textContent).toContain('Done when:');
    expect(row.textContent).toContain('Somebody clearly says this: Goal 0.');
    expect(row.querySelector('textarea[aria-label="Questions of Goal 0"]')).not.toBeNull();
    expect(row.textContent).toContain('Playbook');
    expect(host.querySelector('[data-goal="g1"]')!.textContent).not.toContain('Done when:');
  });

  it('edits the title by clicking it: Enter keeps the change, Escape drops it; the plan is then Edited', () => {
    render(draftWith(2));
    click('Edit Title of Goal 0');
    typeInto('Title of Goal 0', 'Budget for the pilot', 'Enter');
    expect(current.goals[0]!.title).toBe('Budget for the pilot');
    expect(current.goals[0]!.source).toEqual({ kind: 'user' });
    expect(current.plan!.state).toBe('edited');
    expect(host.querySelector('[role="status"]')!.textContent).toBe('Edited');
    focusRow('g1');
    click('Edit Done when of Goal 1');
    typeInto('Done when of Goal 1', 'They never say anything about it.', 'Escape');
    expect(current.goals[1]!.doneWhen).toBe('Somebody clearly says this: Goal 1.');
    click('Edit Goal of the call');
    typeInto('Goal of the call', 'Close the pilot this month', 'Enter');
    expect(current.goal).toBe('Close the pilot this month');
  });

  it('moves a goal to another section: its kind and side follow, and Nice to have keeps its kind', () => {
    render(draftWith(2));
    focusRow('g0');
    click('Move Goal 0 to Say');
    expect(current.goals.find((one) => one.id === 'g0')).toMatchObject({
      kind: 'say',
      completedBy: 'you',
    });
    expect(idsIn('say')).toEqual(['g0']);
    focusRow('g0');
    click('Move Goal 0 to Nice to have');
    expect(current.goals.find((one) => one.id === 'g0')).toMatchObject({ kind: 'say', nice: true });
    // Moving to Nice to have unfolds it, so the goal is seen where it went.
    expect(idsIn('nice')).toEqual(['g0']);
    focusRow('g0');
    click('Move Goal 0 to Agree');
    expect(current.goals.find((one) => one.id === 'g0')).toMatchObject({
      kind: 'agree',
      completedBy: 'either',
    });
    expect(current.goals.find((one) => one.id === 'g0')!.nice).toBeUndefined();
  });

  it('deletes with ×, and "+ Add" adds a goal of the section’s kind with its title box open', () => {
    render(draftWith(3));
    click('Delete Goal 1');
    expect(current.goals.map((one) => one.id)).toEqual(['g0', 'g2']);
    click('Add a goal to What we need to agree');
    const added = current.goals.at(-1)!;
    expect(added).toMatchObject({ kind: 'agree', completedBy: 'either', title: '' });
    expect(
      host.querySelector('[data-section="agree"] input[aria-label="Title of this goal"]'),
    ).not.toBeNull();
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
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(planOverCapText(2));
    expect(planOverCapText(1)).toContain('Drag one to Nice to have, or delete it.');
    expect(buttons('Looks good')[0]!.disabled).toBe(true);
    focusRow('g11');
    click('Move Goal 11 to Nice to have');
    focusRow('g10');
    click('Move Goal 10 to Nice to have');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(buttons('Looks good')[0]!.disabled).toBe(false);
  });
});

describe('placeGoal() (a drag between sections)', () => {
  const goals = [
    goal('a', 'A', { priority: 0 }),
    goal('s', 'S', { kind: 'say', priority: 1 }),
    goal('b', 'B', { priority: 2 }),
    goal('n', 'N', { priority: 3, nice: true }),
  ];
  const order = (list: CompassGoal[]) => list.map((one) => [one.id, sectionOf(one), one.priority]);

  it('drops above a row of the same section, keeping kinds and the source', () => {
    const moved = placeGoal(goals, 'b', 'learn', 'a');
    expect(order(moved)).toEqual([
      ['b', 'learn', 0],
      ['a', 'learn', 1],
      ['s', 'say', 2],
      ['n', 'nice', 3],
    ]);
    expect(moved[0]!.source).toEqual({ kind: 'playbook' });
  });

  it('changes the kind when dropped into another section, at its end without a row', () => {
    const moved = placeGoal(goals, 'a', 'say');
    expect(order(moved)).toEqual([
      ['s', 'say', 0],
      ['a', 'say', 1],
      ['b', 'learn', 2],
      ['n', 'nice', 3],
    ]);
    expect(moved[1]).toMatchObject({ completedBy: 'you', source: { kind: 'user' } });
    // A section with no goal yet: the end of the must-haves.
    expect(order(placeGoal(goals, 'a', 'agree')).at(2)).toEqual(['a', 'agree', 2]);
  });

  it('moves to and from Nice to have; nothing else moves; an unknown goal or a drop on itself changes nothing', () => {
    const nice = placeGoal(goals, 's', 'nice');
    expect(order(nice)).toEqual([
      ['a', 'learn', 0],
      ['b', 'learn', 1],
      ['n', 'nice', 2],
      ['s', 'nice', 3],
    ]);
    expect(nice[3]!.kind).toBe('say');
    expect(order(placeGoal(goals, 'n', 'learn', 'b'))).toEqual([
      ['a', 'learn', 0],
      ['s', 'say', 1],
      ['n', 'learn', 2],
      ['b', 'learn', 3],
    ]);
    expect(placeGoal(goals, 'ghost', 'say')).toEqual(goals);
    expect(placeGoal(goals, 'a', 'learn', 'a')).toEqual(goals);
  });
});

describe('the generic plan note (ADR-0177)', () => {
  it('shows only while the session has no documents and no call goal', () => {
    const draft = draftWith(2);
    act(() =>
      root.render(
        <PlanCard draft={draft} onEdit={() => undefined} onConfirm={() => undefined} generic />,
      ),
    );
    const note = host.querySelector('[data-generic-plan]');
    expect(note?.textContent).toBe(
      'Generic plan — add documents or a call goal for specific goals.',
    );
    // It is the first thing on the card.
    expect(host.querySelector('section')!.firstElementChild).toBe(note);
    render(draft);
    expect(host.querySelector('[data-generic-plan]')).toBeNull();
  });
});
