/**
 * File: packages/shared/src/meetingKeys.ts
 * Purpose: ADR-0161: the shortcuts of Microsoft Teams, Google Meet and Zoom, and the common Windows, macOS and browser
 *          ones, as published (read 2 Dec 2026), and which of them a key combination clashes with. The desktop app
 *          holds its keys from every app during a call, so a clash takes the key from the meeting. Settings → Hotkeys
 *          says so with it; ADR-0162 and ADR-0174 keep some clashing defaults on purpose (a test pins which).
 *          Read: Microsoft's "Keyboard shortcuts for Microsoft Teams" (Windows and Mac), Google's Meet shortcuts and
 *          screen-reader pages, Zoom's "Hot keys and keyboard shortcuts" (KB0067050), Microsoft's Windows list,
 *          Apple's "Mac keyboard shortcuts" and Chrome's list. Not readable: Meet's and Teams' in-app lists, so a
 *          key not here may still be used by a feature those pages leave out. Only combinations with Ctrl (⌘, ⌃ on a
 *          Mac) or Alt that a Paramount AI key could be are listed.
 * Used by: apps/web/src/features/settings/HotkeyList.tsx; apps/web/tests/unit/shared/meetingKeys.test.ts
 * Depends on: nothing (constants only)
 * Architecture: docs/decisions/ADR-0162-old-hotkeys-back-four-moved.md, ADR-0174 (ADR-0161: the lists)
 */

/** Whose shortcut it is. */
export type KeyOwner =
  'Microsoft Teams' | 'Google Meet' | 'Zoom' | 'Windows' | 'macOS' | 'Chrome and Edge';

/** A clash with another app's shortcut. */
export interface KeyClash {
  /** Whose shortcut it is. */
  owner: KeyOwner;
  /** What it does there. */
  use: string;
}

/** One owner's shortcuts: the keys (modifiers in any order) and what they do. */
type Uses = Readonly<Record<string, string>>;

