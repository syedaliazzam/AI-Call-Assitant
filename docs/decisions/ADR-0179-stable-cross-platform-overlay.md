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
