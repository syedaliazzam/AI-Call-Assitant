# ADR-0161: Default shortcuts that Teams, Meet, Zoom, Windows and macOS do not use

- **Status:** Accepted (2 Dec 2026, the developer's brief: "Fix 2: Windows shortcut keys clash with Teams / Meet")
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (hotkeys), §5 (Settings) (version 4.84.0)
- **Supersedes / superseded by:** **key choices replaced by ADR-0162 (2 Dec 2026)**: most of the old keys are back. Replaced the keys of ADR-0082, ADR-0095, ADR-0123, ADR-0127 and ADR-0139 (their actions are unchanged). Keeps ADR-0128 (one source), ADR-0139 (a Mac: the same keys with ⌘; none held outside a call) and ADR-0149 (taken keys tried again every 10 s).

## Context

The desktop app holds its keys from every app during a call. Read on 2 Dec 2026: Microsoft's Teams shortcuts (Windows and Mac), Google's Meet shortcut and screen-reader pages, Zoom's hot-key list (KB0067050), Microsoft's Windows list, Apple's "Mac keyboard shortcuts", and Chrome's and Edge's lists. Not readable: the in-app lists of Meet and Teams. Nothing was tested inside those apps.

The earlier defaults and their clashes (a Mac: ⌘ for Ctrl, ⌥ for Alt):

| Action | Earlier key | Windows clash | Mac clash | New key |
|---|---|---|---|---|
| Answer | Ctrl+Enter | Teams: send | Teams: send | **Ctrl+'** |
| Answer your own question | Ctrl+Shift+Space | Teams: sharing toolbar | Teams: sharing toolbar; Siri | **Ctrl+Shift+'** |
| Screenshot | Ctrl+Shift+Enter | Teams: pane width | Teams: pane width | **Ctrl+Alt+G** |
| Screenshot and voice question | Ctrl+Alt+Enter | Teams: pane divider | Teams: pane divider | **Ctrl+Alt+'** |
| Previous / next answer | Ctrl+← / → | text: by word | Chrome Back (leaves a Meet call); line start / end | **Ctrl+Alt+, / .** |
| Clear answers | Ctrl+Backspace | text: delete a word | Move to Trash | **Ctrl+Alt+Backspace** |
| Clear transcript | Ctrl+Shift+Backspace | none | Empty Trash; Chrome: delete browsing data | **Ctrl+Alt+Shift+W** |
| Zoom in / out / reset | Ctrl+= / - / 0 | Teams, Zoom, Chrome zoom | Teams, Zoom, Chrome zoom | **Ctrl+Alt+] / [ / ;** |
| Show or hide the overlay | Ctrl+Alt+Y | none | Teams web: mentions; Finder | **Ctrl+Alt+/** |
| Script bar | Ctrl+Alt+S | Meet: say who speaks | Teams: start a call; Finder | **Ctrl+Alt+Shift+S** |
| Click-through | Ctrl+Alt+X | Teams: strikethrough; Meet | none | **Ctrl+Alt+Shift+X** |
| Record | Ctrl+Alt+R | Teams: react | Teams: react | **Ctrl+Alt+Shift+E** |
| Ask AI | Ctrl+Alt+K | Teams: mark read; Meet: more tiles | Teams web: mark read | **Ctrl+Alt+Shift+K** |
| Move the overlay | Ctrl+Shift+arrows | text: select | text: select | **Ctrl+Alt+Home / End / Page Up / Page Down** |
| Nudge the overlay | Ctrl+Alt+Shift+arrows | Teams: move the chat (↑ ↓) | none | **Ctrl+Alt+Shift+Home / End / Page Up / Page Down** |
| Transcript (our bars only) | Ctrl+Alt+T | never held | never held | unchanged |
| Cancel a voice question | Esc | held only while it listens | same | unchanged |

## Decision

1. **New defaults** (the last column), one table for both systems (`DEFAULT_GLOBAL_HOTKEYS`, `MAC_GLOBAL_HOTKEYS`). None is in the published lists above, on either system; a unit test checks it against `packages/shared/src/meetingKeys.ts`. The ' key is beside Enter (its left neighbour on a US keyboard). On most laptops Home, End, Page Up and Page Down are Fn with the arrow keys.
2. **The page reads the same table** (`platform/keymap.ts`), punctuation by its place on the keyboard, as the global shortcuts are.
3. **Migration** (`migrateHotkey()`, `HOTKEYS_BEFORE_0161`): a key still on an earlier default moves to the new one; any other key is kept. **There is no way to change a key in the app today**, so nobody has a custom key: every user moves when their app updates. The rule keeps a custom key if that is added later.
4. **One-time notice** (`HotkeysMovedNotice.tsx`): in the desktop app's small window, and on the browser dashboard, with every old and new key; only for people with a session from before 2 Dec 2026, and in the desktop app only once it holds the new keys. In the window, never a system notification (ADR-0131).
5. **Clash warning** in Settings → Hotkeys (`meetingClashWarning()`): a row whose keys Teams, Meet or Zoom also use says which and for what. Today it shows only for keys an older app still holds; it takes any key, so it would warn for a picked one. The Mac notes (`MAC_SYSTEM_CLASHES`) are gone: no Mac key shares one any more.
6. **Older apps** keep their earlier keys until they update; every screen in them shows those (ADR-0128; a group row now takes its last keys from the report too). In a browser, Settings says so.

## Consequences

- Everyone relearns the keys, Answer above all. That is the cost of the brief's "change any clashing defaults"; Ctrl+Enter's clash (Teams' send) is the mildest, so it is the first to give back if the team asks.
- **AltGr keyboards:** where Ctrl+Alt is AltGr, some punctuation types a character (for example Spanish `[ ]` and `'`, German `[`); during a call such a key goes to Paramount AI. US keyboards have no AltGr. Ctrl+', Ctrl+Shift+', Ctrl+Alt+Backspace and the Home / End keys type nothing anywhere.
- **Zoom on Windows** has a bare Ctrl+Alt+Shift (focus the meeting controls). Zoom does not say whether it fires when another key follows; five rare keys and the nudge include those three. Not tested.
- In a browser call the same keys work while the Paramount AI tab has the keyboard.

## Alternatives considered

- **Change only the Windows keys that Teams or Meet use.** Leaves Ctrl+Backspace, Ctrl+← and the like taken from typing, and ⌘← taking a Meet tab back on a Mac. The brief asks for every clash.
- **Keep Ctrl+Enter.** Simplest for users, but Teams publishes it as Send.
- **Build key customisation now.** Not asked for; a larger change (storage, bridge, recording keys).

## Validation

- Unit: `meetingKeys.test.ts` (clash warning; migration: custom keys kept and defaults moved), `hotkeys.test.ts` (the table; no default clashes on either system), `heldKeys.test.ts` (every released app's keys still shown), `keymap.test.ts`, `HotkeyList*.test.*`, `HotkeysMovedNotice.test.tsx`; `apps/desktop`: `hotkeys.test.ts` (registration, release, retry of taken keys).
- On this Windows 11 PC, 2 Dec 2026: Electron registered 24 of 24 new combinations (registered for a moment and released).
- Not checked: pressing them inside Teams, Meet and Zoom, and on a Mac (the developer's live checklist).
