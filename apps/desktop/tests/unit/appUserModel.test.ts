/**
 * Tests for apps/desktop/src/appUserModel.ts (Windows 1.7.8, ADR-0150): the installed app keeps the installer's
 * AppUserModelID and a development run gets its own; relabelDevShortcuts() changes only the ID of Start-menu
 * shortcuts that carry the installed app's ID but open plain electron.exe, leaves every other shortcut and file
 * alone, and never throws.
 */
import { describe, expect, it } from 'vitest';
import {
  APP_USER_MODEL_ID,
  appUserModelId,
  DEV_APP_USER_MODEL_ID,
  isDevShortcutWithOurId,
  relabelDevShortcuts,
  type ShortcutInfo,
  type ShortcutRepairDeps,
} from '../../src/appUserModel';

/** The Start-menu folder the fakes pretend to read. */
const DIR = 'C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs';

/** A dev shortcut like the one found on 1 Dec 2026: plain electron.exe with the installed app's ID. */
const DEV_LINK: ShortcutInfo = {
  target:
    'D:\\repo\\node_modules\\.pnpm\\electron@44.9.3\\node_modules\\electron\\dist\\electron.exe',
  appUserModelId: APP_USER_MODEL_ID,
};

/**
 * Fake shortcut access over a map of file name to details; records every ID change.
 *
 * @param files      File name to its details (null: not a readable shortcut; 'throw': reading throws).
 * @param writeFails True when every write reports failure.
 * @returns The deps and the list of writes.
 */
function fakeDeps(files: Record<string, ShortcutInfo | null | 'throw'>, writeFails = false) {
  const writes: { file: string; id: string; target: string }[] = [];
  const deps: ShortcutRepairDeps = {
    list: () => Object.keys(files),
    read: (file) => {
      const name = file.slice(DIR.length + 1);
      const value = files[name];
      if (value === 'throw') throw new Error('locked');
      return value ?? null;
    },
    setId: (file, info, id) => {
      writes.push({ file, id, target: info.target });
      return !writeFails;
    },
  };
  return { deps, writes };
}

describe('appUserModelId', () => {
  it('is the installer appId for the installed app and a separate ID for a development run', () => {
    expect(appUserModelId(true)).toBe('co.paramountintelligence.kite');
    expect(appUserModelId(false)).toBe(DEV_APP_USER_MODEL_ID);
    expect(DEV_APP_USER_MODEL_ID).not.toBe(APP_USER_MODEL_ID);
  });
});

describe('isDevShortcutWithOurId', () => {
  it('matches only plain electron.exe with the installed app ID', () => {
    expect(isDevShortcutWithOurId(DEV_LINK)).toBe(true);
    expect(isDevShortcutWithOurId({ ...DEV_LINK, target: 'C:\\x\\ELECTRON.EXE' })).toBe(true);
    // The installer's own shortcut.
    expect(
      isDevShortcutWithOurId({
        target: 'C:\\Users\\u\\AppData\\Local\\Programs\\kite\\Paramount AI.exe',
        appUserModelId: APP_USER_MODEL_ID,
      }),
    ).toBe(false);
    // Another Electron app's shortcut, or one already relabelled.
    expect(isDevShortcutWithOurId({ ...DEV_LINK, appUserModelId: 'com.other.app' })).toBe(false);
    expect(isDevShortcutWithOurId({ ...DEV_LINK, appUserModelId: DEV_APP_USER_MODEL_ID })).toBe(
      false,
    );
    expect(isDevShortcutWithOurId({ target: DEV_LINK.target })).toBe(false);
  });
});

describe('relabelDevShortcuts', () => {
  it('gives the development ID to the dev shortcut only, keeping its target', () => {
    const { deps, writes } = fakeDeps({
      'Electron.lnk': DEV_LINK,
      'Paramount AI.lnk': {
        target: 'C:\\Users\\u\\AppData\\Local\\Programs\\kite\\Paramount AI.exe',
        appUserModelId: APP_USER_MODEL_ID,
      },
      'Other.lnk': { target: 'C:\\other\\electron.exe', appUserModelId: 'com.other.app' },
      'desktop.ini': DEV_LINK,
    });
    expect(relabelDevShortcuts(DIR, deps)).toBe(1);
    expect(writes).toEqual([
      { file: `${DIR}\\Electron.lnk`, id: DEV_APP_USER_MODEL_ID, target: DEV_LINK.target },
    ]);
  });

  it('changes nothing on a normal start and never throws on unreadable or unwritable shortcuts', () => {
    const none = fakeDeps({ 'Paramount AI.lnk': null, 'Broken.lnk': 'throw' });
    expect(relabelDevShortcuts(DIR, none.deps)).toBe(0);
    expect(none.writes).toEqual([]);

    const failing = fakeDeps({ 'Electron.lnk': DEV_LINK }, true);
    expect(relabelDevShortcuts(DIR, failing.deps)).toBe(0);
    expect(failing.writes).toHaveLength(1);
  });
});