/** Windows, per owner. */
const WINDOWS: Readonly<Partial<Record<KeyOwner, Uses>>> = {
  'Microsoft Teams': {
    'Ctrl+Enter': 'send the message (expanded box) or the meeting invitation',
    'Ctrl+=': 'zoom in',
    'Ctrl+-': 'zoom out',
    'Ctrl+0': 'reset the zoom',
    'Ctrl+Space': 'unmute while held',
    'Ctrl+.': 'show the shortcuts',
    'Ctrl+,': 'settings',
    'Ctrl+E': 'search',
    'Ctrl+N': 'new chat',
    'Ctrl+G': 'go to a chat',
    'Ctrl+O': 'open in a new window',
    'Ctrl+L': 'the chat list',
    'Ctrl+M': 'the message pane',
    'Ctrl+R': 'the message box',
    'Ctrl+J': 'the last read message, or join an event',
    'Ctrl+Shift+Space': 'go to the sharing toolbar',
    'Ctrl+Shift+Enter': 'reset the pane width',
    'Ctrl+Shift+M': 'mute',
    'Ctrl+Shift+O': 'turn the camera on or off',
    'Ctrl+Shift+K': 'raise the hand',
    'Ctrl+Shift+H': 'hang up',
    'Ctrl+Shift+E': 'open the share tray',
    'Ctrl+Shift+U': 'speaker sound',
    'Ctrl+Shift+L': 'announce raised hands',
    'Ctrl+Shift+Y': 'admit from the lobby',
    'Ctrl+Shift+A': 'accept the call or the screen share',
    'Ctrl+Shift+S': 'accept with audio',
    'Ctrl+Shift+D': 'decline',
    'Ctrl+Shift+F': 'filter',
    'Ctrl+Shift+X': 'expand the message box',
    'Ctrl+Shift+,': 'settings',
    'Ctrl+Alt+Enter': 'move to the pane divider',
    'Ctrl+Alt+R': 'react to the last message, or reply to all',
    'Ctrl+Alt+X': 'strikethrough',
    'Ctrl+Alt+K': 'mark all as read',
    'Ctrl+Alt+T': 'go to the notification',
    'Ctrl+Alt+A': 'channel conversations',
    'Ctrl+Alt+B': 'meeting chats',
    'Ctrl+Alt+C': 'all chats',
    'Ctrl+Alt+E': 'search',
    'Ctrl+Alt+F': 'forward the event',
    'Ctrl+Alt+L': 'Loop paragraph',
    'Ctrl+Alt+M': 'mentions',
    'Ctrl+Alt+P': 'paragraph style',
    'Ctrl+Alt+U': 'unread',
    'Ctrl+Alt+Z': 'clear the filters',
    'Ctrl+Alt+1': 'heading 1',
    'Ctrl+Alt+2': 'heading 2',
    'Ctrl+Alt+3': 'heading 3',
    'Ctrl+Alt+4': 'block quote',
    'Ctrl+Alt+5': 'insert code',
    'Ctrl+Alt+Left': 'the previous period (calendar)',
    'Ctrl+Alt+Right': 'the next period (calendar)',
    'Ctrl+Alt+Shift+R': 'report a problem',
    'Ctrl+Alt+Shift+Up': 'move the chat up',
    'Ctrl+Alt+Shift+Down': 'move the chat down',
    'Ctrl+Alt+Shift+B': 'code block',
    'Ctrl+Alt+Shift+C': 'inline code',
    'Ctrl+Alt+Shift+1': 'diagnostic logs',
    'Alt+Shift+Up': 'pan the shared content',
    'Alt+Shift+Down': 'pan the shared content',
    'Alt+Shift+Left': 'pan the shared content',
    'Alt+Shift+Right': 'pan the shared content',
  },
  'Google Meet': {
    'Ctrl+D': 'microphone',
    'Ctrl+E': 'camera',
    'Ctrl+/': 'show the shortcuts',
    'Ctrl+Alt+S': 'say who is speaking',
    'Ctrl+Alt+I': 'say the room’s information',
    'Ctrl+Alt+X': 'say the reactions',
    'Ctrl+Alt+T': 'start presenting',
    'Ctrl+Alt+K': 'more tiles',
    'Ctrl+Alt+J': 'fewer tiles',
    'Ctrl+Alt+C': 'chat',
    'Ctrl+Alt+P': 'people',
    'Ctrl+Alt+H': 'raise the hand',
    'Ctrl+Alt+M': 'make your own video small',
  },
  Zoom: {
    'Ctrl+=': 'bigger chat text',
    'Ctrl+-': 'smaller chat text',
    'Ctrl+2': 'read the active speaker’s name',
    'Ctrl+\\': 'keep the toolbar (web app)',
    'Ctrl+L': 'the chat list',
    'Ctrl+N': 'new chat',
    'Ctrl+W': 'close the chat',
    'Ctrl+F': 'search',
    'Ctrl+K': 'link',
    'Ctrl+Up': 'previous chat',
    'Ctrl+Down': 'next chat',
    'Ctrl+Shift+A': 'accept the call',
    'Ctrl+Shift+E': 'end the call',
    'Ctrl+Shift+D': 'decline the call',
    'Ctrl+Shift+M': 'mute the call',
    'Ctrl+Shift+H': 'hold the call',
    'Ctrl+Shift+T': 'transfer the call',
    'Ctrl+Shift+Y': 'reactions',
    'Ctrl+Shift+J': 'calendar',
    'Ctrl+Shift+8': 'bullets (chat)',
    'Ctrl+Alt+I': 'add a member',
    'Ctrl+Alt+Shift+H': 'show the floating controls',
    'Ctrl+Alt+Shift+D': 'network diagnostics',
  },
  Windows: {
    'Ctrl+Left': 'move by a word',
    'Ctrl+Right': 'move by a word',
    'Ctrl+Up': 'move by a paragraph',
    'Ctrl+Down': 'move by a paragraph',
    'Ctrl+Backspace': 'delete a word',
    'Ctrl+Home': 'go to the start',
    'Ctrl+End': 'go to the end',
    'Ctrl+Space': 'input method',
    'Ctrl+Escape': 'Start',
    'Ctrl+Shift+Left': 'select a word',
    'Ctrl+Shift+Right': 'select a word',
    'Ctrl+Shift+Up': 'select a paragraph',
    'Ctrl+Shift+Down': 'select a paragraph',
    'Ctrl+Shift+Home': 'select to the start',
    'Ctrl+Shift+End': 'select to the end',
    'Ctrl+Shift+Escape': 'Task Manager',
    'Ctrl+Alt+Delete': 'the security screen',
    'Ctrl+Alt+Tab': 'the open apps',
    'Ctrl+Alt+Left': 'pan the Magnifier',
    'Ctrl+Alt+Right': 'pan the Magnifier',
    'Alt+Tab': 'switch apps',
    'Alt+F4': 'close the app',
  },
  'Chrome and Edge': {
    'Ctrl+Enter': 'complete the address',
    'Ctrl+Shift+Enter': 'open the address in a new window',
    'Ctrl+=': 'zoom in',
    'Ctrl+-': 'zoom out',
    'Ctrl+0': 'reset the zoom',
    'Ctrl+\\': 'PDF view (Edge)',
    'Ctrl+[': 'PDF view (Edge)',
    'Ctrl+]': 'PDF view (Edge)',
    'Ctrl+Shift+Delete': 'delete browsing data',
    'Ctrl+Shift+.': 'next document (PDF)',
    'Alt+Left': 'back',
    'Alt+Right': 'forward',
  },
};

