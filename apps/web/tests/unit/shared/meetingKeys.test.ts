/**
 * Tests for packages/shared/src/meetingKeys.ts and the hotkey migration in packages/shared/src/hotkeys.ts (ADR-0161):
 * a key Teams, Meet or Zoom also uses is named with what it does there, whatever the order of its modifiers, on the
 * right computer; a key none of them uses gives no warning; a default kept on purpose gets a plain note. ADR-0174: a key
 * on an earlier default (from before ADR-0161, ADR-0161's or ADR-0162's) moves to today's and a key the user chose is
 * kept; the notice lists the two changes against ADR-0162's keys.
 */
import {
  globalHotkeys,
  groupKeys,
  hotkeyAccelerator,
  HOTKEYS_0161,
  HOTKEYS_0162,
  HOTKEYS_BEFORE_0161,
  keyClashes,
  macKeys,
  meetingClashWarning,
  migrateHotkey,
  movedHotkeys,
  type MovableHotkey,
} from '@kite/shared';
import { describe, expect, it } from 'vitest';

describe('the clash warning (ADR-0161)', () => {
  it('names the meeting apps a key belongs to, and what it does there', () => {
    expect(meetingClashWarning(['CommandOrControl+Alt+X'], false)).toBe(
      'Clashes with Microsoft Teams (strikethrough), Google Meet (say the reactions). During a call the key goes to Paramount AI instead.',
    );
    expect(meetingClashWarning(['Shift+Control+Space'], false)).toContain(
      'Microsoft Teams (go to the sharing toolbar)',
    );
    expect(meetingClashWarning(['CommandOrControl+=', 'CommandOrControl+-'], false)).toContain(
      'Zoom (bigger chat text; smaller chat text)',
    );
  });

  it('reads a Mac’s keys on a Mac, and Windows keys on Windows', () => {
    expect(meetingClashWarning(['Command+Left'], true)).toContain('Google Meet (leave the meeting');
    expect(meetingClashWarning(['Control+Command+H'], true)).toContain('Google Meet');
    expect(meetingClashWarning(['CommandOrControl+Alt+H'], false)).toContain('raise the hand');
    // ⌘⌥X is free on a Mac; ⌃⌘X is Meet's there.
    expect(meetingClashWarning(['Command+Alt+X'], true)).toBeNull();
  });

  it('gives no warning for a key none of them uses, or that only the system uses', () => {
    expect(meetingClashWarning(["CommandOrControl+'"], false)).toBeNull();
    expect(meetingClashWarning(['CommandOrControl+Backspace'], false)).toBeNull();
    expect(keyClashes('CommandOrControl+Backspace', false)).toEqual([
      { owner: 'Windows', use: 'delete a word' },
    ]);
    expect(meetingClashWarning([], true)).toBeNull();
  });

  it('a default kept on purpose gets a plain note (ADR-0162)', () => {
    expect(meetingClashWarning(['CommandOrControl+Enter'], false, true)).toBe(
      'Also used by Microsoft Teams (send the message (expanded box) or the meeting invitation). During a call the key goes to Paramount AI instead.',
    );
  });

  it('knows the earlier defaults’ clashes (the reason they moved)', () => {
    for (const action of [
      'answer',
      'screenshot',
      'chat',
      'screenshot-send',
      'zoom-in',
      'script-bar',
      'click-through',
      'record',
      'ask-kite',
      'overlay-up',
    ] as const) {
      expect(meetingClashWarning([HOTKEYS_BEFORE_0161[action]], false), action).not.toBeNull();
    }
  });
});

describe('the hotkey migration (ADR-0162, ADR-0174)', () => {
  const actions = Object.keys(HOTKEYS_BEFORE_0161) as MovableHotkey[];

  it('moves every key on ADR-0162’s default, ADR-0161’s, or the one before, to today’s, on both computers', () => {
    for (const mac of [false, true]) {
      for (const action of actions) {
        const final =
          action === 'ask-kite' ? hotkeyAccelerator(action, mac) : globalHotkeys(mac)[action];
        for (const had of [
          HOTKEYS_0162[action],
          HOTKEYS_0161[action],
          HOTKEYS_BEFORE_0161[action],
        ]) {
          expect(migrateHotkey(action, mac ? macKeys(had) : had, mac), action).toBe(final);
        }
      }
    }
    // Answer is back where people know it.
    expect(migrateHotkey('answer', "CommandOrControl+'", false)).toBe('CommandOrControl+Enter');
    expect(migrateHotkey('answer', "Command+'", true)).toBe('Command+Enter');
    // ADR-0174: move is back on the arrows, previous / next is on them too.
    expect(migrateHotkey('overlay-spot-left', 'CommandOrControl+Alt+Home', false)).toBe(
      'CommandOrControl+Shift+Left',
    );
    expect(migrateHotkey('overlay-row-bottom', 'Command+Alt+PageDown', true)).toBe(
      'Command+Shift+Down',
    );
    expect(migrateHotkey('prev', 'CommandOrControl+Alt+,', false)).toBe(
      'CommandOrControl+Alt+Left',
    );
    expect(migrateHotkey('next', 'Command+Alt+.', true)).toBe('Command+Alt+Right');
  });

  it('keeps a key the user chose, also one that is another shortcut’s earlier default', () => {
    expect(migrateHotkey('answer', 'CommandOrControl+Alt+J', false)).toBe('CommandOrControl+Alt+J');
    expect(migrateHotkey('answer', HOTKEYS_BEFORE_0161.screenshot, false)).toBe(
      HOTKEYS_BEFORE_0161.screenshot,
    );
    // A Windows default on a Mac is a choice there.
    expect(migrateHotkey('answer', 'Control+Enter', true)).toBe('Control+Enter');
    // Done twice, it changes nothing more.
    const moved = migrateHotkey('record', HOTKEYS_BEFORE_0161.record, false);
    expect(migrateHotkey('record', moved, false)).toBe(moved);
  });

  it('lists only the two changes for the notice, against ADR-0162’s keys', () => {
    expect(movedHotkeys(false).map((row) => [row.id, row.from, row.to])).toEqual([
      ['prev-next', 'CommandOrControl+Alt+, / .', 'CommandOrControl+Alt+Left / Right'],
      [
        'move',
        'CommandOrControl+Alt+Home / End / PageUp / PageDown',
        'CommandOrControl+Shift+Arrows',
      ],
    ]);
    expect(movedHotkeys(true).map((row) => [row.id, row.from, row.to])).toEqual([
      ['prev-next', 'Command+Alt+, / .', 'Command+Alt+Left / Right'],
      ['move', 'Command+Alt+Home / End / PageUp / PageDown', 'Command+Shift+Arrows'],
    ]);
  });

  it('leaves out a row whose keys the user chose', () => {
    const chosen = { prev: 'CommandOrControl+Alt+J', next: 'CommandOrControl+Alt+L' };
    expect(movedHotkeys(false, chosen).map((row) => row.id)).toEqual(['move']);
  });

  it('writes a group by its shared modifiers, and in full when they differ', () => {
    expect(groupKeys(['Command+Alt+,', 'Command+Alt+.'])).toBe('Command+Alt+, / .');
    expect(groupKeys(['Command+Left', 'Control+Right'])).toBe('Command+Left / Control+Right');
    expect(groupKeys(['Command+Up', 'Command+Down', 'Command+Left', 'Command+Right'])).toBe(
      'Command+Arrows',
    );
  });
});
