/**
 * Tests for apps/web/src/core/storage/appearancePrefs.ts (v1.1.0, ADR-0041): the two themes (dashboard
 * light and call dark by default, v1.3.0) and overlay text size: defaults, limits, what a broken stored value
 * gives, blocked storage, the boot script, and telling listeners in this window and other windows. ADR-0198: a UI zoom
 * stored by an earlier version is forgotten.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CALL_THEME_KEY,
  clampStep,
  FONT_SCALE_KEY,
  FONT_SCALE_RANGE,
  forgetStoredZoom,
  getFontScale,
  getTheme,
  resolveTheme,
  setFontScale,
  setTheme,
  subscribeAppearance,
  THEME_KEY,
} from '@/core/storage/appearancePrefs';
import {
  applyResolvedTheme,
  THEME_BOOT_SCRIPT,
  THEME_KEY as BOOT_THEME_KEY,
} from '@/core/storage/appearancePrefs';

/**
 * An in-memory localStorage.
 *
 * @returns The storage.
 */
function fakeStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('theme', () => {
  it('is Light for the dashboard and Dark for the call until chosen, and ignores a broken value', () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    expect(getTheme('dashboard')).toBe('light');
    expect(getTheme('call')).toBe('dark');
    storage.setItem(THEME_KEY, 'purple');
    storage.setItem(CALL_THEME_KEY, 'purple');
    expect(getTheme('dashboard')).toBe('light');
    expect(getTheme('call')).toBe('dark');
    setTheme('dark', 'dashboard');
    expect(getTheme('dashboard')).toBe('dark');
    setTheme('system', 'dashboard');
    expect(getTheme('dashboard')).toBe('system');
  });

  it('keeps the two choices apart, and an older single choice stays the dashboard one', () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    // Before v1.3.0 the one theme lived under THEME_KEY.
    storage.setItem(THEME_KEY, 'dark');
    expect(getTheme('dashboard')).toBe('dark');
    expect(getTheme('call')).toBe('dark');
    setTheme('light', 'call');
    expect(getTheme('call')).toBe('light');
    expect(getTheme('dashboard')).toBe('dark');
  });

  it('resolves System from what the computer prefers', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('overlay text size', () => {
  it('defaults to 1', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    expect(getFontScale()).toBe(1);
  });

  it('stays within its limits, however it got there', () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    setFontScale(0.1);
    expect(getFontScale()).toBe(FONT_SCALE_RANGE.min);
    storage.setItem(FONT_SCALE_KEY, '9');
    expect(getFontScale()).toBe(FONT_SCALE_RANGE.max);
    storage.setItem(FONT_SCALE_KEY, 'not a number');
    expect(getFontScale()).toBe(FONT_SCALE_RANGE.default);
  });

  it('never drifts over repeated steps', () => {
    let scale = 1;
    for (let i = 0; i < 3; i += 1)
      scale = clampStep(scale + FONT_SCALE_RANGE.step, FONT_SCALE_RANGE);
    expect(scale).toBe(1.3);
  });
});

describe('the UI zoom of earlier versions (ADR-0198)', () => {
  it('is forgotten, and nothing else is', () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    storage.setItem('kite.uiZoom', '1.3');
    setFontScale(1.2);
    forgetStoredZoom();
    expect(storage.getItem('kite.uiZoom')).toBeNull();
    expect(getFontScale()).toBe(1.2);
  });

  it('does not throw when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => forgetStoredZoom()).not.toThrow();
  });
});

describe('storage and listeners', () => {
  it('gives the defaults when storage is blocked, and a change does not throw', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(getTheme('dashboard')).toBe('light');
    expect(getTheme('call')).toBe('dark');
    expect(() => setTheme('dark', 'dashboard')).not.toThrow();
  });

  it('tells listeners of a change here and in another window, until they stop', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    const events = new EventTarget();
    vi.stubGlobal('window', events);
    const listener = vi.fn();
    const stop = subscribeAppearance(listener);
    setFontScale(1.1);
    expect(listener).toHaveBeenCalledTimes(1);

    /**
     * Fires another window's storage event.
     *
     * @param key The key that changed.
     * @returns Whether the event went through.
     */
    const fromElsewhere = (key: string) =>
      events.dispatchEvent(Object.assign(new Event('storage'), { key }));
    fromElsewhere(THEME_KEY);
    expect(listener).toHaveBeenCalledTimes(2);
    fromElsewhere(CALL_THEME_KEY);
    expect(listener).toHaveBeenCalledTimes(3);
    fromElsewhere('kite.other');
    expect(listener).toHaveBeenCalledTimes(3);

    stop();
    setFontScale(1);
    fromElsewhere(THEME_KEY);
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe('the theme on the whole document (v1.2.0)', () => {
  it('paints dark through the data-theme attribute, and light by removing it', () => {
    const root = { dataset: {} as DOMStringMap };
    applyResolvedTheme('dark', root);
    expect(root.dataset.theme).toBe('dark');
    applyResolvedTheme('light', root);
    expect(root.dataset.theme).toBeUndefined();
  });

  it('the script that runs before the first paint reads the same key and survives blocked storage', () => {
    expect(THEME_BOOT_SCRIPT).toContain(JSON.stringify(BOOT_THEME_KEY));
    expect(THEME_BOOT_SCRIPT.startsWith('try{')).toBe(true);
    expect(THEME_BOOT_SCRIPT.endsWith('catch(e){}')).toBe(true);
  });

  it('the script paints dark only for Dark, or System on a dark computer (nothing stored: light)', () => {
    /**
     * Runs the boot script against a stored value and the computer's preference.
     *
     * @param stored      The stored dashboard theme, or null.
     * @param prefersDark Whether the computer prefers dark.
     * @returns The data-theme it set.
     */
    const run = (stored: string | null, prefersDark: boolean) => {
      const root = { dataset: {} as DOMStringMap };
      new Function('localStorage', 'matchMedia', 'document', THEME_BOOT_SCRIPT)(
        { getItem: () => stored },
        () => ({ matches: prefersDark }),
        { documentElement: root },
      );
      return root.dataset.theme;
    };
    expect(run(null, true)).toBeUndefined();
    expect(run('light', true)).toBeUndefined();
    expect(run('dark', false)).toBe('dark');
    expect(run('system', true)).toBe('dark');
    expect(run('system', false)).toBeUndefined();
  });
});
