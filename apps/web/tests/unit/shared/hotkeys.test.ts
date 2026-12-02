/**
 * Tests packages/shared/src/hotkeys.ts (v1.0.2, ADR-0035): no two Kite shortcuts share keys — the
 * call shortcuts, the focused ones and Ask Kite together — so adding the script bar (Ctrl+Alt+S)
 * cannot shadow another Kite shortcut; every global shortcut has a Settings row, and the script
 * bar is a page action the shell forwards (like Answer), not an overlay action. ADR-0110 (amended 27 Nov 2026,
 * Mac 1.8.1; ADR-0139, Mac 1.8.3): the Mac keys are the Windows keys with Command (⌘); the whole table pinned on both systems;
 * ADR-0162, ADR-0174: the final table (the keys from before ADR-0161 but three groups), which defaults share a meeting
 * app's key on purpose, the notes on the two rows ADR-0174 moved, and Settings' rows written from the registered keys; which keys the page handles. ADR-0139: the rows are grouped by purpose with an icon and a description; keyCombos() and spokenKeys().
 */
import {
  ASK_KITE_HOTKEY,
  askKiteHeldOutsideCalls,
  DEFAULT_GLOBAL_HOTKEYS,
  desktopOnlyRow,
  FOCUSED_HOTKEYS,
  focusedHotkeys,
  GLOBAL_HOTKEYS,
  globalHotkeys,
  HOTKEY_ACTIONS,
  HOTKEY_GROUPS,
  hotkeyAccelerator,
  hotkeyLabel,
  hotkeyRows,
  keycapParts,
  keyClashes,
  keyCombos,
  HOTKEY_ROWS,
  HOTKEYS_0162,
  HOTKEYS_BEFORE_0161,
  MAC_GLOBAL_HOTKEYS,
  macKeys,
  meetingClashWarning,
  PAGE_HANDLED_HOTKEYS,
  SCREENSHOT_SEND_HOTKEY,
  spokenKeys,
  TRANSCRIPT_HOTKEY,
  VOICE_CANCEL_HOTKEY,
  worksInPage,
} from '@kite/shared';
import { describe, expect, it } from 'vitest';

describe('key-cap chips (spec §4)', () => {
  it('reads every kind of shortcut from the one map', () => {
    expect(hotkeyAccelerator('answer')).toBe(DEFAULT_GLOBAL_HOTKEYS.answer);
    expect(hotkeyAccelerator('clear-transcript')).toBe(FOCUSED_HOTKEYS['clear-transcript']);
    expect(hotkeyAccelerator('ask-kite')).toBe(ASK_KITE_HOTKEY);
  });

  it('draws the keys as the bars show them', () => {
    expect(keycapParts(hotkeyAccelerator('answer'), false)).toEqual(['Ctrl', '↵']);
    expect(keycapParts(hotkeyAccelerator('screenshot'), false)).toEqual(['Ctrl', '⇧', '↵']);
    expect(keycapParts(hotkeyAccelerator('chat'), false)).toEqual(['Ctrl', '⇧', '␣']);
    expect(keycapParts(hotkeyAccelerator('clear'), false)).toEqual(['Ctrl', 'Alt', '⌫']);
    expect(keycapParts(hotkeyAccelerator('overlay-row-top'), false)).toEqual(['Ctrl', '⇧', '↑']);
    expect(keycapParts('CommandOrControl+Alt+PageUp', false)).toEqual(['Ctrl', 'Alt', 'PgUp']);
  });

  it('shows ⌘ and ⌥ on macOS', () => {
    expect(keycapParts(hotkeyAccelerator('answer'), true)).toEqual(['⌘', '↵']);
    expect(keycapParts(hotkeyAccelerator('ask-kite'), true)).toEqual(['⌘', '⌥', 'K']);
  });
});