/** macOS, per owner. */
const MAC: Readonly<Partial<Record<KeyOwner, Uses>>> = {
  'Microsoft Teams': {
    'Cmd+Enter': 'send the message (expanded box)',
    'Cmd+=': 'zoom in',
    'Cmd+-': 'zoom out',
    'Control+0': 'reset the zoom',
    'Cmd+.': 'show the shortcuts',
    'Cmd+,': 'settings',
    'Cmd+E': 'search',
    'Cmd+N': 'new chat',
    'Cmd+G': 'go to a chat',
    'Cmd+[': 'back',
    'Cmd+]': 'forward',
    'Cmd+Shift+Space': 'go to the sharing toolbar',
    'Cmd+Shift+Enter': 'reset the pane width',
    'Cmd+Shift+M': 'mute',
    'Cmd+Shift+O': 'turn the camera on or off',
    'Cmd+Shift+K': 'raise the hand',
    'Cmd+Shift+H': 'hang up',
    'Cmd+Shift+E': 'open the share tray',
    'Cmd+Shift+L': 'announce raised hands',
    'Cmd+Shift+A': 'accept the call, or live captions',
    'Cmd+Shift+Y': 'admit from the lobby',
    'Cmd+Shift+0': 'invite attendees',
    'Cmd+Shift+,': 'settings',
    'Cmd+Option+Enter': 'move to the pane divider',
    'Cmd+Option+S': 'start an audio call',
    'Cmd+Option+R': 'react to the last message',
    'Cmd+Option+K': 'mark all as read (web)',
    'Cmd+Option+Y': 'mentions (web)',
    'Cmd+Option+=': 'zoom the shared content in',
    'Cmd+Option+-': 'zoom the shared content out',
    'Cmd+Option+0': 'reset the shared content’s zoom',
    'Cmd+Option+Up': 'pan the shared content',
    'Cmd+Option+Down': 'pan the shared content',
    'Cmd+Option+Left': 'pan the shared content',
    'Cmd+Option+Right': 'pan the shared content',
    'Cmd+Option+A': 'channels',
    'Cmd+Option+B': 'meeting chats',
    'Cmd+Option+C': 'chats',
    'Cmd+Option+E': 'search, or the video recorder',
    'Cmd+Option+H': 'missed calls',
    'Cmd+Option+J': 'mark all as read',
    'Cmd+Option+L': 'Loop paragraph',
    'Cmd+Option+M': 'mentions',
    'Cmd+Option+O': 'attach a file',
    'Cmd+Option+P': 'paragraph style',
    'Cmd+Option+U': 'unread',
    'Cmd+Option+Z': 'clear the filters',
    'Cmd+Option+1': 'heading 1',
    'Cmd+Option+2': 'heading 2',
    'Cmd+Option+3': 'heading 3',
    'Cmd+Option+4': 'insert code',
    'Cmd+Option+Shift+R': 'report a problem',
    'Cmd+Option+Shift+B': 'code block',
    'Cmd+Option+Shift+C': 'inline code',
    'Cmd+Option+Shift+N': 'schedule a meeting',
    'Cmd+Option+Shift+1': 'diagnostic logs',
  },
  'Google Meet': {
    'Cmd+D': 'microphone',
    'Cmd+E': 'camera',
    'Cmd+[': 'leave the meeting (Back)',
    'Cmd+Left': 'leave the meeting (Back)',
    'Control+Cmd+S': 'say who is speaking',
    'Control+Cmd+X': 'say the reactions',
    'Control+Cmd+T': 'start presenting',
    'Control+Cmd+K': 'more tiles',
    'Control+Cmd+J': 'fewer tiles',
    'Control+Cmd+C': 'chat',
    'Control+Cmd+P': 'people',
    'Control+Cmd+H': 'raise the hand',
    'Control+Cmd+M': 'make your own video small',
  },
  Zoom: {
    'Cmd+=': 'bigger chat text',
    'Cmd+-': 'smaller chat text',
    'Cmd+0': 'reset the chat text size',
    'Cmd+Shift+A': 'mute',
    'Cmd+Shift+V': 'camera',
    'Cmd+Shift+S': 'share the screen',
    'Cmd+Shift+H': 'chat',
    'Cmd+Shift+R': 'record on this computer',
    'Cmd+Shift+C': 'record in the cloud',
    'Cmd+Shift+P': 'pause the recording',
    'Cmd+Shift+W': 'switch the view',
    'Cmd+Shift+8': 'bullets (chat)',
    'Cmd+Option+I': 'add a member',
    'Cmd+Option+0': 'collapse all',
    'Cmd+Option+4': 'reaction',
    'Cmd+Option+5': 'reaction',
    'Cmd+Option+6': 'reaction',
    'Cmd+Option+7': 'reaction',
    'Cmd+Option+8': 'reaction',
    'Cmd+Option+9': 'reaction',
    'Cmd+Option+Shift+D': 'health check',
    'Control+Option+Cmd+H': 'show the floating controls',
    'Option+Y': 'raise the hand',
  },
  macOS: {
    'Cmd+Left': 'go to the line’s start',
    'Cmd+Right': 'go to the line’s end',
    'Cmd+Up': 'go to the start',
    'Cmd+Down': 'go to the end',
    'Cmd+Backspace': 'Move to Trash, or delete to the line’s start',
    'Cmd+Space': 'Spotlight',
    'Cmd+`': 'the next window',
    'Cmd+;': 'spelling',
    'Cmd+/': 'status bar (Finder)',
    'Cmd+Shift+Left': 'select to the line’s start',
    'Cmd+Shift+Right': 'select to the line’s end',
    'Cmd+Shift+Up': 'select to the start',
    'Cmd+Shift+Down': 'select to the end',
    'Cmd+Shift+Backspace': 'Empty Trash',
    'Cmd+Shift+Space': 'Siri',
    'Cmd+Shift+3': 'screenshot',
    'Cmd+Shift+4': 'screenshot',
    'Cmd+Shift+5': 'screenshot',
    'Cmd+Shift+/': 'the Help menu',
    'Cmd+Shift+;': 'spelling',
    'Cmd+Shift+[': 'align left',
    'Cmd+Shift+]': 'align right',
    'Cmd+Option+Escape': 'Force Quit',
    'Cmd+Option+Space': 'search in Finder',
    'Cmd+Option+D': 'the Dock',
    'Cmd+Option+H': 'hide the other apps',
    'Cmd+Option+M': 'minimise all windows',
    'Cmd+Option+W': 'close all windows',
    'Cmd+Option+Y': 'slideshow (Finder)',
    'Cmd+Option+S': 'the sidebar (Finder)',
    'Cmd+Option+T': 'the toolbar (Finder)',
    'Cmd+Option+V': 'move (Finder)',
    'Cmd+Option+N': 'new smart folder (Finder)',
    'Cmd+Option+P': 'the path bar (Finder)',
    'Cmd+Option+L': 'Downloads (Finder)',
    'Cmd+Option+`': 'the next window drawer',
    'Cmd+Option+=': 'screen zoom',
    'Cmd+Option+-': 'screen zoom',
    'Cmd+Option+8': 'screen zoom',
    'Cmd+Option+Shift+Q': 'log out now',
    'Cmd+Option+Shift+V': 'paste and match the style',
    'Cmd+Option+Shift+Backspace': 'empty the Trash without asking',
    'Control+Left': 'the space on the left',
    'Control+Right': 'the space on the right',
    'Control+Up': 'Mission Control',
    'Control+Down': 'the app’s windows',
    'Control+Space': 'input source',
  },
  'Chrome and Edge': {
    'Cmd+Enter': 'open the address in a new tab',
    'Cmd+=': 'zoom in',
    'Cmd+-': 'zoom out',
    'Cmd+0': 'reset the zoom',
    'Cmd+Left': 'back',
    'Cmd+Right': 'forward',
    'Cmd+[': 'back',
    'Cmd+]': 'forward',
    'Cmd+Shift+Backspace': 'delete browsing data',
    'Cmd+Option+Left': 'the previous tab',
    'Cmd+Option+Right': 'the next tab',
    'Cmd+Option+Up': 'the toolbars',
    'Cmd+Option+Down': 'the toolbars',
    'Cmd+Option+B': 'bookmarks',
    'Cmd+Option+I': 'developer tools',
    'Cmd+Option+J': 'the console',
    'Cmd+Option+U': 'the page’s source',
    'Cmd+Option+N': 'split view',
    'Cmd+Option+Shift+A': 'the side panel',
    'Cmd+Option+Shift+I': 'report a problem',
  },
};

