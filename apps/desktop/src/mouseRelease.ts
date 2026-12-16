/**
 * File: apps/desktop/src/mouseRelease.ts
 * Purpose: Says when the left mouse button is let go at the end of an overlay drag, on a Mac (ADR-0197). macOS reports
 *          every step of a window drag but not its end, and neither Electron nor the page (the bars are a drag area)
 *          hears the button come up. Without this the snap zones took a short pause in the drag for its end.
 * Used by: src/main.ts (the snap zones' watchRelease, on a Mac); tests/unit/mouseRelease.test.ts
 * Depends on: node:child_process (macOS's own /usr/bin/osascript)
 * Architecture: docs/decisions/ADR-0197-overlay-drop-follows-the-pointer.md
 *
 * It asks macOS one thing, whether the left button is down (NSEvent.pressedMouseButtons, which needs no permission),
 * only while the overlay is being dragged. It reads no key, no position and nothing about other apps.
 */
import { spawn } from 'node:child_process';

/** The longest drag watched, in seconds: the helper always ends by itself, even if the app is gone. */
const MAX_DRAG_S = 120;

/** What the helper prints once the button is up. */
const RELEASED = 'released';

/**
 * The helper: waits until the left button is up, then prints RELEASED. An answer that is not a number (a macOS that
 * changed it) is an error, so it is never taken for "up".
 */
export const RELEASE_SCRIPT = [
  "ObjC.import('AppKit');",
  'function buttons() {',
  '  const value = Number($.NSEvent.pressedMouseButtons);',
  "  if (!Number.isInteger(value)) throw new Error('no button state');",
  '  return value;',
  '}',
  `const end = Date.now() + ${MAX_DRAG_S * 1000};`,
  'while ((buttons() & 1) === 1 && Date.now() < end) delay(0.02);',
  `'${RELEASED}';`,
].join('\n');

/** The part of a child process used here (a fake in tests). */
export interface ReleaseHelper {
  /** Its output. */
  stdout: {
    /** Hears each piece of the output. */
    on(event: 'data', listener: (chunk: unknown) => void): unknown;
  } | null;
  /** Its end, or that it could not start. */
  on(event: 'close' | 'error', listener: () => void): unknown;
  /** Stops it. */
  kill(): unknown;
}

/**
 * Starts the helper.
 *
 * @returns The helper's process.
 * Called from: watchMouseRelease() by default
 */
function startHelper(): ReleaseHelper {
  return spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', RELEASE_SCRIPT], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/**
 * Watches for the left mouse button coming up.
 *
 * @param onEnd Called once: true when the button came up, false when that could not be found out.
 * @param start Starts the helper (a fake in tests).
 * @returns Stops watching; onEnd is then never called.
 * Called from: src/snapZones.ts (through SnapDeps.watchRelease); tests
 */
export function watchMouseRelease(
  onEnd: (released: boolean) => void,
  start: () => ReleaseHelper = startHelper,
): () => void {
  let done = false;
  let output = '';
  /**
   * Reports the end, once.
   *
   * @param released Whether the button is known to be up.
   */
  const end = (released: boolean) => {
    if (done) return;
    done = true;
    onEnd(released);
  };
  let helper: ReleaseHelper;
  try {
    helper = start();
  } catch {
    // Later, not now: the caller is still storing the function returned here.
    setTimeout(() => end(false), 0);
    return () => {
      done = true;
    };
  }
  helper.stdout?.on('data', (chunk) => {
    output += String(chunk);
  });
  helper.on('error', () => end(false));
  helper.on('close', () => end(output.includes(RELEASED)));
  return () => {
    done = true;
    helper.kill();
  };
}
