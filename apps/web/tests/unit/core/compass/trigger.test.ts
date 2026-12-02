/**
 * Tests src/core/compass/trigger.ts (ADR-0165): when Compass runs, when it does not, the follow-up run, the time
 * checkpoints, user actions, the pause after failures and the cap.
 */
import { COMPASS_LIMITS } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import {
  CONTINUOUS_MS,
  emptyTrigger,
  ended,
  MIN_GAP_MS,
  nextRun,
  PAUSE_MS,
  reachedCheckpoints,
  started,
  userActed,
  type TriggerInput,
} from '@/core/compass/trigger';

const START = 1_000_000;

/**
 * What the caller sees, with defaults for a turn that just ended.
 *
 * @param over Changes.
 * @returns The input.
 */
const input = (over: Partial<TriggerInput> = {}): TriggerInput => ({
  now: START + 10_000,
  startedAt: START,
  newWords: 15,
  endedTurn: 'u1:20',
  answerWaiting: false,
  ...over,
});

describe('nextRun', () => {
  it('runs when a turn ended with enough new words', () => {
    expect(nextRun(emptyTrigger(), input()).run).toBe('turn-end');
  });

  it('waits for 12 new words', () => {
    expect(nextRun(emptyTrigger(), input({ newWords: 11 })).run).toBeNull();
  });

  it('waits 8 s after the last run started', () => {
    const state = ended(started(emptyTrigger(), input()), true, START + 11_000);
    const early = input({ now: START + 10_000 + MIN_GAP_MS - 1, endedTurn: 'u2:30' });
    expect(nextRun(state, early).run).toBeNull();
    expect(nextRun(state, { ...early, now: START + 10_000 + MIN_GAP_MS }).run).toBe('turn-end');
  });

  it('does not run twice for one ended turn', () => {
    const state = ended(started(emptyTrigger(), input()), true, START + 11_000);
    expect(nextRun(state, input({ now: START + 20_000 })).run).toBeNull();
  });

  it('merges turns that end during a run into one follow-up that starts as it finishes', () => {
    let state = started(emptyTrigger(), input());
    const during = nextRun(state, input({ now: START + 11_000, endedTurn: 'u2:30' }));
    expect(during.run).toBeNull();
    state = nextRun(during.state, input({ now: START + 12_000, endedTurn: 'u3:40' })).state;
    state = ended(state, true, START + 13_000);
    const after = nextRun(state, input({ now: START + 13_000, endedTurn: 'u3:40' }));
    expect(after.run).toBe('turn-end');
    expect(started(after.state, input({ endedTurn: 'u3:40' })).followUp).toBe(false);
  });

  it('runs at most every 30 s during continuous talk', () => {
    const talking = { endedTurn: '', newWords: 60 };
    expect(nextRun(emptyTrigger(), input({ ...talking, now: START + 29_000 })).run).toBeNull();
    expect(nextRun(emptyTrigger(), input({ ...talking, now: START + CONTINUOUS_MS })).run).toBe(
      'continuous',
    );
    const state = ended(
      started(emptyTrigger(), input({ ...talking, now: START + CONTINUOUS_MS })),
      true,
      START + 32_000,
    );
    expect(nextRun(state, input({ ...talking, now: START + 59_000 })).run).toBeNull();
    expect(nextRun(state, input({ ...talking, now: START + 60_000 })).run).toBe('continuous');
  });

  it('never runs while an answer waits for its first word, whatever the reason', () => {
    const waiting = { answerWaiting: true };
    expect(nextRun(emptyTrigger(), input(waiting)).run).toBeNull();
    expect(nextRun(userActed(emptyTrigger(), 'refresh'), input(waiting)).run).toBeNull();
    const planned = { plannedMinutes: 30, now: START + 16 * 60_000 };
    expect(nextRun(emptyTrigger(), input({ ...waiting, ...planned })).run).toBeNull();
  });

  it('runs one at a time', () => {
    expect(nextRun(started(emptyTrigger(), input()), input({ endedTurn: 'u9:1' })).run).toBeNull();
  });

  it('runs at each time checkpoint once, also without new words', () => {
    const quiet = { newWords: 0, endedTurn: '', plannedMinutes: 30 };
    let look = nextRun(emptyTrigger(), input({ ...quiet, now: START + 15 * 60_000 }));
    expect(look.run).toBe('checkpoint-half');
    look = nextRun(look.state, input({ ...quiet, now: START + 16 * 60_000 }));
    expect(look.run).toBeNull();
    look = nextRun(look.state, input({ ...quiet, now: START + 20 * 60_000 }));
    expect(look.run).toBe('checkpoint-10');
    look = nextRun(look.state, input({ ...quiet, now: START + 28 * 60_000 }));
    expect(look.run).toBe('checkpoint-2');
  });

  it('runs only the newest of several checkpoints reached at once', () => {
    const late = input({
      newWords: 0,
      endedTurn: '',
      plannedMinutes: 30,
      now: START + 29 * 60_000,
    });
    const look = nextRun(emptyTrigger(), late);
    expect(look.run).toBe('checkpoint-2');
    expect(nextRun(look.state, late).run).toBeNull();
  });

  it('leaves out checkpoints that fall outside a short meeting', () => {
    expect(
      reachedCheckpoints({ now: START + 9 * 60_000, startedAt: START, plannedMinutes: 10 }),
    ).toEqual(['checkpoint-half', 'checkpoint-2']);
    expect(reachedCheckpoints({ now: START + 9 * 60_000, startedAt: START })).toEqual([]);
  });

  it('runs after a user action at once, without new words', () => {
    const state = userActed(emptyTrigger(), 'user-action');
    const look = nextRun(state, input({ newWords: 0, endedTurn: '' }));
    expect(look.run).toBe('user-action');
    expect(started(look.state, input()).action).toBeNull();
  });

  it('stops at the cap of the call', () => {
    const state = { ...emptyTrigger(), runs: COMPASS_LIMITS.runsPerCall };
    expect(nextRun(state, input()).run).toBeNull();
  });
});

describe('failures', () => {
  it('pauses two minutes after two failures in a row, then resumes', () => {
    let state = ended(started(emptyTrigger(), input()), false, START + 12_000);
    expect(state.pausedUntil).toBeNull();
    state = ended(
      started(state, input({ endedTurn: 'u2:1', now: START + 20_000 })),
      false,
      START + 22_000,
    );
    expect(state.pausedUntil).toBe(START + 22_000 + PAUSE_MS);
    const next = { endedTurn: 'u3:1', now: START + 60_000 };
    expect(nextRun(state, input(next)).run).toBeNull();
    expect(nextRun(state, input({ endedTurn: 'u3:1', now: START + 22_000 + PAUSE_MS })).run).toBe(
      'turn-end',
    );
  });

  it('forgets a failure after a good run', () => {
    let state = ended(started(emptyTrigger(), input()), false, START + 12_000);
    state = ended(started(state, input()), true, START + 22_000);
    state = ended(started(state, input()), false, START + 32_000);
    expect(state.pausedUntil).toBeNull();
  });

  it('a Refresh ends the pause', () => {
    const paused = { ...emptyTrigger(), pausedUntil: START + 900_000 };
    expect(nextRun(paused, input()).run).toBeNull();
    expect(nextRun(userActed(paused, 'refresh'), input()).run).toBe('refresh');
  });
});
