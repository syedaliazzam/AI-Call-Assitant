/**
 * Tests for packages/shared/src/meetingKeys.ts and the hotkey migration in packages/shared/src/hotkeys.ts (ADR-0161):
 * a key Teams, Meet or Zoom also uses is named with what it does there, whatever the order of its modifiers, on the
 * right computer; a key none of them uses gives no warning; every earlier default that clashed is known to clash; a
 * key still on an earlier default moves to the new one and a key the user chose is kept; the notice lists what moved.
 */
import {
  globalHotkeys,
  groupKeys,
  hotkeyAccelerator,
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

describe('the hotkey migration (ADR-0161)', () => {
  const actions = Object.keys(HOTKEYS_BEFORE_0161) as MovableHotkey[];

  it('moves every key still on its earlier default to today’s default, on both computers', () => {
    for (const mac of [false, true]) {
      for (const action of actions) {
        const before = HOTKEYS_BEFORE_0161[action];
        expect(migrateHotkey(action, mac ? macKeys(before) : before, mac), action).toBe(
          action === 'ask-kite' ? hotkeyAccelerator(action, mac) : globalHotkeys(mac)[action],
        );
      }
    }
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

  it('lists each changed row once for the notice, with its old and new keys', () => {
    const rows = movedHotkeys(false);
    expect(rows.find((row) => row.id === 'answer')).toEqual({
      id: 'answer',
      label: 'Answer',
      from: 'CommandOrControl+Enter',
      to: "CommandOrControl+'",
    });
    expect(rows.find((row) => row.id === 'prev-next')).toMatchObject({
      from: 'CommandOrControl+Left / Right',
      to: 'CommandOrControl+Alt+, / .',
    });
    expect(rows.find((row) => row.id === 'move')).toMatchObject({
      from: 'CommandOrControl+Shift+Arrows',
      to: 'CommandOrControl+Alt+Home / End / PageUp / PageDown',
    });
    // Transcript did not move.
    expect(rows.some((row) => row.id === 'transcript')).toBe(false);
    expect(movedHotkeys(true).find((row) => row.id === 'answer')?.from).toBe('Command+Enter');
  });

  it('leaves out a row whose keys the user chose', () => {
    const rows = movedHotkeys(false, { answer: 'CommandOrControl+Alt+J' });
    expect(rows.some((row) => row.id === 'answer')).toBe(false);
    expect(rows.some((row) => row.id === 'screenshot')).toBe(true);
  });

  it('writes a group by its shared modifiers, and in full when they differ', () => {
    expect(groupKeys(['Command+Alt+,', 'Command+Alt+.'])).toBe('Command+Alt+, / .');
    expect(groupKeys(['Command+Left', 'Control+Right'])).toBe('Command+Left / Control+Right');
    expect(groupKeys(['Command+Up', 'Command+Down', 'Command+Left', 'Command+Right'])).toBe(
      'Command+Arrows',
    );
  });
});
