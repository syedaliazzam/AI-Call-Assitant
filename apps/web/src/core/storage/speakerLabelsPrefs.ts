/**
 * File: apps/web/src/core/storage/speakerLabelsPrefs.ts
 * Purpose: The "Speaker labels" setting (Settings → Transcription, ADR-0138): on by default. On, calls with
 *          cloud transcription open a labeller socket for the other side and split their lines by speaker
 *          ("Speaker 1", "Speaker 2"…) and at long pauses; off, the other side is one "Them" as before. The
 *          server can switch labels off for everyone (KITE_STT_DIARIZE=off) whatever this says. Kept in
 *          localStorage per device, tied to the signed-in account (core/storage/accountScope.ts).
 * Used by: src/features/settings/SpeakerLabelsSetting.tsx, src/features/live/LivePage.tsx
 * Depends on: localStorage
 * Architecture: docs/decisions/ADR-0138-them-speaker-labels.md
 */

/** The localStorage key: only the word 'off' turns speaker labels off. */
export const SPEAKER_LABELS_KEY = 'kite.speakerLabels';

/**
 * Whether speaker labels are on. Blocked storage reads as on (the default; nothing is shared by it).
 *
 * @returns True unless the user turned them off.
 * Called from: SpeakerLabelsSetting.tsx, LivePage.tsx (at Connect); tests
 */
export function speakerLabelsOn(): boolean {
  try {
    return localStorage.getItem(SPEAKER_LABELS_KEY) !== 'off';
  } catch {
    return true;
  }
}

/**
 * Saves the setting (it applies from the next Connect).
 *
 * @param on True for on.
 * Called from: SpeakerLabelsSetting.tsx; tests
 */
export function setSpeakerLabelsOn(on: boolean): void {
  try {
    localStorage.setItem(SPEAKER_LABELS_KEY, on ? 'on' : 'off');
  } catch {
    // Storage blocked: the setting reads as on.
  }
}
