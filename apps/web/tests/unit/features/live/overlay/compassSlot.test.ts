/**
 * Tests apps/web/src/features/live/overlay/compassSlot.ts (ADR-0182, C-19): opening Compass takes the side slot and
 * remembers whether Transcript was there; closing it (hotkey, toolbar button or ×, which all use this) puts
 * Transcript back only when it was there before.
 */
import { describe, expect, it } from 'vitest';
import { toggleCompassSlot } from '@/features/live/overlay/compassSlot';

describe('toggleCompassSlot', () => {
  it('Transcript open → Compass → closed again: Transcript is back', () => {
    const opened = toggleCompassSlot({
      chatOpen: false,
      transcript: true,
      transcriptBefore: false,
    });
    expect(opened).toEqual({ chatOpen: true, transcript: false, transcriptBefore: true });
    expect(toggleCompassSlot(opened)).toEqual({
      chatOpen: false,
      transcript: true,
      transcriptBefore: false,
    });
  });

  it('slot empty → Compass → closed again: the slot is empty again', () => {
    const opened = toggleCompassSlot({
      chatOpen: false,
      transcript: false,
      transcriptBefore: false,
    });
    expect(opened).toEqual({ chatOpen: true, transcript: false, transcriptBefore: false });
    expect(toggleCompassSlot(opened)).toEqual({
      chatOpen: false,
      transcript: false,
      transcriptBefore: false,
    });
  });
});
