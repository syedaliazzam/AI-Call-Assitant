/**
 * Tests for the hook in apps/web/src/features/live/overlay/useClickThrough.ts (ADR-0197): while a mouse button is held
 * the overlay never starts letting clicks through, so a drag that begins near a bar's edge is not cancelled; with no
 * button held, a move over a gap still does.
 * Rendered in happy-dom.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GAP_ATTRIBUTE, useClickThrough } from '@/features/live/overlay/useClickThrough';

let host: HTMLDivElement;
let root: Root;
const setThrough = vi.fn<(through: boolean) => void>();

/**
 * A bar in a gap, as the overlay lays them out.
 *
 * @returns The two boxes.
 */
function Overlay() {
  useClickThrough(true, setThrough);
  return (
    <div id="gap" {...{ [GAP_ATTRIBUTE]: '' }}>
      <div id="bar">bar</div>
    </div>
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setThrough.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Overlay />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/**
 * Moves the pointer over an element.
 *
 * @param id      The element's id.
 * @param buttons The buttons held (1 is the left one).
 */
function move(id: string, buttons: number) {
  document
    .getElementById(id)!
    .dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons }));
}

it('does not let clicks through while a button is held over a gap', () => {
  move('bar', 1);
  move('gap', 1);
  expect(setThrough).not.toHaveBeenCalled();
});

it('lets clicks through over a gap, and takes them over a bar, with no button held', () => {
  move('gap', 0);
  expect(setThrough).toHaveBeenLastCalledWith(true);
  move('bar', 0);
  expect(setThrough).toHaveBeenLastCalledWith(false);
});
