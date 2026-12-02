/**
 * File: apps/web/src/features/notices/HotkeysMovedNotice.tsx
 * Purpose: ADR-0174: the one-time notice that two shortcuts changed (move the overlay, previous / next answer),
 *          compared with ADR-0162's keys, with a link to Settings → Hotkeys. Shown once per device
 *          (again for those who saw ADR-0161's or ADR-0162's), inside the window (never a system notification, ADR-0131),
 *          to people who had sessions before the change: in the desktop app once it holds the new keys (an app that
 *          has not updated still holds the earlier ones), in a browser at once. People who start afterwards never
 *          see it.
 * Used by: src/features/home/Launcher.tsx (desktop), src/features/dashboard/Dashboard.tsx (browser)
 * Depends on: @kite/shared (movedHotkeys), src/core/storage/hintPrefs.ts, src/platform, src/ui (Button, shownKeys,
 *             useIsMac), src/features/sync/dashboardLink.ts
 * Architecture: docs/decisions/ADR-0174-arrow-keys-for-move-and-answers.md (ADR-0162)
 */
'use client';

import {
  hotkeyAccelerator,
  hotkeyLabel,
  keyCombos,
  movedHotkeys,
  type HotkeyStatus,
} from '@kite/shared';
import { useState, useSyncExternalStore } from 'react';
import { hintSeen, markHintSeen } from '@/core/storage/hintPrefs';
import { getPlatform } from '@/platform';
import { openDashboard } from '@/features/sync/dashboardLink';
import { Button } from '@/ui/Button';
import { useHeldHotkeys } from '@/ui/shownKeys';
import { useIsMac } from '@/ui/useIsMac';

/** When the defaults moved (Unix ms, 3 Dec 2026): only people with a session from before it knew the earlier keys. */
export const HOTKEYS_MOVED_AT = Date.UTC(2026, 11, 3, 0);

/**
 * Whether the notice is due.
 *
 * @param input.seen     It was closed on this device before.
 * @param input.sessions The account's sessions here (null while they load).
 * @param input.desktop  True in the desktop app.
 * @param input.held     The keys the desktop app reports holding (null in a browser, and until it answers).
 * @param input.mac      True on a Mac.
 * @returns True to show it.
 * Called from: HotkeysMovedNotice; tests
 */
export function hotkeysNoticeDue(input: {
  /** It was closed on this device before. */
  seen: boolean;
  /** The account's sessions here (null while they load). */
  sessions: readonly { createdAt: number }[] | null;
  /** True in the desktop app. */
  desktop: boolean;
  /** The keys the desktop app reports holding. */
  held: readonly HotkeyStatus[] | null;
  /** True on a Mac. */
  mac: boolean;
}): boolean {
  if (input.seen) return false;
  if (!input.sessions?.some((session) => session.createdAt < HOTKEYS_MOVED_AT)) return false;
  if (!input.desktop) return true;
  // The previous-answer key is on none of the earlier defaults; the jump key tells ADR-0161's and ADR-0162's too.
  return (['prev', 'overlay-spot-left'] as const).every(
    (action) =>
      input.held?.find((status) => status.action === action)?.accelerator ===
      hotkeyAccelerator(action, input.mac),
  );
}

/**
 * A row's keys in words ("Ctrl+Alt+, or Ctrl+Alt+.").
 *
 * @param keys The keys (an accelerator, or a group in words).
 * @param mac  True on a Mac.
 * @returns The words.
 * Called from: HotkeysMovedNotice
 */
function inWords(keys: string, mac: boolean): string {
  return keyCombos(keys)
    .map((combo) => hotkeyLabel(combo, mac))
    .join(', ');
}

/**
 * Nothing to subscribe to: only this component marks it as seen, and it holds that in state.
 *
 * @returns An unsubscribe function that does nothing.
 */
const subscribeNever = () => () => undefined;

/**
 * The notice, until it is closed.
 *
 * @param props.sessions The account's sessions here (null while they load).
 * @returns The notice, or nothing.
 * Rendered by: Launcher.tsx, Dashboard.tsx
 */
export function HotkeysMovedNotice({
  sessions,
}: {
  /** The account's sessions here (null while they load). */
  sessions: readonly { createdAt: number }[] | null;
}) {
  const mac = useIsMac();
  const held = useHeldHotkeys();
  // Server render: seen, so it never flashes before the browser has read the device's answer.
  const seen = useSyncExternalStore(
    subscribeNever,
    () => hintSeen('hotkeys-arrows'),
    () => true,
  );
  const desktop = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().kind === 'desktop',
    () => false,
  );
  const [closed, setClosed] = useState(false);
  if (closed || !hotkeysNoticeDue({ seen, sessions, desktop, held, mac })) return null;
  return (
    <section
      role="status"
      data-hotkeys-moved=""
      className="mx-3 mb-2 shrink-0 rounded-control border border-ui-border bg-ui-surface p-3 text-[13px] text-ui-text"
    >
      <div className="flex items-start justify-between gap-3">
        <p>
          <strong className="font-semibold text-ui-heading">Some shortcuts changed.</strong> Only
          these two. Every other shortcut is as it was: Answer is{' '}
          {inWords(hotkeyAccelerator('answer', mac), mac)}.
        </p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            markHintSeen('hotkeys-arrows');
            setClosed(true);
          }}
        >
          Got it
        </Button>
      </div>
      <ul role="list" className="mt-2">
        {movedHotkeys(mac).map((row) => (
          <li key={row.id} data-moved-row={row.id} className="py-0.5">
            {row.label}: {inWords(row.from, mac)} → <strong>{inWords(row.to, mac)}</strong>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => openDashboard('/settings#hotkeys')}
        className="mt-2 rounded-control text-ui-text underline underline-offset-2 focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
      >
        See all shortcuts in Settings
      </button>
      {!desktop && (
        <p className="mt-2 text-ui-muted">
          The desktop app uses them from Windows 1.7.12 and Mac 1.8.8. Until it updates it keeps the
          keys it came with.
        </p>
      )}
    </section>
  );
}
