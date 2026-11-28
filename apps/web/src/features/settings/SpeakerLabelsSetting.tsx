/**
 * File: apps/web/src/features/settings/SpeakerLabelsSetting.tsx
 * Purpose: The Settings → Transcription switch for speaker labels (ADR-0138), on by default: on, the other
 *          side's people are told apart ("Speaker 1", "Speaker 2"…, renamable in the call), and their lines
 *          split at each speaker change and long pause. It applies from the next Connect.
 * Used by: src/features/settings/Settings.tsx
 * Depends on: src/core/storage/speakerLabelsPrefs.ts, src/ui/Toggle.tsx
 * Architecture: docs/decisions/ADR-0138-them-speaker-labels.md
 */
'use client';

import { useState, useSyncExternalStore } from 'react';
import { setSpeakerLabelsOn, speakerLabelsOn } from '@/core/storage/speakerLabelsPrefs';
import { Toggle } from '@/ui/Toggle';

/**
 * The setting never changes from outside this page, so nothing needs to be subscribed to.
 *
 * @returns An unsubscribe function that does nothing.
 * Called from: SpeakerLabelsSetting (useSyncExternalStore)
 */
const subscribeNever = () => () => undefined;

/**
 * The switch. The server render shows it on (the default); the browser then shows the saved value.
 *
 * @returns The switch.
 * Rendered by: Settings.tsx
 */
export function SpeakerLabelsSetting() {
  const saved = useSyncExternalStore(subscribeNever, speakerLabelsOn, () => true);
  const [choice, setChoice] = useState<boolean | null>(null);
  return (
    <Toggle
      label="Speaker labels"
      hint="On: when several people talk on the other side, the transcript tells them apart (Speaker 1, Speaker 2…; rename them during or after the call) and starts a new block when the speaker changes or after a long pause. Applies from the next Connect."
      checked={choice ?? saved}
      onChange={(next) => {
        setSpeakerLabelsOn(next);
        setChoice(next);
      }}
    />
  );
}
