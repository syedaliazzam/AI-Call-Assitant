/**
 * File: apps/web/src/core/storage/hintPrefs.ts
 * Purpose: Notices that show once on a device (v1.1.0): the acceptable-use notice and the headphones
 *          hint, (ADR-0095) Voice mode's tip, (ADR-0162, ADR-0174) "some shortcuts changed", and
 *          (ADR-0184) Hide on the launcher's optional accurate-transcription download card. Kept in
 *          localStorage: a
 *          per-device convenience. With storage blocked, a notice shows again next time, which is the
 *          safe way to fail for something the person should see.
 * Used by: src/features/notices/AcceptableUseNotice.tsx, src/features/live/LiveAnswers.tsx,
 *          src/features/notices/HotkeysMovedNotice.tsx, src/features/home/AccurateDownload.tsx
 * Depends on: localStorage
 * Architecture: ADR-0041, ADR-0044, ADR-0066, ADR-0184
 */

/** A notice that shows once. */
export type OnceHint =
  | 'acceptable-use'
  | 'headphones'
  | 'voice-mode'
  | 'hotkeys-arrows'
  | 'hotkeys-editing'
  | 'accurate-download';

/** The localStorage key of each notice. */
const KEYS: Readonly<Record<OnceHint, string>> = {
  'acceptable-use': 'kite.hint.acceptableUse',
  headphones: 'kite.hint.headphones',
  // ADR-0095: "Mute yourself in the meeting first if others can hear you", the first time Voice is turned on.
  'voice-mode': 'kite.hint.voiceMode',
  // ADR-0174: the two changed keys. A new notice, so people who closed ADR-0161's (kite.hint.hotkeysMoved) or
  // ADR-0162's (kite.hint.hotkeysFinal), which listed other keys, see it once.
  'hotkeys-arrows': 'kite.hint.hotkeysArrows',
  'hotkeys-editing': 'kite.hint.hotkeysEditing',
  // ADR-0184: Hide on the optional 661 MB download card stays hidden on this computer. A device
  // key, not an account one: the model is downloaded per computer, whoever signs in.
  'accurate-download': 'kite.hint.accurateDownload',
};

/**
 * Whether a notice has been seen on this device.
 *
 * @param hint The notice.
 * @returns True once it has been marked as seen.
 * Called from: the components above; tests
 */
export function hintSeen(hint: OnceHint): boolean {
  try {
    return localStorage.getItem(KEYS[hint]) === 'seen';
  } catch {
    return false;
  }
}

/**
 * Marks a notice as seen on this device.
 *
 * @param hint The notice.
 * Called from: the components above; tests
 */
export function markHintSeen(hint: OnceHint): void {
  try {
    localStorage.setItem(KEYS[hint], 'seen');
  } catch {
    // Storage blocked: it shows again next time.
  }
}
