# ADR-0139: Mac hotkeys with Command (⌘), no key held outside a call, and a grouped Hotkeys page

- **Status:** Accepted (29 Nov 2026, the developer's brief: "Mac hotkeys: switch from Control (⌃) back to Command (⌘), like Parakeet, and improve the Hotkeys page in Settings")
- **Date:** 2026-11-29
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §7.3 (hotkeys), §5 (Settings, Help) (version 4.72.0)
- **Supersedes / superseded by:** replaces ADR-0110's amendment of 27 Nov 2026 (Mac 1.8.1: Control for Ctrl) for the Mac keys; extends ADR-0128 (one source for every screen) and ADR-0030 (Ask AI's key, on a Mac only). Windows is unchanged.

## Context

Since Mac 1.8.1 (ADR-0110 amended 27 Nov 2026), a Mac uses every Windows key with Control (⌃) for Ctrl. The developer wants Command (⌘), as ParakeetAI uses on a Mac. ⌘ is the key Mac users reach for, and ⌃← / ⌃→ never worked by default anyway, because Mission Control takes them.

The brief also asks for three things:
- global keys held only while a call runs;
- a clearer Settings → Hotkeys page;
- older apps keep showing the keys they really hold.

**What the app did before this change (checked 29 Nov 2026, `main` @ `81bc7c1`):**
- Every call key is registered only while the call's live view is mounted. `LiveAnswers.tsx` calls `onHotkey()`, which calls `setHotkeysEnabled(true)`. Unmounting calls `setHotkeysEnabled(false)`.
- The shell also releases the keys when:
  - the call window closes or navigates (`main.ts`: `closed` and `did-navigate` call `hotkeys.disable()`);
  - the app quits (`releaseAll()`).
- Escape is held only while a voice question listens.
- Settings' check outside a call registers each key for a moment and releases it straight away.
- **The one exception:** Ask AI's key (Ctrl+Alt+K; ⌃⌥K on Mac 1.8.1 / 1.8.2) was held for the whole time the app ran (ADR-0030, `enableAskKite()` in `installHotkeys()`), on both systems.

## Decision

1. **⌘ for Ctrl on a Mac.** `macKeys()` writes a Windows key with `Command` (not `Control`, not `CommandOrControl`):
   - Ctrl → ⌘, Ctrl+Alt → ⌘⌥, Ctrl+Shift → ⌘⇧;
   - the same letters and keys as Windows. Windows keys are unchanged.
   - `MAC_GLOBAL_HOTKEYS`, `hotkeyAccelerator(…, true)` and `hotkeyRows(true)` follow. So do the key-caps, tooltips, notices, Settings and Help, which already read the one table (ADR-0128).
   - The page reads ⌘ on a Mac (`platform/keymap.ts`: ⌘ stands where Ctrl stands on Windows; ⌃ with ⌘ is no shortcut). Option still changes the typed letter, so ⌘⌥ letters are read by the key's place.
