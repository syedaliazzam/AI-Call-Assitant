/**
 * Tests for apps/desktop/src/mouseRelease.ts (ADR-0197): the helper's answer is reported once; a helper that fails,
 * cannot start or prints something else reports "cannot tell"; stopping it reports nothing. On a Mac the real helper
 * runs too: with no button down it answers "up".
 */
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { RELEASE_SCRIPT, watchMouseRelease, type ReleaseHelper } from '../../src/mouseRelease';

/** A fake helper process. */
class FakeHelper extends EventEmitter {
  stdout = new EventEmitter();
  kill = vi.fn();
}

/**
 * Starts watching with a fake helper.
 *
 * @returns The helper, the report and the stop function.
 */
function setup() {
  const helper = new FakeHelper();
  const onEnd = vi.fn();
  const stop = watchMouseRelease(onEnd, () => helper as unknown as ReleaseHelper);
  return { helper, onEnd, stop };
}

describe('watchMouseRelease', () => {
  it('reports the button coming up, once', () => {
    const { helper, onEnd } = setup();
    expect(onEnd).not.toHaveBeenCalled();
    helper.stdout.emit('data', 'released\n');
    helper.emit('close');
    helper.emit('close');
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('cannot tell when the helper ends without an answer or fails', () => {
    const silent = setup();
    silent.helper.emit('close');
    expect(silent.onEnd).toHaveBeenCalledExactlyOnceWith(false);
    const failed = setup();
    failed.helper.emit('error');
    failed.helper.emit('close');
    expect(failed.onEnd).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('cannot tell when the helper does not start; says so only after returning', async () => {
    const onEnd = vi.fn();
    watchMouseRelease(onEnd, () => {
      throw new Error('no such file');
    });
    expect(onEnd).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onEnd).toHaveBeenCalledExactlyOnceWith(false));
  });

  it('stopped, ends the helper and reports nothing', () => {
    const { helper, onEnd, stop } = setup();
    stop();
    expect(helper.kill).toHaveBeenCalled();
    helper.emit('close');
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('asks only for the mouse button, and always ends by itself', () => {
    expect(RELEASE_SCRIPT).toContain('pressedMouseButtons');
    expect(RELEASE_SCRIPT).toContain('Date.now() < end');
  });

  it.runIf(process.platform === 'darwin')(
    'on a Mac, the real helper answers',
    async () => {
      const released = await new Promise<boolean>((resolve) => {
        watchMouseRelease(resolve);
      });
      expect(released).toBe(true);
    },
    15_000,
  );
});
