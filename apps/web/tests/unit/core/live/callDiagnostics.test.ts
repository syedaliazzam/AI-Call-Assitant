/**
 * Tests for ADR-0145's readable call diagnostics: apps/web/src/core/live/callTimings.ts (the light trace on every
 * call, heavy kinds only with "Timing trace" on, the backlog every 5 s, the per-minute summary, saving a running
 * call) and apps/web/src/core/live/callLogDownload.ts (the running call replaces its saved copy in the file).
 */
import { describe, expect, it, vi } from 'vitest';
import { callLogFile, callsForLog, CALL_LOG_VERSION } from '@/core/live/callLogDownload';
import { createCallTimings, setTraceEnabled, type CallTimingLog } from '@/core/live/callTimings';

/**
 * A localStorage stand-in (the trace switch is read from it).
 *
 * @returns Nothing.
 */
function stubStorage(): void {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
}

/**
 * A store for saved calls.
 *
 * @returns The store and a reader of what it holds.
 */
function memory() {
  let text: string | null = null;
  return {
    read: () => text,
    write: (next: string) => {
      text = next;
    },
  };
}

/** A call's start. */
const START = {
  sessionId: 's1',
  startedAt: 1_000,
  platform: 'desktop',
  accurate: false,
  recording: 'off',
  documentChars: 0,
};

describe('callTimings, ADR-0145', () => {
  it('keeps the heavy kinds only with the switch on', () => {
    stubStorage();
    setTraceEnabled(true);
    const timings = createCallTimings(memory(), () => 2_000);
    timings.start(START);
    timings.noteTrace('buffered', { channel: 'them', maxMs: 40 });
    expect(timings.tracing()).toBe(true);
    expect(timings.current()?.traceLevel).toBe('full');
    expect(timings.current()?.trace).toHaveLength(1);
  });

  it('keeps the backlog once per 5 s, the worst wait in that time', () => {
    stubStorage();
    const timings = createCallTimings(memory(), () => 0);
    timings.start(START);
    const info = (lagMs: number) => ({
      lagMs,
      maxLagMs: 0,
      state: 'ok' as const,
      deferredMs: 0,
      droppedMs: 0,
      deferredDroppedMs: 0,
    });
    // Window 1 (0–5 s): the first reading opens it.
    timings.noteBacklog(info(10), 1_000);
    // Window 2 (5–10 s): three readings, the worst 300.
    timings.noteBacklog(info(100), 5_500);
    timings.noteBacklog(info(300), 7_000);
    timings.noteBacklog(info(50), 9_000);
    // Window 3 starts: window 2's worst is kept.
    timings.noteBacklog(info(20), 10_500);
    expect(timings.current()?.backlog).toEqual([
      [1_000, 10, 'ok'],
      [7_000, 300, 'ok'],
    ]);
  });

  it('sums each minute: seconds with sound and final lines per channel', () => {
    stubStorage();
    const timings = createCallTimings(memory(), () => 0);
    timings.start(START);
    // Minute 0: "Them" sounds in seconds 1 and 2 (two readings in second 1), one "Them" line; "You" silent.
    timings.noteSound('them', true, 1_000);
    timings.noteSound('them', true, 1_500);
    timings.noteSound('them', true, 2_000);
    timings.noteSound('you', false, 2_000);
    timings.noteFinal({ id: 'u1', speaker: 'them', tStart: 1_000, tEnd: 2_000 }, 3_000);
    // A reading in minute 1 closes minute 0.
    timings.noteSound('you', true, 61_000);
    timings.end(70_000);
    const minutes = (timings.saved()[0]?.trace ?? []).filter(([, kind]) => kind === 'minute');
    expect(minutes).toEqual([
      [0, 'minute', { youSoundS: 0, themSoundS: 2, youLines: 0, themLines: 1 }],
      [60_000, 'minute', { youSoundS: 1, themSoundS: 0, youLines: 0, themLines: 0 }],
    ]);
  });

  it('saves the running call at a checkpoint, then replaces it at End', () => {
    stubStorage();
    const store = memory();
    const timings = createCallTimings(store, () => 2_000);
    timings.start(START);
    timings.noteTrace('press', { trigger: 'hotkey' });
    timings.checkpoint();
    const running = timings.saved();
    expect(running).toHaveLength(1);
    expect(running[0]?.endedAt).toBeNull();
    expect(running[0]?.trace).toHaveLength(1);
    timings.end(3_000);
    const ended = timings.saved();
    expect(ended).toHaveLength(1);
    expect(ended[0]?.endedAt).toBe(3_000);
  });
});

describe('callLogDownload', () => {
  /**
   * A minimal saved call.
   *
   * @param startedAt When it started.
   * @param endedAt   When it ended, or null while running.
   * @returns The log.
   */
  const call = (startedAt: number, endedAt: number | null): CallTimingLog => ({
    ...START,
    startedAt,
    endedAt,
    lines: [],
    answers: [],
    refines: [],
    backlog: [],
    droppedMs: 0,
    deferredDroppedMs: 0,
    notices: [],
  });

  it("puts the page's running call in place of its older save, newest first", () => {
    const saved = [call(5_000, null), call(1_000, 2_000)];
    const current = {
      ...call(5_000, null),
      notices: [[6_000, 'mic-silent']] as [number, string][],
    };
    const calls = callsForLog(saved, current);
    expect(calls.map((c) => c.startedAt)).toEqual([5_000, 1_000]);
    expect(calls[0]?.notices).toHaveLength(1);
  });

  it('builds a version 3 file with a summary per call', () => {
    const file = callLogFile([call(1_000, 2_000)], 9_000);
    expect(file.version).toBe(CALL_LOG_VERSION);
    expect(file.exportedAt).toBe(9_000);
    expect(file.calls).toHaveLength(1);
    expect(file.calls[0]?.summary).toBeDefined();
  });
});
