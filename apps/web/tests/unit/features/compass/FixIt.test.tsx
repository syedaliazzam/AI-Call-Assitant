/**
 * Tests apps/web/src/features/compass/setup/FixIt.tsx (ADR-0176, "Fix it for me"): the typed change is sent once, its
 * changes are shown (added, removed, changed with what it was, moved) and nothing applies before Apply; Cancel leaves
 * the plan as it is; a failure says why. Rendered for real in happy-dom with a fake planner. Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassGoal } from '@kite/shared';
import type { CheckedEdit } from '@/core/compass/planEdit';
import { changeText, FixIt } from '@/features/compass/setup/FixIt';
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

const BUDGET = goal('budget', 'Budget');
const PRICE = goal('price', 'Price', { kind: 'say' });
const ADDED = goal('doc-support', 'Support is included', { kind: 'say' });

/** A change as editPlan() returns it. */
const EDIT: CheckedEdit = {
  goals: [{ ...BUDGET, title: 'Budget for the pilot' }, ADDED],
  changes: [
    { kind: 'changed', goal: { ...BUDGET, title: 'Budget for the pilot' }, before: BUDGET },
    { kind: 'added', goal: ADDED },
    { kind: 'removed', goal: PRICE },
  ],
  dropped: 1,
  merged: 0,
};

/**
 * Renders the box with a fake planner.
 *
 * @param answer What the planner gives.
 * @returns The spies.
 */
const render = (answer: Awaited<ReturnType<Parameters<typeof FixIt>[0]['run']>>) => {
  const run = vi.fn(async () => answer);
  const onApply = vi.fn<(goals: CompassGoal[]) => void>();
  act(() => root.render(<FixIt run={run} onApply={onApply} />));
  return { run, onApply };
};

/**
 * Types an instruction and asks for the changes.
 *
 * @param text The instruction.
 */
const ask = async (text: string) => {
  const box = host.querySelector<HTMLInputElement>('input')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const show = [...host.querySelectorAll('button')].find((one) =>
    one.textContent?.includes('Show changes'),
  )!;
  await act(async () => show.click());
};

/**
 * Clicks a button by its words.
 *
 * @param label The words.
 */
const press = (label: string) => {
  const button = [...host.querySelectorAll('button')].find((one) => one.textContent === label)!;
  act(() => button.click());
};

describe('Fix it for me', () => {
  it('shows the changes and applies them only on Apply', async () => {
    const { run, onApply } = render({ edit: EDIT, failed: null });
    await ask('make budget specific, add support included, remove price');
    expect(run).toHaveBeenCalledWith('make budget specific, add support included, remove price');
    const rows = [...host.querySelectorAll('[data-change]')].map((one) =>
      one.getAttribute('data-change'),
    );
    expect(rows).toEqual(['changed', 'added', 'removed']);
    expect(host.textContent).toContain('Was: Budget.');
    expect(host.textContent).toContain('One line was left as they were');
    expect(onApply).not.toHaveBeenCalled();
    press('Apply');
    expect(onApply).toHaveBeenCalledWith(EDIT.goals);
    expect(host.querySelector('[data-change]')).toBeNull();
  });

  it('leaves the plan as it is on Cancel', async () => {
    const { onApply } = render({ edit: EDIT, failed: null });
    await ask('remove price');
    press('Cancel');
    expect(onApply).not.toHaveBeenCalled();
    expect(host.querySelector('[data-change]')).toBeNull();
  });

  it('says why nothing came back', async () => {
    render({ edit: null, failed: 'limit' });
    await ask('remove duplicates');
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('limit for today');
  });

  it('writes each change in words', () => {
    expect(changeText({ kind: 'moved', goal: { ...BUDGET, nice: true } }).text).toBe(
      'Move Budget to Nice to have',
    );
    expect(changeText({ kind: 'added', goal: ADDED }).text).toContain(
      'Add (Say) Support is included',
    );
  });
});
