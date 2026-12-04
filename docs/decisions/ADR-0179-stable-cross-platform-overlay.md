# ADR-0179: Stable cross-platform overlay

- **Status:** Accepted
- **Date:** 2026-12-04
- **Architecture reference:** `docs/architecture/kite-architecture-v3.1.md` §5, §7.3
- **Supersedes / superseded by:** amends ADR-0029, ADR-0035, ADR-0061 and ADR-0111

## Context

The transparent desktop overlay asserted topmost only when created, and bar labels were removed by a post-render width measurement. Native click-through could also survive a focus or mode transition. Together these caused an overlay to fall behind another app, jump from labelled to icon-only, and occasionally ignore a button.

## Decision

Reassert the native topmost level without focus on show, focus/blur, restore, display changes and every two seconds while visible. macOS joins all Spaces including full-screen Spaces; Windows uses Electron's highest supported topmost level. Restore native hit testing on every explicit hide/show and icon transition. Keep the existing taskbar/Dock presence and content protection unchanged.

Control style is now a saved user choice (stable icon-only default or labelled) in **⋮ → Display**. Opacity is a saved slider there with Zoom and Theme. The status bar has explicit transcript, answer and close-both buttons. The existing edge/corner resize path applies to transcript-only, answer-only and combined layouts, constrained to the display work area and remembered per layout.

## Consequences

Electron has no supported Windows API for showing one window simultaneously on every Windows virtual desktop. The overlay remains on its assigned Windows virtual desktop; macOS supports the requested cross-Space behaviour. A normal web page cannot force OS-level topmost; the browser build uses Document Picture-in-Picture and is limited by browser/OS full-screen policy.

## Validation

Targeted typecheck, lint and unit tests cover window levels/lifecycle, hotkey scoping and fallbacks, persistence, controls and key mapping. Manual Windows and macOS checks remain required for Alt-Tab, full-screen Chrome/Zoom, Spaces, edge/corner resize and editing-key release.

## Amendment: independent overlay windows

The transcript and answer now open, close and resize independently. Each has eight edge/corner resize targets and its own remembered size; changing one does not open or resize the other. The containing transparent shell grows only to contain them, and icon collapse restores the same open windows and sizes.

The status row contains the live speaker/words and one toggle each for transcript and answer. Chat remains Ask AI on the script bar. Click-through keeps every script-bar control visible but dimmed, uses a small green ring on W, and moves the shortcut instruction to its tooltip. Opacity is top-level in the menu and defaults to 50% only when unset; Zoom and Theme remain under Display. Private/content protection, taskbar/Dock presence and hotkey registration are unchanged.

## Amendment: docked panel regression fix (4 Dec 2026)

Restore the waveform transcript toggle at the left of the status row; the answer toggle stays at the right. The two panels dock flush below the bars: transcript left, answer right, with a draggable split. Their corner grips change the split and their common height when both are open. Each panel has its own remembered height when opened alone, and the pair has a separate remembered height. A one-time migration discards sizes saved by the broken independent layout; native overlay bounds are reset once and clamped to the display work area on restore and display changes. Click-through behavior, Private/content protection, taskbar/Dock presence and shortcut registration remain unchanged.

The split has an overlaid hit area and takes no width from the docked row. Explicit panel heights replace the older answer content minimum, which made the answer 40 px taller than the transcript at the new default size.
The split is clamped against the row width so the transcript stays at least 240 px wide and the answer at least 360 px wide.
