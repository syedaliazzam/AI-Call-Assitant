# ADR-0162: The old shortcuts are back, except four groups that took common typing and zoom keys

- **Status:** Accepted (2 Dec 2026, the developer's brief: "Go back to the old hotkeys, except real clashes")
- **Date:** 2026-12-02
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (hotkeys), §5 (Settings) (version 4.85.0)
- **Supersedes / superseded by:** updated by ADR-0174 (move the overlay, previous / next answer). Replaces ADR-0161's key choices (its clash lists, migration rule and page key reading stay). Restores the keys of ADR-0082, ADR-0123, ADR-0127 and ADR-0139 for everything else; ADR-0095's and ADR-0082's for the moved four are gone.

## Context

ADR-0161 (Windows 1.7.9, Mac 1.8.5) moved almost every default, because Teams, Meet, Zoom or the system publishes them. That went too far: people know the old keys, and most of those clashes do not matter in a call. Four groups do: they take keys people use in every text box, the chats of Teams, Meet and Zoom included, or the zoom of the meeting itself.

## Decision

### The final defaults

A Mac uses the same keys with ⌘ for Ctrl and ⌥ for Alt (ADR-0139).

| Action | Windows | Mac | Compared with before ADR-0161 |
|---|---|---|---|
| Answer | Ctrl+Enter | ⌘ ↵ | same |
| Answer your own question | Ctrl+Shift+Space | ⌘ ⇧ Space | same |
| Previous / next answer | Ctrl+Alt+, / . | ⌘ ⌥ , / . | **moved** (was Ctrl+← / →) |
| Clear answers | Ctrl+Alt+Backspace | ⌘ ⌥ ⌫ | **moved** (was Ctrl+Backspace) |
| Open Ask AI | Ctrl+Alt+K | ⌘ ⌥ K | same |
| Show or hide the overlay | Ctrl+Alt+Y | ⌘ ⌥ Y | same |
| Zoom in / out / reset | Ctrl+Alt+] / [ / ; | ⌘ ⌥ ] / [ / ; | **moved** (was Ctrl+= / - / 0) |
| Script bar | Ctrl+Alt+S | ⌘ ⌥ S | same |
| Move the overlay | Ctrl+Alt+Home / End / Page Up / Page Down | ⌘ ⌥ Home / End / Page Up / Page Down | **moved** (was Ctrl+Shift+arrows) |
| Nudge the overlay | Ctrl+Alt+Shift+arrows | ⌘ ⌥ ⇧ arrows | same |
| Screenshot | Ctrl+Shift+Enter | ⌘ ⇧ ↵ | same |
| Screenshot and voice question | Ctrl+Alt+Enter | ⌘ ⌥ ↵ | same |
| Cancel a voice question | Esc | Esc | same |
| Click-through | Ctrl+Alt+X | ⌘ ⌥ X | same |
| Transcript (our bars only) | Ctrl+Alt+T | ⌘ ⌥ T | same |
| Clear transcript | Ctrl+Shift+Backspace | ⌘ ⇧ ⌫ | same |
| Record | Ctrl+Alt+R | ⌘ ⌥ R | same |

### Why the four moved

Checked against the lists read on 2 Dec 2026 (Microsoft Teams, Google Meet, Zoom KB0067050, "Keyboard shortcuts in Windows", Apple's "Mac keyboard shortcuts", Chrome and Edge). All four are real:

1. **Ctrl+← / → (⌘ ← / →):** move the cursor by a word on Windows; to the line's start or end on a Mac. ⌘ ← is also Chrome's Back, which can leave a Meet call.
2. **Ctrl+Backspace (⌘ ⌫):** delete a word on Windows; delete to the line's start, or Move to Trash, on a Mac.
3. **Ctrl+Shift+arrows (⌘ ⇧ arrows):** select text in every text box on both.
4. **Ctrl+= / - / 0 (⌘):** Teams zoom (Teams lists reset as Ctrl+0 on Windows, Control+0 on a Mac), Zoom's chat text size (= and -; on a Mac 0 too), and the zoom of Chrome and Edge, where Meet runs.

The new keys of the four are in none of those lists, on either system. Windows' Magnifier is the only other user near them (Ctrl+Alt+- and arrows), and not of these.

### Kept on purpose

- **Answer stays Ctrl+Enter / ⌘ ↵ although Teams' chat uses it for Send** (and Teams' meeting form; Chrome's address bar): an accepted choice of the developer's. During a call it answers.
- The other old keys that share a published shortcut are kept too: Ctrl+Shift+Space (Teams: go to the sharing toolbar), Ctrl+Shift+Enter and Ctrl+Alt+Enter (Teams panes), Ctrl+Alt+S (Meet: say who speaks; Mac: Teams starts an audio call), Ctrl+Alt+X (Teams strikethrough; Meet says the reactions), Ctrl+Alt+R (Teams react), Ctrl+Alt+K (Teams mark as read; Meet more tiles), Ctrl+Alt+Shift+↑ ↓ (Teams moves a chat), ⌘ ⌥ Y (Teams on the web: mentions; Finder), ⌘ ⇧ ⌫ (Chrome: delete browsing data; Finder: Empty Trash). A unit test pins which share a meeting app's key.

### Migration, notice and Settings

- **Migration** (`migrateHotkey()`): a key on ADR-0161's default, or on the one before it, moves to the final one; any other is kept. The app still has no way to change a key, so in practice everyone moves when their app updates.
- **Notice** (`HotkeysMovedNotice.tsx`, a new once-only mark, so people who saw ADR-0161's see it): only the four changes, against the keys people know, with a link to Settings → Hotkeys. In the desktop app only once it holds the final keys.
- **Settings → Hotkeys** (and Help) lists every hotkey on every platform, Record and Escape too. The rows' keys are written from the same table the app registers (`hotkeyRows()` from `hotkeyAccelerator()`); in the desktop app from what it reports holding (ADR-0128). The four rows say **Changed** with "Was Ctrl+← / →". A key Teams, Meet or Zoom also use says so: a plain note for a default kept on purpose, a warning for any other key (an older app's).

## Consequences

- People get back the keys they know. Four groups stay new.
- Until an app updates it keeps the keys it came with (1.7.9 / 1.8.5: ADR-0161's), and its windows show those. The browser cannot ask the app, so Settings there says so.
- On keyboards where Ctrl+Alt is AltGr, `[`, `]`, `;` and some letters type characters; during a call those keys go to Paramount AI (Settings says when another app holds a key).

## Alternatives considered

- **Keep ADR-0161.** Rejected by the brief.
- **Restore everything.** Leaves typing in a meeting's chat broken during a call (word moves, deletes, selections) and the meeting's zoom taken.

## Validation

- Unit: `hotkeys.test.ts` (the final table on both systems; only four groups differ; the accepted clashes pinned; Settings' rows equal the registered keys; the four marked), `meetingKeys.test.ts` (migration from ADR-0161's keys and from the earlier ones; the notice's content; note and warning), `heldKeys.test.ts` (1.7.9's and older apps' keys still shown), `keymap.test.ts`, `HotkeyList*.test.*`, `HotkeysMovedNotice.test.tsx`; `apps/desktop`: `hotkeys.test.ts`.
- `live.spec.ts`: the two tests outdated since ADR-0155 (⋮ menu rows) and ADR-0156 (no Tip) match the app again.
- Not checked: the keys pressed inside Teams, Meet and Zoom.
