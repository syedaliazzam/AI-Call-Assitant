/**
 * Tests for apps/web/src/core/live/callWatch.ts (ADR-0151, the safety net): what counts as a call that says
 * "connected" but is not transcribed (the capture gone, the cloud transcription gone or stopped, a channel meant
 * for Deepgram with no socket), what does not (connecting, ending, paused listening, a channel that already shows
 * its own error), the two checks in a row before acting, and one automatic recovery per two minutes.
 */
import { describe, expect, it } from 'vitest';
import { AUTO_RECOVER_AGAIN_MS, CallWatch, callLoss, type CallView } from '@/core/live/callWatch';

/** A healthy cloud call. */
const HEALTHY: CallView = {
  connected: true,
  ending: false,
  paused: false,
  channelError: false,
  hasCapture: true,
  cloudCall: true,
  cloudAlive: true,
  deadChannel: null,
};

describe('callLoss', () => {
  it('sees nothing wrong with a healthy call', () => {
    expect(callLoss(HEALTHY)).toBeNull();
  });

  it('names what is lost: the capture, the cloud transcription, or one channel’s socket', () => {
    expect(callLoss({ ...HEALTHY, hasCapture: false })).toBe('capture');
    expect(callLoss({ ...HEALTHY, cloudAlive: false })).toBe('cloud');
    expect(callLoss({ ...HEALTHY, deadChannel: 'them' })).toBe('socket');
  });

  it('does not watch while connecting, ending, paused, or while a channel shows its own error', () => {
    const lost = { ...HEALTHY, hasCapture: false };
    expect(callLoss({ ...lost, connected: false })).toBeNull();
    expect(callLoss({ ...lost, ending: true })).toBeNull();
    expect(callLoss({ ...lost, paused: true })).toBeNull();
    expect(callLoss({ ...lost, channelError: true })).toBeNull();
  });

  it('an on-device-only call needs only its capture', () => {
    expect(callLoss({ ...HEALTHY, cloudCall: false, cloudAlive: false })).toBeNull();
    expect(callLoss({ ...HEALTHY, cloudCall: false, hasCapture: false })).toBe('capture');
  });
});

describe('CallWatch', () => {
  it('acts only after two checks in a row see a loss (a mic swap re-attaches for a moment)', () => {
    const watch = new CallWatch();
    expect(watch.check(1_000, 'cloud')).toBeNull();
    expect(watch.check(2_000, null)).toBeNull();
    expect(watch.check(3_000, 'cloud')).toBeNull();
    expect(watch.check(4_000, 'cloud')).toBe('recover');
  });

  it('recovers once by itself, then tells the user if it is lost again within two minutes', () => {
    const watch = new CallWatch();
    watch.check(0, 'cloud');
    expect(watch.check(1_000, 'cloud')).toBe('recover');
    watch.check(60_000, 'socket');
    expect(watch.check(61_000, 'socket')).toBe('stopped');
    // Long after the last automatic recovery, a new loss is recovered by itself again.
    watch.check(1_000 + AUTO_RECOVER_AGAIN_MS, 'capture');
    expect(watch.check(2_000 + AUTO_RECOVER_AGAIN_MS, 'capture')).toBe('recover');
  });
});
