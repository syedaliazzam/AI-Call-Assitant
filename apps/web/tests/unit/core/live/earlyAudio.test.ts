/**
 * Tests for apps/web/src/core/live/earlyAudio.ts (ADR-0160): the Connect card serves the audio captured since the
 * click to its own session's call window: what was kept, then each new chunk, until 'done'; it stops then, on stop()
 * and after the longest start; a call window with no card to answer gets nothing and goes on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EarlyCapture, EarlyCaptureOptions, EarlyPiece } from '@/core/audio/earlyCapture';
import {
  serveEarlyAudio,
  takeEarlyAudio,
  TAKE_WAIT_MS,
  type EarlyAudioDeps,
} from '@/core/live/earlyAudio';
import { EARLY_MAX_SECONDS } from '@/core/stt/earlyJoin';

/**
 * A chunk of the other side.
 *
 * @param endTime Its end, audio-clock seconds.
 * @returns The chunk.
 */
const piece = (endTime: number): EarlyPiece => ({
  channel: 'them',
  samples: new Float32Array(2),
  endTime,
});

/**
 * Two windows sharing a fake channel, and a fake capture.
 *
 * @returns The dependencies, the capture and how many ends of the channel are open.
 */
function setup() {
  const ends = new Map<object, Set<(event: Event) => void>>();
  let options: EarlyCaptureOptions = {};
  const kept: EarlyPiece[] = [];
  const capture = {
    pieces: () => [...kept],
    offsetMs: () => 500,
    startedAt: () => 1_200,
    stop: vi.fn(() => {
      kept.length = 0;
    }),
  } satisfies EarlyCapture;
  const deps: EarlyAudioDeps = {
    openChannel: () => {
      const own = new Set<(event: Event) => void>();
      const key = {};
      ends.set(key, own);
      return {
        // Like BroadcastChannel: to every other end, never back to the sender.
        postMessage: (data: unknown) => {
          for (const [end, listeners] of [...ends]) {
            if (end === key) continue;
            for (const listener of [...listeners]) listener({ data } as unknown as Event);
          }
        },
        close: () => void ends.delete(key),
        addEventListener: (_type: string, listener: unknown) =>
          void own.add(listener as (event: Event) => void),
        removeEventListener: (_type: string, listener: unknown) =>
          void own.delete(listener as (event: Event) => void),
      };
    },
    capture: (given) => {
      options = given;
      return capture;
    },
    now: () => 1_000,
  };
  return {
    deps,
    capture,
    ends,
    /**
     * The capture hears a chunk.
     *
     * @param next The chunk.
     */
    hear: (next: EarlyPiece) => {
      kept.push(next);
      options.onPiece?.(next);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('early audio between the Connect card and the call window (ADR-0160)', () => {
  it('hands over what was kept, then each new chunk, each once, until done', async () => {
    const t = setup();
    serveEarlyAudio('s1', {}, t.deps);
    t.hear(piece(0.08));
    t.hear(piece(0.16));
    const taker = takeEarlyAudio('s1', t.deps);
    const start = await taker.first;
    expect(start).toMatchObject({ clickedAt: 1_000, startedAt: 1_200, offsetMs: 500 });
    expect(start!.pieces.map((item) => item.endTime)).toEqual([0.08, 0.16]);
    t.hear(piece(0.24));
    const got: number[] = [];
    taker.onPieces((pieces, offsetMs) => {
      expect(offsetMs).toBe(500);
      got.push(...pieces.map((item) => item.endTime));
    });
    t.hear(piece(0.32));
    expect(got).toEqual([0.08, 0.16, 0.24, 0.32]);
    taker.done();
    expect(t.capture.stop).toHaveBeenCalledTimes(1);
    expect(t.capture.pieces()).toEqual([]);
    t.hear(piece(0.4));
    expect(got).toHaveLength(4);
    expect(t.ends.size).toBe(0);
  });

  it('only answers its own session', async () => {
    const t = setup();
    serveEarlyAudio('s1', {}, t.deps);
    const other = takeEarlyAudio('s2', t.deps);
    await vi.advanceTimersByTimeAsync(TAKE_WAIT_MS);
    expect(await other.first).toBeNull();
    other.done();
    expect(t.capture.stop).not.toHaveBeenCalled();
  });

  it('a call window with no card goes on without early audio', async () => {
    const t = setup();
    const taker = takeEarlyAudio('s1', t.deps);
    await vi.advanceTimersByTimeAsync(TAKE_WAIT_MS);
    expect(await taker.first).toBeNull();
    expect(await takeEarlyAudio('s1', { openChannel: null }).first).toBeNull();
  });

  it('the capture stops on stop() and after the longest start in any case', async () => {
    const t = setup();
    serveEarlyAudio('s1', {}, t.deps)!.stop();
    expect(t.capture.stop).toHaveBeenCalledTimes(1);
    const other = setup();
    serveEarlyAudio('s1', {}, other.deps);
    await vi.advanceTimersByTimeAsync(EARLY_MAX_SECONDS * 1_000);
    expect(other.capture.stop).toHaveBeenCalledTimes(1);
  });
});
