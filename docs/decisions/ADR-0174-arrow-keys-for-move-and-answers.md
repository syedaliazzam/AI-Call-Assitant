# ADR-0174: Arrow keys for moving the overlay and for previous / next answer

- **Status:** Accepted (3 Dec 2026, the developer's brief)
- **Date:** 2026-12-03
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (hotkeys) (version 4.89.0)
- **Supersedes / superseded by:** updated 4 Dec 2026 for answer navigation and clear keys; everything else stays.

## Context

ADR-0162 left moving the overlay on Ctrl+Alt+Home / End / Page Up / Page Down and previous / next answer on Ctrl+Alt+, / . The developer wants both on arrow keys.

## Decision

| Action | Windows | Mac | Was (ADR-0162) |
|---|---|---|---|
| Move the overlay | Ctrl+Shift+← → ↑ ↓ | ⌘ ⇧ ← → ↑ ↓ | Ctrl+Alt (⌘ ⌥) + Home / End / Page Up / Page Down |
| Previous / next answer | Ctrl+← / → | ⌘ ← / → | Ctrl+Alt / ⌘⌥ + ← / → |
| Clear answers | Ctrl+Backspace | ⌘⌫ | Ctrl+Alt+Backspace / ⌘⌥⌫ |
| Clear transcript | Ctrl+Shift+Backspace | ⌘⇧⌫ | Ctrl+Alt+Shift+Backspace / ⌘⌥⇧⌫ |

Every other key is as in ADR-0162: Nudge stays Ctrl+Alt+Shift+arrows (⌘ ⌥ ⇧).

### Conflict handling

- **Ctrl+Shift+arrows / ⌘ ⇧ arrows** select text (by word, line or paragraph) in every app. During a call that is lost. The developer accepts it.
- Ctrl+arrows and Ctrl+Backspace are word navigation/deletion on Windows; ⌘+arrows and ⌘⌫ are line navigation/deletion on macOS; ⌘⇧⌫ opens Chrome's Clear browsing data.
- Electron global shortcuts suppress those meanings in Chrome, Zoom chat, Notepad and Notes while registered. The desktop shell therefore holds these four accelerators only while a live session is running and the full/script overlay is visible. It releases them when the overlay is hidden, collapsed, or reduced to the green icon, and at End. This preserves the requested cross-app operation while the working overlay is visible and restores normal editing at every other time.
- The former Ctrl+Alt / ⌘⌥ forms remain registered as silent fallbacks under the same scope for one release. They are not shown in Settings.

Nothing else changed because of them. Both rows in Settings → Hotkeys carry a short note (`HotkeyRow.note`).

### Migration, notice and Settings

- `migrateHotkey()` also moves a key on ADR-0162's default (`HOTKEYS_0162`); one the user chose is kept. The app has no way to change a key, so everyone moves when their app updates.
- The one-time notice shows again (a new mark), with previous/next and Clear answers against the immediately preceding release's keys. Clear transcript is named but not presented as changed because its primary was already the requested direct form.
- Settings' "Changed / Was" shows the immediately preceding release's keys for previous/next and Clear answers; user-chosen values remain untouched.
- The page reads the arrows for previous / next itself (`keymap.ts`: the browser's `ArrowLeft` is the accelerator's `Left`).

## Consequences

- Windows 1.7.13 and Mac 1.8.9 hold the new keys; older apps keep theirs until they update, and their windows show those.
- Windows does not tell an app that a driver reacts to a key some other way than by holding it, so a screen rotation may not show as "In use by another app".

## Alternatives considered

- **Other modifiers for previous / next.** Not asked for; ADR-0162's keys are the ones being replaced.

## Validation

- Targeted unit checks: shared hotkeys, held keys, page key mapping, Settings/notice and desktop registration/scoping.
- Static conflict result: Electron global registration suppresses these accelerators in other apps, so registration is scoped as above. A physical Chrome, Zoom chat, Notepad and Notes pass remains a release smoke check on their respective operating systems.
