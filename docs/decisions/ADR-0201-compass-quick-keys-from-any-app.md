# ADR-0201: Compass quick-question keys work from any app during a call (desktop)

- **Status:** Accepted (22 Dec 2026), on the owner's report that Ctrl+1 to Ctrl+5 (⌘1 to ⌘5) did nothing in a call.
- **Date:** 2026-12-22
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §6.4, §7.3 (version 4.116.0)
- **Supersedes / superseded by:** amends ADR-0199 §5 (the keys worked only while the panel had the focus). The five
  quick questions, the Compass prompts, the status pill, access rules and every existing hotkey are unchanged.
  Desktop Windows 1.7.27, Mac 1.8.24; older shells keep the focus-only keys (the page feature-detects).

## Context

ADR-0199 made Ctrl+1 to Ctrl+5 a `keydown` listener on the Compass panel (`onQuickKey` in `CompassChatPanel.tsx`), so
nothing was registered with the system. Read from the code, the keys could not reach that listener in a call:

- the overlay is shown without focus (`showInactive()`, `createCompactWindows()` in `apps/desktop/src/windows.ts`)
  and never calls `focus()`, so the meeting app keeps the keyboard;
- a click on a panel button gives the keyboard straight back (`releaseFocus()` in `CompactView.tsx`, ADR-0061), so
  even after clicking a quick button the next Ctrl+2 goes to the meeting;
- the key matching itself is correct (`compassQuickNumber()` in `platform/keymap.ts`: digits by `code`, the number
  pad by `key`; unit tests pass).

So the keys worked only after a click into the panel's message area or input box. That is the focus design, not a
broken listener. ADR-0199 had rejected global keys because they take Ctrl+1 to Ctrl+5 from every other app; the
owner now wants them to work during a call, so they are held only for as long as they can be used.

## Decision

1. **Global, but held narrowly.** The shell registers the five keys (`COMPASS_QUICK_HOTKEYS` in
   `packages/shared/src/hotkeys.ts`: `CommandOrControl+1` to `+5`) only while all three hold: the overlay page asks
   (`setCompassQuickKeys(true)`: the Compass panel is open and Compass is usable for the call), the call's keys are on
   (from the page's call start to End, as Answer and Screenshot), and the overlay is shown in a mode that shows the
   panel. Any one ending releases them: the panel closing, Compass turning off, the overlay hiding or closing, End,
   the page reloading and quit (`apps/desktop/src/hotkeys.ts`, `syncQuick()`).
2. **Same question, same pipeline.** A press is sent to the overlay window only (`kite:compass-quick`, numbers 1 to
   5); the panel asks that quick button's question through the same `send()` as a click
   (`onGlobalQuick()` in `CompassChatPanel.tsx`, `useCompassQuickKeys.ts`). It is ignored while a reply streams,
   when Compass is not usable, and within 800 ms of the last quick question (a held key repeats).
3. **Nothing else changes.** The hints on the buttons stay. Answer, Screenshot answer, the Compass toggle and the
   Transcript key are untouched; no zoom keys come back. The focus-only listener stays for older shells and the
   browser (the browser has no global keys: `setCompassQuickKeys` answers null there).
4. **Taken keys.** A key another app holds is skipped (Electron refuses it); the rest are held. The IPC answer says
   whether all five are held, and the shell log records the counts (no question text).

## Clashes

- **Kite's own keys:** none. The default global keys (ADR-0029, Mac keys), the Transcript key, the Mac menu (roles
  only, no Ctrl/⌘ digits) and the Windows menu use no Ctrl/⌘ + digit. Zoom keys are gone (ADR-0198).
- **Other apps, while held (during a call with the Compass panel open only):** Ctrl/⌘+1 to 5 switch browser tabs
  (Chrome, Edge, Safari, Firefox), switch views in Teams and Outlook, workspaces in Slack, and Finder view modes on a
  Mac. Those apps do not get these five keys until the panel closes, the overlay hides or the call ends.

## Consequences

- During a call the quick questions work from the meeting app with click-through on, on Windows and on a Mac.
- The keys cannot stay registered after Compass closes: every path that ends one of the three conditions releases
  them, and `check()` (the hotkey availability check) never takes them.
- Tests: `apps/desktop/tests/unit/compassQuickKeys.test.ts` (held only while asked, in a call and shown; released on
  panel close, hide, close, End and quit; each key sends its number; a taken key; the IPC origin check),
  `preload.test.ts`, `smoke.spec.ts` (bridge list), `apps/web/tests/unit/features/live/overlay/
useCompassQuickKeys.test.tsx`, `platform/desktop.test.ts`.
- Verification here: code reading and unit tests; not yet pressed in a real call (the owner checks on Windows and
  on the Mac after the release).
