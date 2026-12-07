/**
 * Tests apps/web/src/features/admin/compass/CompanyInstructions.tsx (ADR-0182, C-21): the box shows a character
 * counter, never cuts pasted text (no maxLength), warns at the limit and blocks Save above it; with nothing saved it
 * shows the built-in default. Rendered in happy-dom. Invented content only.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPASS_LIMITS, DEFAULT_COMPASS_CHAT_INSTRUCTION } from '@kite/shared';
import { CompanyInstructions } from '@/features/admin/compass/CompanyInstructions';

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
 * Pastes text into the box (the whole value at once, as a paste does).
 *
 * @param text The new text.
 */
function paste(text: string) {
  const box = host.querySelector('textarea')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(box, text);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * The Save button.
 *
 * @returns The button.
 */
const saveButton = () =>
  [...host.querySelectorAll('button')].find((button) =>
    button.textContent?.startsWith('Save new version'),
  )!;

describe('CompanyInstructions', () => {
  it('shows the default with a counter; a long paste is kept whole, warned about and cannot be saved', () => {
    const onSave = vi.fn(async () => ({ ok: true as const }));
    act(() => root.render(<CompanyInstructions versions={[]} readOnly={false} onSave={onSave} />));
    const box = host.querySelector('textarea')!;
    expect(box.value).toBe(DEFAULT_COMPASS_CHAT_INSTRUCTION);
    expect(box.hasAttribute('maxlength')).toBe(false);
    const limit = COMPASS_LIMITS.coachInstruction.toLocaleString('en-US');
    expect(host.textContent).toContain(`/ ${limit} characters`);

    const long = 'p'.repeat(COMPASS_LIMITS.coachInstruction + 25);
    paste(long);
    expect(box.value).toHaveLength(long.length);
    expect(host.textContent).toContain('Too long by 25 characters');
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(saveButton().disabled).toBe(true);

    paste('p'.repeat(COMPASS_LIMITS.coachInstruction));
    expect(host.textContent).toContain(`At the ${limit}-character limit.`);
    expect(saveButton().disabled).toBe(false);

    paste('A short instruction.');
    expect(host.textContent).not.toContain('Too long');
    expect(saveButton().disabled).toBe(false);
  });

  it('says why it is read only before the migration', () => {
    const onSave = vi.fn(async () => ({ ok: true as const }));
    act(() => root.render(<CompanyInstructions versions={[]} readOnly onSave={onSave} />));
    expect(host.textContent).toContain('Read only until migration 0014 runs');
    expect(host.querySelector('textarea')!.disabled).toBe(true);
  });
});
