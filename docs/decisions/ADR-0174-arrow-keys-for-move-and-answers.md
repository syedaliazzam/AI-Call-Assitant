# ADR-0174: Arrow keys for moving the overlay and for previous / next answer

- **Status:** Accepted (3 Dec 2026, the developer's brief)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (hotkeys) (version 4.89.0)
- **Supersedes / superseded by:** updates ADR-0162 for two actions; everything else in ADR-0162 stays.

## Context

ADR-0162 left moving the overlay on Ctrl+Alt+Home / End / Page Up / Page Down and previous / next answer on Ctrl+Alt+, / . The developer wants both on arrow keys.

## Decision

| Action | Windows | Mac | Was (ADR-0162) |
|---|---|---|---|
| Move the overlay | Ctrl+Shift+← → ↑ ↓ | ⌘ ⇧ ← → ↑ ↓ | Ctrl+Alt (⌘ ⌥) + Home / End / Page Up / Page Down |
| Previous / next answer | Ctrl+Alt+← / → | ⌘ ⌥ ← / → | Ctrl+Alt (⌘ ⌥) + , / . |

Every other key is as in ADR-0162: Nudge stays Ctrl+Alt+Shift+arrows (⌘ ⌥ ⇧).

### Clashes, accepted

- **Ctrl+Shift+arrows / ⌘ ⇧ arrows** select text (by word, line or paragraph) in every app. During a call that is lost. The developer accepts it.
- **Ctrl+Alt+← / → on Windows:** some graphics drivers rotate the screen with Ctrl+Alt+arrows (Dell's and Intel's pages: older Intel drivers, or switched on again in Intel Graphics Command Center, where it may also be set to Ctrl+Shift+arrows). Windows' Magnifier pans with them. Teams' calendar uses them for the previous / next period.
- **⌘ ⌥ ← / → on a Mac:** Chrome and Edge switch tabs; Teams pans shared content. The desktop app takes the keys during a call. In a browser on a Mac the browser may keep its tab keys from the page, so the tab may switch instead.

Nothing else changed because of them. Both rows in Settings → Hotkeys carry a short note (`HotkeyRow.note`).

### Migration, notice and Settings

- `migrateHotkey()` also moves a key on ADR-0162's default (`HOTKEYS_0162`); one the user chose is kept. The app has no way to change a key, so everyone moves when their app updates.
- The one-time notice shows again (a new mark), with only these two actions, against ADR-0162's keys. In the desktop app only once it holds the new keys.
- Settings' "Changed / Was" shows, for each row, the last different keys: ADR-0162's for these two; Clear answers and zoom keep theirs (from before ADR-0161).
- The page reads the arrows for previous / next itself (`keymap.ts`: the browser's `ArrowLeft` is the accelerator's `Left`).

## Consequences

- Windows 1.7.12 and Mac 1.8.8 hold the new keys; older apps keep theirs until they update, and their windows show those.
- Windows does not tell an app that a driver reacts to a key some other way than by holding it, so a screen rotation may not show as "In use by another app".

## Alternatives considered

- **Other modifiers for previous / next.** Not asked for; ADR-0162's keys are the ones being replaced.

## Validation

- Unit: `hotkeys.test.ts`, `meetingKeys.test.ts`, `heldKeys.test.ts`, `keymap.test.ts`, `desktop.test.ts`, `HotkeyList*.test.*`, `HotkeysMovedNotice.test.tsx`; `apps/desktop`: `hotkeys.test.ts`.
- Not checked: the keys in Teams, Meet and Zoom, on a real Mac, and beside a driver that rotates the screen.