/** The order owners are named in: the meeting apps first. */
const OWNERS: readonly KeyOwner[] = [
  'Microsoft Teams',
  'Google Meet',
  'Zoom',
  'Windows',
  'macOS',
  'Chrome and Edge',
];

/** The meeting apps (the clashes Settings warns about). */
export const MEETING_APPS: readonly KeyOwner[] = ['Microsoft Teams', 'Google Meet', 'Zoom'];

/** Key names an Electron accelerator and this table write differently. */
const SAME_KEY: Readonly<Record<string, string>> = {
  command: 'cmd',
  option: 'alt',
  return: 'enter',
  delete: 'delete',
  esc: 'escape',
};

/**
 * A combination in one form for comparing: names lower-case, modifiers in any order, "CommandOrControl" read for the
 * computer.
 *
 * @param keys An accelerator or a combination of this table.
 * @param mac  True on macOS.
 * @returns The sorted names joined with a space.
 */
function pressed(keys: string, mac: boolean): string {
  return keys
    .split('+')
    .map((part) => {
      const name = part.toLowerCase();
      if (name === 'commandorcontrol') return mac ? 'cmd' : 'ctrl';
      if (name === 'control') return mac ? 'control' : 'ctrl';
      return SAME_KEY[name] ?? name;
    })
    .sort()
    .join(' ');
}