describe('Kite shortcuts', () => {
  it('never share an accelerator (global, Ask Kite and Escape together)', () => {
    const all = [
      ...Object.values(DEFAULT_GLOBAL_HOTKEYS),
      ASK_KITE_HOTKEY,
      VOICE_CANCEL_HOTKEY,
    ].map((accelerator) => accelerator.toLowerCase());
    expect(new Set(all).size).toBe(all.length);
  });

  it('ADR-0082, ADR-0162: holds the keys during a call; the focused ones are the same keys', () => {
    expect(DEFAULT_GLOBAL_HOTKEYS).toMatchObject({
      answer: 'CommandOrControl+Enter',
      screenshot: 'CommandOrControl+Shift+Enter',
      chat: 'CommandOrControl+Shift+Space',
      'screenshot-send': 'CommandOrControl+Alt+Enter',
      prev: 'CommandOrControl+Alt+Left',
      next: 'CommandOrControl+Alt+Right',
      clear: 'CommandOrControl+Alt+Backspace',
      'clear-transcript': 'CommandOrControl+Shift+Backspace',
      'zoom-in': 'CommandOrControl+Alt+]',
      'zoom-out': 'CommandOrControl+Alt+[',
      'zoom-reset': 'CommandOrControl+Alt+;',
      record: 'CommandOrControl+Alt+R',
      'click-through': 'CommandOrControl+Alt+X',
      'overlay-toggle': 'CommandOrControl+Alt+Y',
    });
    for (const [action, keys] of Object.entries(FOCUSED_HOTKEYS)) {
      expect(DEFAULT_GLOBAL_HOTKEYS[action as keyof typeof FOCUSED_HOTKEYS]).toBe(keys);
    }
    expect(HOTKEY_ACTIONS).toEqual(
      expect.arrayContaining(['zoom-in', 'zoom-out', 'zoom-reset', 'voice-cancel']),
    );
    expect(hotkeyAccelerator('voice-cancel')).toBe('Escape');
    // ADR-0123: Ctrl+Shift+Space answers the user's own last spoken question (it listened for one before).
    expect(HOTKEY_ROWS.find((row) => row.actions.includes('chat'))).toMatchObject({
      label: 'Answer your own question',
      description: 'Answers the last question you asked out loud, on a call too.',
    });
    expect(HOTKEY_ROWS.find((row) => row.actions.includes('clear'))?.label).toBe('Clear answers');
  });

  it('give the script bar Ctrl+Alt+S, as a page action with a Settings row', () => {
    expect(DEFAULT_GLOBAL_HOTKEYS['script-bar']).toBe('CommandOrControl+Alt+S');
    expect(GLOBAL_HOTKEYS).toContain('script-bar');
    expect(HOTKEY_ACTIONS).toContain('script-bar');
    expect(HOTKEY_ROWS.find((row) => row.id === 'script-bar')).toMatchObject({
      label: 'Script bar',
      scope: 'global',
      actions: ['script-bar'],
    });
  });

  it('list every global shortcut in exactly one Settings row', () => {
    const listed = HOTKEY_ROWS.flatMap((row) => row.actions);
    // v1.3.0 (ADR-0056): plus Transcript, checked (never held) so Settings can report a clash.
    expect([...listed].sort()).toEqual(
      // ADR-0162: and Escape, so the list has every hotkey.
      [...GLOBAL_HOTKEYS, 'ask-kite', 'transcript', 'voice-cancel'].sort(),
    );
  });

  it('the chat bar has its key-caps from the map, and Settings lists the new shortcut', () => {
    expect(hotkeyAccelerator('screenshot-send')).toBe('CommandOrControl+Alt+Enter');
    expect(hotkeyAccelerator('chat-send')).toBe('Enter');
    expect(keycapParts(hotkeyAccelerator('screenshot-send'), false)).toEqual(['Ctrl', 'Alt', '↵']);
    expect(keycapParts(hotkeyAccelerator('chat-send'), false)).toEqual(['↵']);
    const row = HOTKEY_ROWS.find((one) => one.actions.includes('screenshot-send'));
    expect(row?.accelerator).toBe(SCREENSHOT_SEND_HOTKEY);
    expect(HOTKEY_ACTIONS).toContain('screenshot-send');
  });
});

