/**
 * Tests for apps/web/src/core/stt/failover.ts (ADR-0076, investigation C9): when a channel moves from
 * Deepgram to the on-device engine and back (a new socket healthy for 30 s, at a pause), the stall rule (no
 * message for 3 s while it has speech) and the background retry delays (1, 2, 5, 10, 30 s).
 * ADR-0151: the stuck-stream rule (messages, but nothing processed for 10 s while speech keeps arriving) and the
 * once-a-minute direct reconnect. ADR-0152: a channel whose socket never worked in this call (a slow token at
 * Connect) retries sooner and goes back after 2 s healthy, at a pause; the stay is reported for the trace.
 */
import { describe, expect, it } from 'vitest';
import {
  ChannelFailover,
  HEALTHY_MS,
  NO_PROGRESS_MS,
  NO_PROGRESS_SOUND_S,
  QUICK_RETRY_DELAYS_MS,
  QUICK_RETURN_MS,
  RECONNECT_AGAIN_MS,
  RETRY_DELAYS_MS,
  STALL_MS,
} from '@/core/stt/failover';

/**
 * The waits between retries when every probe fails.
 *
 * @param failover The rules (already on the on-device engine, failed at `start`).
 * @param start    When it failed (ms).
 * @param count    How many retries.
 * @returns The waits, ms.
 */
function retryWaits(failover: ChannelFailover, start: number, count: number): number[] {
  let now = start;
  const waits: number[] = [];
  for (let attempt = 0; attempt < count; attempt += 1) {
    let due = now;
    while (!failover.retryDue(due)) due += 500;
    waits.push(due - now);
    now = due;
    // The probe fails again.
    failover.failed(now);
  }
  return waits;
}

describe('ChannelFailover', () => {
  it('calls a socket stalled only after 3 s of speech with no message', () => {
    const failover = new ChannelFailover();
    failover.opened(0);
    // Silence: no messages is fine.
    expect(failover.stalled(60_000)).toBe(false);
    failover.sound(60_000);
    expect(failover.stalled(60_000 + STALL_MS - 1)).toBe(false);
    expect(failover.stalled(60_000 + STALL_MS)).toBe(true);
  });

  it('a message resets the stall clock', () => {
    const failover = new ChannelFailover();
    failover.opened(0);
    failover.sound(1_000);
    failover.message(2_500);
    expect(failover.stalled(5_000)).toBe(false);
    failover.sound(5_000);
    expect(failover.stalled(8_000)).toBe(true);
  });

  it('after a working socket dropped: retries after 1, 2, 5, 10 and then every 30 s', () => {
    const failover = new ChannelFailover();
    failover.opened(0);
    failover.failed(5_000);
    expect(failover.engine).toBe('local');
    expect(retryWaits(failover, 5_000, 6)).toEqual([1_000, 2_000, 5_000, 10_000, 30_000, 30_000]);
    expect(RETRY_DELAYS_MS.at(-1)).toBe(30_000);
  });

  it('after a working socket dropped: switches back only after 30 s healthy and at a pause', () => {
    const failover = new ChannelFailover();
    failover.opened(0);
    failover.failed(500);
    expect(failover.retryDue(1_500)).toBe(true);
    failover.opened(2_000);
    expect(failover.canReturn(2_000 + HEALTHY_MS - 1, true)).toBe(false);
    // Healthy long enough, but mid-line: wait.
    expect(failover.canReturn(2_000 + HEALTHY_MS, false)).toBe(false);
    expect(failover.canReturn(2_000 + HEALTHY_MS, true)).toBe(true);
    expect(failover.stay(40_000)).toEqual({ quick: false, localMs: 39_500 });
    failover.returned(40_000);
    expect(failover.engine).toBe('deepgram');
    // Never stalled straight after the switch back.
    expect(failover.stalled(40_001)).toBe(false);
  });

  it('ADR-0152: no socket worked yet (slow token at Connect): quicker retries, back after 2 s at a pause', () => {
    const failover = new ChannelFailover();
    failover.failed(8_000);
    expect(retryWaits(failover, 8_000, 6)).toEqual([...QUICK_RETRY_DELAYS_MS, 10_000]);
    // A fresh one: the token arrives on the first retry.
    const fresh = new ChannelFailover();
    fresh.failed(8_000);
    expect(fresh.retryDue(9_000)).toBe(true);
    fresh.opened(11_000);
    expect(fresh.canReturn(11_000 + QUICK_RETURN_MS - 1, true)).toBe(false);
    // Never mid-line, even when quick.
    expect(fresh.canReturn(11_000 + QUICK_RETURN_MS, false)).toBe(false);
    expect(fresh.canReturn(11_000 + QUICK_RETURN_MS, true)).toBe(true);
    expect(fresh.stay(13_000)).toEqual({ quick: true, localMs: 5_000 });
    fresh.returned(13_000);
    // Once it has worked, a later drop takes the normal (30 s) way back.
    fresh.failed(20_000);
    expect(fresh.retryDue(21_000)).toBe(true);
    fresh.opened(21_000);
    expect(fresh.canReturn(21_000 + QUICK_RETURN_MS, true)).toBe(false);
    expect(fresh.stay(22_000).quick).toBe(false);
  });

  it('ADR-0151: stuck only after 10 s with nothing processed and at least 6 seconds of sound', () => {
    const failover = new ChannelFailover();
    failover.opened(0);
    // Progress keeps moving: never stuck.
    for (let s = 1; s <= 20; s += 1) failover.checkProgress(s * 1_000, s * 1_000, true);
    expect(failover.stuck(20_000)).toBe(false);
    // Then it stops moving at 20 s while sound keeps arriving.
    for (let s = 21; s <= 29; s += 1) failover.checkProgress(s * 1_000, 20_000, true);
    expect(failover.stuck(29_000)).toBe(false);
    failover.checkProgress(30_000, 20_000, true);
    expect(failover.stuck(20_000 + NO_PROGRESS_MS)).toBe(true);
  });

  it('ADR-0151: no progress during silence (or a few clicks) is not stuck', () => {
    const failover = new ChannelFailover();
    failover.opened(0);
    failover.checkProgress(1_000, 1_000, false);
    for (let s = 2; s <= 30; s += 1) {
      failover.checkProgress(s * 1_000, 1_000, s < 2 + NO_PROGRESS_SOUND_S - 1);
    }
    expect(failover.stuck(30_000)).toBe(false);
  });

  it('ADR-0151: one direct reconnect a minute; the next one within it falls back instead', () => {
    const failover = new ChannelFailover();
    failover.opened(0);
    expect(failover.mayReconnect(10_000)).toBe(true);
    failover.opened(11_000);
    expect(failover.mayReconnect(11_000 + RECONNECT_AGAIN_MS - 1_001)).toBe(false);
    expect(failover.mayReconnect(10_000 + RECONNECT_AGAIN_MS)).toBe(true);
  });

  it('is never stalled, stuck or retrying in the wrong state', () => {
    const failover = new ChannelFailover();
    expect(failover.retryDue(10_000)).toBe(false);
    failover.failed(0);
    failover.sound(0);
    expect(failover.stalled(10_000)).toBe(false);
    failover.checkProgress(30_000, null, true);
    expect(failover.stuck(60_000)).toBe(false);
  });
});