2. **No key held outside a call on a Mac.** Mac 1.8.3 holds Ask AI's key (⌘⌥K) only during a call, like the rest:
   - `askKiteHeldOutsideCalls(mac)`;
   - `installHotkeys({ askKiteDuringCallOnly })`;
   - `createHotkeys(…, askKiteWithCall)`: `enable()` registers it with the call's keys, and `disable()` releases it.

   Outside a call, ⌘⌥K still opens Ask AI while a Paramount AI window has the keyboard (the page's own listener).

   **Windows keeps Ctrl+Alt+K for as long as the app runs.** The brief keeps Windows exactly as it is, and that key edits nothing in other apps.
3. **Older apps.** A Mac 1.8.1 / 1.8.2 app reports `Control+…` keys, which now differ from the table's `Command+…`. So its own windows keep showing ⌃ (`heldAccelerator()`, `heldRowKeys()`: unchanged code, new tests) until it updates. Settings and Help open in the system browser, which cannot ask the app (ADR-0128 "Consequences"). There, the Mac set carries a line: "Mac desktop app 1.8.2 or earlier uses ⌃ (Control) in place of ⌘ until it updates itself."
4. **Settings → Hotkeys, regrouped** (`HotkeyList.tsx`; Help shows the same list):
   - **Groups by purpose, most used first:** Answers, Chat, Overlay & window, Screenshots, Click-through, Transcript, and Recording (only where recording exists). The developer's order was used, with Recording added at the end. Each group is a real heading (`h3`, `aria-labelledby` on its `section`) followed by a list (`ul role="list"`).
   - **Each row shows:**
     - an icon (the overlay button's own where it has one: Chat, Move);
     - the action's name and a one-line description;
     - where it works ("Any app", "Paramount AI in front", "Desktop app only");
     - its keys as separate key-cap chips: [⌘] [↵], and groups split by `keyCombos()`, e.g. [⌘] [←] / [⌘] [→].
   - **Screen readers** skip the chips and read words instead (`spokenKeys()`: "Command, Enter", "Control, Shift, Enter"; on a Mac ⌫ is "Delete" and ⌥ "Option").
   - **A note above the list** says hotkeys work only during a call, with Ask AI as the Windows exception.
   - **Kept:** the "Keys for: Mac / Windows" switch (opens on this computer's set), the Mac notes, the "In use by another app" messages and the Click-through warning.
5. **The Mac clashes are noted, not changed** (`MAC_SYSTEM_CLASHES`), per the brief. See the table below.

## The Mac keys (1.8.3) and what else uses them

Checked against Apple's "Mac keyboard shortcuts", Chrome's, Google Meet's, Zoom Workplace's and Microsoft Teams' published Mac lists (read 29 Nov 2026). Each key is taken from other apps only while a call runs.

| Action | Mac 1.8.3 | Windows | Also used by (during a call they go to Paramount AI) | A free alternative (not adopted) |
|---|---|---|---|---|
| Answer | ⌘↵ | Ctrl+Enter | Teams: send from the expanded box; Gmail: send; Chrome: open the address in a new tab | none clearly better (⌃⌘↵ is free) |
| Answer your own question | ⌘⇧Space | Ctrl+Shift+Space | **Teams: go to the sharing toolbar** | ⌘⌥/ |
| Previous / next answer | ⌘← / ⌘→ | Ctrl+← / → | **Chrome / Safari: Back / Forward** (a stray press can take the Meet tab back); text: line start / end | ⌘⌥[ / ⌘⌥] |
| Clear answers | ⌘⌫ | Ctrl+Backspace | Finder: Move to Trash; text: delete to line start | ⌘⌥⌫ |
| Clear transcript | ⌘⇧⌫ | Ctrl+Shift+Backspace | Finder: Empty Trash; Chrome: Delete browsing data | ⌃⌘⌫ (never ⌘⌥⇧⌫: empties the Trash without asking) |
| Zoom the overlay | ⌘= / ⌘- / ⌘0 | Ctrl+= / - / 0 | **Chrome page zoom (Meet), Teams zoom, Zoom's chat size** | ⌃⌘= / ⌃⌘- / ⌃⌘0 |
| Screenshot | ⌘⇧↵ | Ctrl+Shift+Enter | Teams: restore pane width; Safari: open in a new tab | keep |
| Screenshot and voice question | ⌘⌥↵ | Ctrl+Alt+Enter | Teams: focus the pane divider | keep |
| Show or hide the overlay | ⌘⌥Y | Ctrl+Alt+Y | Finder: Quick Look slideshow | keep |
| Script bar | ⌘⌥S | Ctrl+Alt+S | Teams: start an audio call; Finder: sidebar | ⌘⌥G |
| Click-through | ⌘⌥X | Ctrl+Alt+X | nothing found | keep |
| Record | ⌘⌥R | Ctrl+Alt+R | Teams: react to the last message | none clearly better |
| Move between the six places | ⌘⇧ arrows | Ctrl+Shift+arrows | text: select to the line's or document's edge | none clearly better |
| Nudge | ⌘⌥⇧ arrows | Ctrl+Alt+Shift+arrows | nothing found | keep |
| Ask AI | ⌘⌥K | Ctrl+Alt+K | nothing found (Meet and Teams use ⌃⌘K) | keep |
| Transcript (bars focused) | ⌘⌥T | Ctrl+Alt+T | Finder / apps: show or hide the toolbar (only reaches Paramount AI, never global) | keep |
| Cancel a voice question | Esc | Esc | everything (held only while a voice question listens) | — |

The highest-impact clashes during a meeting are ⌘← / ⌘→ (browser Back in the Meet tab), ⌘= / ⌘- / ⌘0 (meeting zoom) and ⌘⇧Space (Teams' sharing toolbar). They stay: the brief asks for the Windows keys with ⌘, as ParakeetAI has them. The Settings notes say what each one takes, and that it works as usual again after the call. These were not checked: Meet's in-meeting list (it opens only inside a meeting), and apps outside the five lists above.

## Consequences

- On a Mac, the keys are the ones Mac users expect from ParakeetAI, and match Windows key for key.
- During a call, other apps lose the keys in the table above. Outside a call, Mac 1.8.3 holds no key at all, so ⌘← / →, ⌘= / - / 0, ⌘↵ and the rest work as usual everywhere.
- ⌃← / ⌃→ (Mission Control) and ⌃⌥ (VoiceOver's key) are no longer used, so the Mission Control and VoiceOver notes are gone.
- **Ask AI on a Mac** no longer opens from another app outside a call. It still opens with Paramount AI in front, and from the home panel and the menu.
- **Mac 1.8.1 / 1.8.2 until it updates:**
  - The app holds ⌃ globally during a call (and ⌃⌥K always). Its windows show ⌃.
  - With Paramount AI in front, the page now reads ⌘. So both work in its windows, and only ⌃ works from other apps.
  - The browser's Settings shows the 1.8.3 keys, with the line above.
- **Windows:**
  - Keys, registration and the app's behaviour are unchanged: the new code paths run only on macOS (`askKiteDuringCallOnly` is false there).
  - No Windows release is needed. 1.7.6 already serves the new page.

## Alternatives considered

- **Keep ⌃ (Mac 1.8.1).** Rejected by the brief. ⌃← / ⌃→ also never worked by default (Mission Control).
- **⌘ with the alternatives in the table** (⌘⌥[ / ], ⌃⌘= / - / 0, ⌘⌥/). Not adopted: the brief asks to report clashes, not change keys, and to keep the keys the same as Windows with ⌘. Each is free in the five lists, if the developer wants them later.
- **Keep Ask AI global outside calls on a Mac too.** Rejected by the brief: "registered ONLY while a call is active".
- **Change Windows to call-only Ask AI as well.** Not done: the brief keeps Windows exactly as it is and wants no Windows release unless the Windows app changes. It would remove a feature (Ask AI from any app) that ADR-0030 chose for Windows.
- **Settings names the older app's keys in the browser** (the app would publish what it holds, for example as a synced preference). Rejected for now (ADR-0128): Macs update themselves, and the line covers the gap.

## Validation

- **Unit:**
  - `apps/web/tests/unit/shared/hotkeys.test.ts`:
    - the whole table on both systems (Mac `Command+…`, never `Control`);
    - the clashes against the published lists, each with its note;
    - the groups, their order, and each row's icon and description;
    - `keyCombos()` and `spokenKeys()`;
    - Ask AI outside calls on Windows only.
  - `heldKeys.test.ts`: a Mac 1.8.2 report still shows ⌃, for single and group rows.
  - `keymap.test.ts`: the page reads ⌘ on a Mac, and ⌃ no longer.
  - `platform/desktop.test.ts`: in-page ⌘← on a Mac, Ctrl+← on Windows.
  - `HotkeyList.test.ts`: the note, the old-app line, the groups and the Mac notes.
  - `HotkeyListPage.test.tsx`, the rendered list:
    - the headings label their sections and are followed by lists;
    - each row has its icon, name, description and separate chips hidden from screen readers;
    - the chips' words ("Control, Enter"; "Command, Shift, arrow keys").
  - `apps/desktop/tests/unit/hotkeys.test.ts`, the registration lifecycle on a Mac:
    - nothing outside a call;
    - every key, Ask AI's too, at call start;
    - every key, Escape too, released at call end, then again for a second call;
    - Settings' check keeps nothing;
    - quitting mid-call releases all.
    - Windows is unchanged: Ask AI is held from the start and after a call.
  - The bar tooltips (`StatusBar.test.tsx`, `clickThroughHint.test.ts`) read ⌘ ⌥ X.
- **Production end-to-end** (`duplicate-and-keys.spec.ts`): Settings → Hotkeys:
  - shows the groups and the note;
  - its Mac set shows ⌘ chips and the old-app line;
  - Help shows the same list.
- **Real Mac (developer):** see the release notes `docs/deploy/mac-1.8.3-release.md`.