describe('moving the overlay (ADR-0174)', () => {
  it('jumps between positions with Ctrl+Shift+Arrows, and nudges with Ctrl+Alt+Shift+Arrows', () => {
    expect(DEFAULT_GLOBAL_HOTKEYS['overlay-spot-left']).toBe('CommandOrControl+Shift+Left');
    expect(DEFAULT_GLOBAL_HOTKEYS['overlay-spot-right']).toBe('CommandOrControl+Shift+Right');
    expect(DEFAULT_GLOBAL_HOTKEYS['overlay-row-top']).toBe('CommandOrControl+Shift+Up');
    expect(DEFAULT_GLOBAL_HOTKEYS['overlay-row-bottom']).toBe('CommandOrControl+Shift+Down');
    expect(DEFAULT_GLOBAL_HOTKEYS['overlay-up']).toBe('CommandOrControl+Alt+Shift+Up');
    expect(Object.values(DEFAULT_GLOBAL_HOTKEYS)).not.toContain('CommandOrControl+Alt+Home');
  });

  it('never shares keys between two shortcuts', () => {
    const keys = Object.values(DEFAULT_GLOBAL_HOTKEYS);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('lists the move row with its new keys', () => {
    const row = HOTKEY_ROWS.find((candidate) => candidate.actions.includes('overlay-spot-left'));
    expect(row?.keysOverride).toBe('CommandOrControl+Shift+Arrows');
  });
});

describe('the Mac keys (ADR-0139, Mac 1.8.3)', () => {
  it('are the Windows keys with Command (⌘) for Ctrl, and never use Control (⌃)', () => {
    for (const action of GLOBAL_HOTKEYS) {
      expect(MAC_GLOBAL_HOTKEYS[action], action).toBe(macKeys(DEFAULT_GLOBAL_HOTKEYS[action]));
      expect(MAC_GLOBAL_HOTKEYS[action], action).toMatch(/^Command\+/);
      expect(MAC_GLOBAL_HOTKEYS[action], action).not.toMatch(/Control/);
    }
    expect(macKeys('CommandOrControl+Alt+K')).toBe('Command+Alt+K');
    expect(macKeys('Escape')).toBe('Escape');
    expect(globalHotkeys(false)).toBe(DEFAULT_GLOBAL_HOTKEYS);
    expect(globalHotkeys(true)).toBe(MAC_GLOBAL_HOTKEYS);
    expect(hotkeyAccelerator('ask-kite', true)).toBe('Command+Alt+K');
    expect(hotkeyAccelerator('transcript', true)).toBe('Command+Alt+T');
    expect(hotkeyAccelerator('voice-cancel', true)).toBe('Escape');
  });

  it('has no two Mac shortcuts on the same keys', () => {
    const keys = [
      ...Object.values(MAC_GLOBAL_HOTKEYS),
      hotkeyAccelerator('ask-kite', true),
      hotkeyAccelerator('transcript', true),
      VOICE_CANCEL_HOTKEY,
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('shows ⌘ and ⌥ on a Mac and Ctrl elsewhere, in chips, labels and spoken words', () => {
    expect(keycapParts(hotkeyAccelerator('answer', true), true)).toEqual(['⌘', '↵']);
    expect(keycapParts(hotkeyAccelerator('prev', true), true)).toEqual(['⌘', '⌥', '←']);
    expect(keycapParts(hotkeyAccelerator('overlay-toggle', true), true)).toEqual(['⌘', '⌥', 'Y']);
    expect(hotkeyLabel(hotkeyAccelerator('clear-transcript', true), true)).toBe('⌘ ⇧ ⌫');
    expect(hotkeyLabel(hotkeyAccelerator('ask-kite', true), true)).toBe('⌘ ⌥ K');
    expect(hotkeyLabel(hotkeyAccelerator('clear'), false)).toBe('Ctrl+Alt+⌫');
    expect(hotkeyLabel(hotkeyAccelerator('overlay-row-bottom'), false)).toBe('Ctrl+Shift+↓');
    expect(hotkeyLabel('CommandOrControl+Alt+PageDown', false)).toBe('Ctrl+Alt+PgDn');
    expect(focusedHotkeys(true).next).toBe('Command+Alt+Right');
    expect(focusedHotkeys(false)).toEqual(FOCUSED_HOTKEYS);
    // An older Mac app's ⌃ keys still read as ⌃ (Settings shows what it holds).
    expect(keycapParts('Control+Enter', true)).toEqual(['⌃', '↵']);
  });

  it('lists the Mac keys in Settings on a Mac, with the same rows', () => {
    const mac = hotkeyRows(true);
    expect(mac.map((row) => row.id)).toEqual(HOTKEY_ROWS.map((row) => row.id));
    const row = (action: string) => mac.find((one) => one.actions.includes(action as never))!;
    expect(row('prev').keysOverride).toBe('Command+Alt+Left / Right');
    expect(row('zoom-in').keysOverride).toBe('Command+Alt+] / [ / ;');
    expect(row('overlay-row-top').keysOverride).toBe('Command+Shift+Arrows');
    expect(row('overlay-up').keysOverride).toBe('Command+Alt+Shift+Arrows');
    expect(row('answer').accelerator).toBe('Command+Enter');
    expect(row('screenshot-send').accelerator).toBe('Command+Alt+Enter');
    expect(row('ask-kite').accelerator).toBe('Command+Alt+K');
    expect(row('transcript').accelerator).toBe('Command+Alt+T');
    // No row on a Mac shows ⌃ (the 'classic' row is for desktop apps before 1.3.0, which never existed on a Mac).
    for (const one of mac.filter((candidate) => candidate.shells !== 'classic')) {
      expect(one.keysOverride ?? one.accelerator).not.toMatch(/Control/);
    }
    // The Windows rows' group keys are unchanged.
    const windows = (action: string) =>
      HOTKEY_ROWS.find((one) => one.actions.includes(action as never))!;
    expect(windows('prev').keysOverride).toBe('CommandOrControl+Alt+Left / Right');
    expect(windows('zoom-in').keysOverride).toBe('CommandOrControl+Alt+] / [ / ;');
    expect(windows('overlay-row-top').keysOverride).toBe('CommandOrControl+Shift+Arrows');
  });

  it('ADR-0139: holds Ask AI outside a call on Windows only, and its row says so', () => {
    expect(askKiteHeldOutsideCalls(false)).toBe(true);
    expect(askKiteHeldOutsideCalls(true)).toBe(false);
    const askAi = (mac: boolean) => hotkeyRows(mac).find((row) => row.id === 'ask-kite')!;
    expect(askAi(false).description).toMatch(/from any app/);
    expect(askAi(true).description).toMatch(/while Paramount AI is in front/);
  });
});

describe('Settings rows by purpose (ADR-0139)', () => {
  it('puts every row in a known group, in the groups’ order, with an icon, a name and one line', () => {
    const order = HOTKEY_GROUPS.map((group) => group.id);
    expect(order).toEqual([
      'answers',
      'chat',
      'overlay',
      'screenshots',
      'click-through',
      'transcript',
      'recording',
    ]);
    for (const mac of [false, true]) {
      const rows = hotkeyRows(mac);
      const positions = rows.map((row) => order.indexOf(row.group));
      expect(positions.every((at) => at >= 0)).toBe(true);
      // Group by group: never back to an earlier group.
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      for (const row of rows) {
        expect(row.label.length, row.id).toBeGreaterThan(0);
        expect(row.description, row.id).toMatch(/^[^\n]{10,90}$/);
        expect(row.icon, row.id).toBeTruthy();
      }
      expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    }
  });

  it('lists the most used first: Answer, then your own question, previous / next, Clear', () => {
    const answers = HOTKEY_ROWS.filter((row) => row.group === 'answers').map((row) => row.id);
    expect(answers).toEqual(['answer', 'own-question', 'prev-next', 'clear']);
    expect(HOTKEY_ROWS.filter((row) => row.group === 'chat').map((row) => row.id)).toEqual([
      'ask-kite',
    ]);
    expect(HOTKEY_ROWS.filter((row) => row.group === 'transcript').map((row) => row.id)).toEqual([
      'transcript',
      'clear-transcript',
    ]);
  });

  it('splits a group of keys into combinations sharing the first one’s modifiers', () => {
    expect(keyCombos('Command+Left / Right')).toEqual(['Command+Left', 'Command+Right']);
    expect(keyCombos('CommandOrControl+Alt+] / [ / ;')).toEqual([
      'CommandOrControl+Alt+]',
      'CommandOrControl+Alt+[',
      'CommandOrControl+Alt+;',
    ]);
    expect(keyCombos('CommandOrControl+Alt+, / .')).toEqual([
      'CommandOrControl+Alt+,',
      'CommandOrControl+Alt+.',
    ]);
    expect(keyCombos('CommandOrControl+Alt+Y')).toEqual(['CommandOrControl+Alt+Y']);
    expect(keyCombos('Command+Shift+Arrows')).toEqual(['Command+Shift+Arrows']);
    expect(keyCombos('Command+-')).toEqual(['Command+-']);
    expect(keyCombos('Escape')).toEqual(['Escape']);
  });

  it('names every key for a screen reader, with the Mac’s names on a Mac', () => {
    expect(spokenKeys('Command+Enter', true)).toBe('Command, Enter');
    expect(spokenKeys("CommandOrControl+'", false)).toBe('Control, Quote');
    expect(spokenKeys('Command+Alt+Shift+Left', true)).toBe('Command, Option, Shift, Left arrow');
    expect(spokenKeys('CommandOrControl+Alt+K', false)).toBe('Control, Alt, K');
    expect(spokenKeys('CommandOrControl+Alt+PageDown', false)).toBe('Control, Alt, Page Down');
    expect(spokenKeys('CommandOrControl+Alt+[', false)).toBe('Control, Alt, Left bracket');
    expect(spokenKeys('Command+Backspace', true)).toBe('Command, Delete');
    expect(spokenKeys('CommandOrControl+Backspace', false)).toBe('Control, Backspace');
    expect(spokenKeys('Command+=', true)).toBe('Command, Equals');
    expect(spokenKeys('Command+-', true)).toBe('Command, Minus');
    expect(spokenKeys('Command+Shift+Arrows', true)).toBe('Command, Shift, arrow keys');
    expect(spokenKeys('Control+Space', true)).toBe('Control, Space');
  });
});

describe('the key table, Windows and Mac (ADR-0162, ADR-0174)', () => {
  /** Every call shortcut: Windows, then Mac (Mac 1.8.3 and the web app on a Mac). */
  const TABLE: Readonly<Record<string, readonly [string, string]>> = {
    answer: ['CommandOrControl+Enter', 'Command+Enter'],
    screenshot: ['CommandOrControl+Shift+Enter', 'Command+Shift+Enter'],
    chat: ['CommandOrControl+Shift+Space', 'Command+Shift+Space'],
    'screenshot-send': ['CommandOrControl+Alt+Enter', 'Command+Alt+Enter'],
    'clear-transcript': ['CommandOrControl+Shift+Backspace', 'Command+Shift+Backspace'],
    clear: ['CommandOrControl+Alt+Backspace', 'Command+Alt+Backspace'],
    prev: ['CommandOrControl+Alt+Left', 'Command+Alt+Left'],
    next: ['CommandOrControl+Alt+Right', 'Command+Alt+Right'],
    'zoom-in': ['CommandOrControl+Alt+]', 'Command+Alt+]'],
    'zoom-out': ['CommandOrControl+Alt+[', 'Command+Alt+['],
    'zoom-reset': ['CommandOrControl+Alt+;', 'Command+Alt+;'],
    'overlay-toggle': ['CommandOrControl+Alt+Y', 'Command+Alt+Y'],
    'script-bar': ['CommandOrControl+Alt+S', 'Command+Alt+S'],
    'click-through': ['CommandOrControl+Alt+X', 'Command+Alt+X'],
    record: ['CommandOrControl+Alt+R', 'Command+Alt+R'],
    'overlay-spot-left': ['CommandOrControl+Shift+Left', 'Command+Shift+Left'],
    'overlay-spot-right': ['CommandOrControl+Shift+Right', 'Command+Shift+Right'],
    'overlay-row-top': ['CommandOrControl+Shift+Up', 'Command+Shift+Up'],
    'overlay-row-bottom': ['CommandOrControl+Shift+Down', 'Command+Shift+Down'],
    'overlay-up': ['CommandOrControl+Alt+Shift+Up', 'Command+Alt+Shift+Up'],
    'overlay-down': ['CommandOrControl+Alt+Shift+Down', 'Command+Alt+Shift+Down'],
    'overlay-left': ['CommandOrControl+Alt+Shift+Left', 'Command+Alt+Shift+Left'],
    'overlay-right': ['CommandOrControl+Alt+Shift+Right', 'Command+Alt+Shift+Right'],
  };

  it('pins every call shortcut on both systems', () => {
    expect(Object.keys(TABLE).sort()).toEqual([...GLOBAL_HOTKEYS].sort());
    for (const action of GLOBAL_HOTKEYS) {
      const [windows, mac] = TABLE[action]!;
      expect(DEFAULT_GLOBAL_HOTKEYS[action], action).toBe(windows);
      expect(MAC_GLOBAL_HOTKEYS[action], action).toBe(mac);
    }
    expect(ASK_KITE_HOTKEY).toBe('CommandOrControl+Alt+K');
    expect(TRANSCRIPT_HOTKEY).toBe('CommandOrControl+Alt+T');
  });

  it('is the table from before ADR-0161 but for three groups (ADR-0174: move is back)', () => {
    const changed = GLOBAL_HOTKEYS.filter(
      (action) => DEFAULT_GLOBAL_HOTKEYS[action] !== HOTKEYS_BEFORE_0161[action],
    );
    expect([...changed].sort()).toEqual(
      ['prev', 'next', 'clear', 'zoom-in', 'zoom-out', 'zoom-reset'].sort(),
    );
    expect(ASK_KITE_HOTKEY).toBe(HOTKEYS_BEFORE_0161['ask-kite']);
  });

  it('is ADR-0162’s table but for move and previous / next (ADR-0174)', () => {
    const changed = GLOBAL_HOTKEYS.filter(
      (action) => DEFAULT_GLOBAL_HOTKEYS[action] !== HOTKEYS_0162[action],
    );
    expect([...changed].sort()).toEqual(
      [
        'prev',
        'next',
        'overlay-spot-left',
        'overlay-spot-right',
        'overlay-row-top',
        'overlay-row-bottom',
      ].sort(),
    );
    expect(ASK_KITE_HOTKEY).toBe(HOTKEYS_0162['ask-kite']);
  });

  it('the moved ones clash with nothing published; the others’ clashes are the accepted ones', () => {
    /** The defaults that share a key with Teams, Meet or Zoom, kept on purpose (ADR-0162, ADR-0174: prev, next). */
    const KEPT = {
      windows: [
        'prev',
        'next',
        'answer',
        'screenshot',
        'chat',
        'screenshot-send',
        'script-bar',
        'click-through',
        'record',
        'overlay-up',
        'overlay-down',
        'ask-kite',
      ],
      mac: [
        'prev',
        'next',
        'answer',
        'screenshot',
        'chat',
        'screenshot-send',
        'overlay-toggle',
        'script-bar',
        'record',
        'ask-kite',
      ],
    };
    for (const mac of [false, true]) {
      const keys = { ...globalHotkeys(mac), 'ask-kite': hotkeyAccelerator('ask-kite', mac) };
      const meeting = Object.entries(keys)
        .filter(([, accelerator]) => meetingClashWarning([accelerator], mac) !== null)
        .map(([action]) => action);
      expect(meeting.sort()).toEqual([...KEPT[mac ? 'mac' : 'windows']].sort());
      for (const [action, accelerator] of Object.entries(keys)) {
        if (
          accelerator ===
          (mac
            ? macKeys(HOTKEYS_BEFORE_0161[action as 'answer'])
            : HOTKEYS_BEFORE_0161[action as 'answer'])
        )
          continue;
        if (action === 'prev' || action === 'next') continue;
        expect(keyClashes(accelerator, mac), action).toEqual([]);
      }
    }
  });

  it('knows who else uses ADR-0174’s keys, and both rows say so in a note', () => {
    const owners = (action: 'prev' | 'next' | 'overlay-spot-left', mac: boolean) =>
      keyClashes(hotkeyAccelerator(action, mac), mac).map((clash) => clash.owner);
    for (const action of ['prev', 'next'] as const) {
      expect(owners(action, false)).toEqual(['Microsoft Teams', 'Windows']);
      expect(owners(action, true)).toEqual(['Microsoft Teams', 'Chrome and Edge']);
    }
    expect(owners('overlay-spot-left', false)).toEqual(['Windows']);
    expect(owners('overlay-spot-left', true)).toEqual(['macOS']);
    const notes = (mac: boolean) =>
      Object.fromEntries(hotkeyRows(mac).flatMap((row) => (row.note ? [[row.id, row.note]] : [])));
    expect(Object.keys(notes(false))).toEqual(['prev-next', 'move']);
    expect(Object.keys(notes(true))).toEqual(['prev-next', 'move']);
    expect(notes(false)['prev-next']).toContain('rotate the screen');
    expect(notes(true)['prev-next']).toContain('switch tabs');
    expect(notes(false).move).toContain('Ctrl+Shift + arrows select text');
    expect(notes(true).move).toContain('⌘ ⇧ + arrows select text');
  });

  it('Settings’ rows show exactly the registered keys, on both systems (ADR-0162)', () => {
    for (const mac of [false, true]) {
      for (const row of hotkeyRows(mac).filter((one) => one.actions.length > 0)) {
        const registered = row.actions.map((action) => hotkeyAccelerator(action, mac));
        const shown = keyCombos(row.keysOverride ?? row.accelerator).flatMap((combo) =>
          combo.endsWith('+Arrows')
            ? ['Left', 'Right', 'Up', 'Down'].map((arrow) => combo.replace(/Arrows$/, arrow))
            : [combo],
        );
        expect([...shown].sort(), row.id).toEqual([...registered].sort());
      }
    }
  });

  it('marks the changed rows with what they last were, and no other (ADR-0162, ADR-0174)', () => {
    const was = (mac: boolean) =>
      Object.fromEntries(
        hotkeyRows(mac).flatMap((row) =>
          row.changedFrom ? [[row.id, hotkeyLabel(row.changedFrom, mac)]] : [],
        ),
      );
    expect(was(false)).toEqual({
      'prev-next': 'Ctrl+Alt+, / .',
      clear: 'Ctrl+⌫',
      zoom: 'Ctrl+= / - / 0',
      move: 'Ctrl+Alt+Home / End / PgUp / PgDn',
    });
    expect(was(true)).toEqual({
      'prev-next': '⌘ ⌥ , / .',
      clear: '⌘ ⌫',
      zoom: '⌘ = / - / 0',
      move: '⌘ ⌥ Home / End / PgUp / PgDn',
    });
  });

  it('knows which shortcuts the page also handles (they still work with Paramount AI in front)', () => {
    for (const action of [
      'answer',
      'clear',
      'prev',
      'zoom-in',
      'script-bar',
      'ask-kite',
    ] as const) {
      expect(worksInPage(action), action).toBe(true);
    }
    for (const action of [
      'overlay-toggle',
      'overlay-row-top',
      'click-through',
      'record',
    ] as const) {
      expect(worksInPage(action), action).toBe(false);
    }
    const toggle = HOTKEY_ROWS.find((row) => row.actions.includes('overlay-toggle'))!;
    const answer = HOTKEY_ROWS.find((row) => row.actions.includes('answer'))!;
    expect(desktopOnlyRow(toggle)).toBe(true);
    expect(desktopOnlyRow(answer)).toBe(false);
    expect(desktopOnlyRow({ actions: [] })).toBe(true);
    expect(PAGE_HANDLED_HOTKEYS.has('transcript')).toBe(true);
  });
});

describe('keyAppsAmong (ADR-0149)', () => {
  it('names the known key apps among running processes, once each, the longer name when two match', async () => {
    const { keyAppsAmong } = await import('@kite/shared');
    expect(keyAppsAmong(['Finder', 'ParakeetAI', 'Raycast', 'Raycast', 'Safari'])).toEqual([
      'ParakeetAI',
      'Raycast',
    ]);
    expect(keyAppsAmong(['parakeet'])).toEqual(['Parakeet']);
    expect(keyAppsAmong(['Finder', 'Dock'])).toEqual([]);
  });
});
