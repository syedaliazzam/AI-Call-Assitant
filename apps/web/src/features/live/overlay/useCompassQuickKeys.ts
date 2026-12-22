/**
 * File: apps/web/src/features/live/overlay/useCompassQuickKeys.ts
 * Purpose: ADR-0201: the Compass panel's quick-question keys (Ctrl+1 to Ctrl+5, ⌘1 to ⌘5) from any app. During a call
 *          the meeting has the keyboard (the overlay never takes the focus, and a click on a panel button gives it
 *          back), so the panel's own key listener never hears them. While the panel is open and Compass is usable,
 *          this asks the desktop app to hold the five keys and passes their presses on; it gives them up when Compass
 *          stops being usable and when the panel closes (unmounts). The app itself also releases them at End, when the
 *          overlay hides or closes, and on quit. In a browser or an older desktop app it does nothing.
 * Used by: src/features/live/overlay/CompassChatPanel.tsx
 * Depends on: react, src/platform (setCompassQuickKeys, onCompassQuick)
 * Architecture: docs/decisions/ADR-0201-compass-quick-keys-from-any-app.md (amends ADR-0199)
 */
'use client';

import { useEffect, useRef } from 'react';
import { getPlatform } from '@/platform';

/**
 * Holds the Compass quick-question keys from every app while `active`, and calls `onQuick` for each press.
 *
 * @param active  True while the panel is open and Compass is usable for the call.
 * @param onQuick Called with the question's number (1 to 5); the latest one passed is used.
 * Called from: CompassChatPanel
 */
export function useCompassQuickKeys(active: boolean, onQuick: (number: number) => void): void {
  const handler = useRef(onQuick);
  // The newest handler (it reads the panel's state as it is now), without asking for the keys again.
  useEffect(() => {
    handler.current = onQuick;
  });
  useEffect(() => {
    if (!active) return;
    const platform = getPlatform();
    const stop = platform.onCompassQuick((number) => handler.current(number));
    void platform.setCompassQuickKeys(true);
    return () => {
      stop();
      // The panel closed or Compass stopped being usable: the keys go back to the other apps at once.
      void platform.setCompassQuickKeys(false);
    };
  }, [active]);
}
