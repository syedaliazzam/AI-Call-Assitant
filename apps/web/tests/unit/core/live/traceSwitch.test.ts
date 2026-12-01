/**
 * Tests for apps/web/src/core/live/callTimings.ts (ADR-0155): the "Timing trace" switch reaches the call running now:
 * setTraceLevel() moves the running call between the light and the full trace (and notes it); setTraceEnabled()
 * does so in this page; followTraceSwitch() does so when another page of this device (the desktop app's overlay)
 * changes the switch. Codes and times only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  callTimings,
  createCallTimings,
  followTraceSwitch,
  setTraceEnabled,
  TRACE_KEY,
} from '@/core/live/callTimings';

/** A call's start details. */
const START = {
  sessionId: 'session-1',
  startedAt: 1_000,
  platform: 'desktop',
  accurate: false,
  recording: 'off',
  documentChars: 0,
};

/** Storage in memory (the switch's home). */
function stubStorage(): void {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
}

afterEach(() => {
  callTimings.end();
  vi.unstubAllGlobals();
});

describe('Timing trace for the running call (ADR-0155)', () => {
  it('setTraceLevel: the heavy events are kept from the switch on, and the change is noted', () => {
    stubStorage();
    const timings = createCallTimings({ read: () => null, write: () => undefined }, () => 2_000);
    timings.start(START);
    timings.noteTrace('clock', { offsetMs: 1 });
    timings.setTraceLevel('full');
    timings.noteTrace('clock', { offsetMs: 2 });
    const kinds = (timings.current()?.trace ?? []).map(([, kind]) => kind);
    expect(kinds).toEqual(['trace-level', 'clock']);
    expect(timings.tracing()).toBe(true);
    timings.setTraceLevel('light');
    expect(timings.tracing()).toBe(false);
  });

  it('setTraceEnabled switches this page’s running call too', () => {
    stubStorage();
    callTimings.start(START);
    expect(callTimings.tracing()).toBe(false);
    setTraceEnabled(true);
    expect(callTimings.tracing()).toBe(true);
    setTraceEnabled(false);
    expect(callTimings.tracing()).toBe(false);
  });

  it('followTraceSwitch: another window turning it on (the desktop overlay) reaches this window’s call', () => {
    stubStorage();
    callTimings.start(START);
    const target = new EventTarget();
    const stop = followTraceSwitch(target as unknown as Window);
    target.dispatchEvent(Object.assign(new Event('storage'), { key: TRACE_KEY, newValue: '1' }));
    expect(callTimings.tracing()).toBe(true);
    // Another key changes nothing.
    target.dispatchEvent(Object.assign(new Event('storage'), { key: 'other', newValue: null }));
    expect(callTimings.tracing()).toBe(true);
    target.dispatchEvent(Object.assign(new Event('storage'), { key: TRACE_KEY, newValue: null }));
    expect(callTimings.tracing()).toBe(false);
    stop();
    target.dispatchEvent(Object.assign(new Event('storage'), { key: TRACE_KEY, newValue: '1' }));
    expect(callTimings.tracing()).toBe(false);
  });
});
