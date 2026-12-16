/**
 * Tests apps/web/src/core/storage/compassPrefs.ts, the Compass side chat's model (ADR-0196): Opus until another is
 * chosen; a choice is remembered and account sync is told; an unknown stored value or blocked storage gives Opus.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signal = vi.hoisted(() => ({ changed: vi.fn() }));
vi.mock('@/core/sync/prefsSignal', () => ({ accountPrefChanged: signal.changed }));

import { COMPASS_MODEL_KEY, getCompassModel, setCompassModel } from '@/core/storage/compassPrefs';

/** The fake storage's contents. */
let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  signal.changed.mockClear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('the Compass side chat model (ADR-0196)', () => {
  it('is Opus until another is chosen', () => {
    expect(getCompassModel()).toBe('opus');
  });

  it('remembers a choice under kite.compassModel and tells account sync', () => {
    setCompassModel('sonnet');
    expect(stored.get(COMPASS_MODEL_KEY)).toBe('sonnet');
    expect(COMPASS_MODEL_KEY).toBe('kite.compassModel');
    expect(getCompassModel()).toBe('sonnet');
    expect(signal.changed).toHaveBeenCalledTimes(1);
  });

  it('gives Opus for an unknown stored value', () => {
    stored.set(COMPASS_MODEL_KEY, 'claude-opus-4');
    expect(getCompassModel()).toBe('opus');
  });

  it('gives Opus, and tells nobody, when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(getCompassModel()).toBe('opus');
    setCompassModel('haiku');
    expect(signal.changed).not.toHaveBeenCalled();
  });
});
