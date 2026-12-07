/**
 * File: apps/web/src/features/live/overlay/compassSlot.ts
 * Purpose: What the overlay's side slot shows when the manual Compass chat opens or closes (ADR-0180, ADR-0182
 *          C-19). Compass and Transcript share the slot: opening Compass remembers whether Transcript was there,
 *          and closing Compass (its hotkey, its toolbar button or its ×) puts Transcript back when it was. Before,
 *          closing with the hotkey left the slot empty, so the transcript seemed to vanish.
 * Used by: src/features/live/CompactView.tsx
 * Depends on: nothing
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md, ADR-0182
 */

/** The side slot's Compass-related state. */
export interface CompassSlot {
  /** The Compass chat is in the slot. */
  chatOpen: boolean;
  /** Transcript is in the slot. */
  transcript: boolean;
  /** Transcript was in the slot when Compass opened (put back when it closes). */
  transcriptBefore: boolean;
}

/**
 * Opens Compass in the slot, or closes it and puts back what was there before.
 *
 * @param slot The slot now.
 * @returns The slot after the toggle.
 * Called from: CompactView.tsx (the Compass hotkey, toolbar button and close); tests
 */
export function toggleCompassSlot(slot: CompassSlot): CompassSlot {
  if (!slot.chatOpen) {
    return { chatOpen: true, transcript: false, transcriptBefore: slot.transcript };
  }
  return {
    chatOpen: false,
    transcript: slot.transcript || slot.transcriptBefore,
    transcriptBefore: false,
  };
}
