/**
 * Tests ADR-0203 in src/features/live/CompactView.tsx: when the desktop overlay is resized by the window's own top or
 * bottom border, the open panel (transcript, Compass chat in its place, or the answer) follows the steps the shell
 * sends, saves its size when the resize ends, and sends nothing back to the shell (the system already resizes the
 * window). All content is invented.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompactState } from '@/core/live/liveChannel';
import { OVERLAY_WINDOW_SIZE_KEYS, type OverlayPanels } from '@/core/storage/overlayPrefs';
import type { OverlayResizeStep } from '@kite/shared';

vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPlatform: () => ({
    getShareProtection: async () => ({ supported: true, on: true }),
    setShareProtection: async (on: boolean) => ({ supported: true, on }),
    hotkeyModifier: () => 'Ctrl',
    checkHotkeys: async () => [],
    releaseOverlayFocus: () => undefined,
    setCompassQuickKeys: async () => null,
    onCompassQuick: () => () => undefined,
  }),
  isMacComputer: () => false,
}));
const { CompactView } = await import('@/features/live/CompactView');

/** A call with no answer yet. */
const STATE: CompactState = {
  audio: { you: true, them: true },
  chips: [],
  answer: null,
  index: -1,
  total: 0,
  answering: false,
  capturing: false,
  notice: null,
  ended: false,
};

let host: HTMLDivElement;
let root: Root;
/** The handler the overlay gave the shell's border-resize listener (null until it listens). */
let edgeDrag: ((step: OverlayResizeStep) => void) | null;
let stopped: ReturnType<typeof vi.fn<() => void>>;
let onResize: ReturnType<typeof vi.fn<(step: OverlayResizeStep) => void>>;

/**
 * Draws the overlay with these panels open.
 *
 * @param panels The open panels.
 */
function draw(panels: OverlayPanels) {
  act(() => {
    root.render(
      <CompactView
        state={STATE}
        protection={null}
        onCommand={() => undefined}
        panels={panels}
        onPanels={() => undefined}
        onLayout={() => undefined}
        onResize={onResize}
        onEdgeDrag={(handler) => {
          edgeDrag = handler;
          return stopped;
        }}
      />,
    );
  });
}

/**
 * Sends one border-resize step, as the shell does.
 *
 * @param step The step.
 */
function send(step: OverlayResizeStep) {
  act(() => edgeDrag?.(step));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  edgeDrag = null;
  stopped = vi.fn<() => void>();
  onResize = vi.fn<(step: OverlayResizeStep) => void>();
  // Every panel measures 400 × 210 when a resize starts (happy-dom has no layout).
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 400,
    height: 210,
    top: 0,
    left: 0,
    right: 400,
    bottom: 210,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("ADR-0203: the window's own border resizes the open panel", () => {
  it('the transcript follows the bottom border, saves its size at the end, and sends nothing to the shell', () => {
    draw({ transcript: true, answer: false });
    expect(edgeDrag).not.toBeNull();
    send({ phase: 'start', edge: 's', dx: 0, dy: 0 });
    send({ phase: 'move', edge: 's', dx: 0, dy: 60 });
    const panel = host.querySelector<HTMLElement>('[data-transcript-panel]')!;
    expect(panel.style.height).toBe('270px');
    send({ phase: 'end', edge: 's', dx: 0, dy: 90 });
    expect(panel.style.height).toBe('300px');
    expect(JSON.parse(localStorage.getItem(OVERLAY_WINDOW_SIZE_KEYS.transcript)!)).toEqual({
      width: 400,
      height: 300,
    });
    expect(onResize).not.toHaveBeenCalled();
  });

  it('the top border grows it too (a bottom-row overlay grows upward)', () => {
    draw({ transcript: true, answer: false });
    send({ phase: 'start', edge: 'n', dx: 0, dy: 0 });
    send({ phase: 'move', edge: 'n', dx: 0, dy: -50 });
    expect(host.querySelector<HTMLElement>('[data-transcript-panel]')!.style.height).toBe('260px');
    expect(onResize).not.toHaveBeenCalled();
  });

  it('with the answer open, the answer follows', () => {
    draw({ transcript: false, answer: true });
    send({ phase: 'start', edge: 's', dx: 0, dy: 0 });
    send({ phase: 'end', edge: 's', dx: 0, dy: 40 });
    expect(JSON.parse(localStorage.getItem(OVERLAY_WINDOW_SIZE_KEYS.answer)!)).toMatchObject({
      height: 250,
    });
    expect(onResize).not.toHaveBeenCalled();
  });

  it('with no panel open nothing changes, and the listener stops when the overlay goes', () => {
    draw({ transcript: false, answer: false });
    send({ phase: 'start', edge: 's', dx: 0, dy: 0 });
    send({ phase: 'end', edge: 's', dx: 0, dy: 40 });
    expect(localStorage.getItem(OVERLAY_WINDOW_SIZE_KEYS.transcript)).toBeNull();
    expect(onResize).not.toHaveBeenCalled();
    act(() => root.unmount());
    expect(stopped).toHaveBeenCalledTimes(1);
    root = createRoot(host);
  });
});