/** The tables by pressed keys, built once per computer. */
const index: Partial<Record<'windows' | 'mac', Map<string, KeyClash[]>>> = {};

/**
 * One computer's shortcuts by the keys pressed.
 *
 * @param mac True on macOS.
 * @returns The clashes for each combination, meeting apps first.
 */
function clashIndex(mac: boolean): Map<string, KeyClash[]> {
  const known = index[mac ? 'mac' : 'windows'];
  if (known) return known;
  const table = mac ? MAC : WINDOWS;
  const map = new Map<string, KeyClash[]>();
  for (const owner of OWNERS) {
    for (const [keys, use] of Object.entries(table[owner] ?? {})) {
      const at = pressed(keys, mac);
      map.set(at, [...(map.get(at) ?? []), { owner, use }]);
    }
  }
  index[mac ? 'mac' : 'windows'] = map;
  return map;
}

/**
 * Whose published shortcut a key combination also is.
 *
 * @param accelerator An Electron accelerator ("CommandOrControl+Alt+X").
 * @param mac         True on macOS.
 * @returns The clashes, meeting apps first (empty for none known).
 * Called from: meetingClashWarning(); tests
 */
export function keyClashes(accelerator: string, mac: boolean): KeyClash[] {
  return clashIndex(mac).get(pressed(accelerator, mac)) ?? [];
}

/**
 * What Settings → Hotkeys says under keys that Teams, Meet or Zoom also use: a warning for keys that are not the
 * defaults (an older app's, or ones a user picked), a plain note for a default kept on purpose (ADR-0162).
 *
 * @param accelerators The row's key combinations.
 * @param mac          True on macOS.
 * @param isDefault    True when they are today's defaults.
 * @returns The words, or null when no meeting app uses any of them.
 * Called from: HotkeyList.tsx; tests
 */
export function meetingClashWarning(
  accelerators: readonly string[],
  mac: boolean,
  isDefault = false,
): string | null {
  const uses = new Map<KeyOwner, string[]>();
  for (const accelerator of accelerators) {
    for (const { owner, use } of keyClashes(accelerator, mac)) {
      if (!MEETING_APPS.includes(owner)) continue;
      const list = uses.get(owner) ?? [];
      if (!list.includes(use)) uses.set(owner, [...list, use]);
    }
  }
  if (uses.size === 0) return null;
  const words = [...uses].map(([owner, list]) => `${owner} (${list.join('; ')})`).join(', ');
  return `${isDefault ? 'Also used by' : 'Clashes with'} ${words}. During a call the key goes to Paramount AI instead.`;
}
