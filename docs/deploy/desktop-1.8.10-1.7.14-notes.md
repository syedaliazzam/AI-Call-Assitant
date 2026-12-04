# Overlay window fixes — Mac 1.8.10 / Windows 1.7.14

- The waveform toggle is restored on the left of the status row. The live speaker/words and answer toggle follow it; the duplicate right chat bubble is gone.
- Transcript and answer dock side by side below the bars, with a draggable split and matching height. Each panel can also open alone at full bar width. Visible corner grips and edge grips resize the panels; solo and paired heights are remembered separately.
- The first launch resets invalid panel sizes saved by the previous independent layout. Restored desktop bounds are clamped to the display work area, including after a display change and icon restore.
- Click-through keeps controls visible, uses a green-ring indicator and puts its instruction in the tooltip.
- Opacity is at the top level of the overlay menu and defaults to 50% only when unset.

Private/content protection, taskbar/Dock presence and all hotkey registration are unchanged.
