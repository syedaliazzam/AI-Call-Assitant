/**
 * File: apps/web/src/features/settings/CallTimingLog.tsx
 * Purpose: Settings → Transcription: download the device-side call timing log (1.5.1, ADR-0069; core/live/
 *          callTimings.ts) for the re-test of the call-latency fixes: the last five calls on this device,
 *          ids and times only, with each call's p50 / p95 summary. Nothing is sent anywhere.
 *          ADR-0076 (investigation T0.1): the "Timing trace" switch (this device only, off by default) adds
 *          each call's timed events to the same log and download. ADR-0145: every call now keeps the light trace
 *          (presses, sockets, gaps, notices); the switch adds the heavy, per-second events. The file is built by
 *          core/live/callLogDownload.ts, as in the call's own ⋮ menu.
 *          ADR-0155: Settings opens in the browser, also from the desktop app, and the browser keeps its own storage:
 *          the log and the switch here are this browser's. The section says so, and points desktop-app calls to the
 *          overlay's ⋮ menu (Download call log, Timing trace). With no call in this browser it says that, instead of
 *          showing a disabled button with no reason.
 * Used by: src/features/settings/Settings.tsx
 * Depends on: React, src/core/live/callTimings.ts, src/core/live/callLogDownload.ts, src/ui/Button, src/ui/Toggle
 * Architecture: docs/architecture/kite-architecture-v3.1.md §11 (testing); ADR-0069, ADR-0155
 */
'use client';

import { useState, useSyncExternalStore } from 'react';
import { callTimings, setTraceEnabled, traceEnabled } from '@/core/live/callTimings';
import { downloadCallLog } from '@/core/live/callLogDownload';
import { Button } from '@/ui/Button';
import { Toggle } from '@/ui/Toggle';

/** ADR-0155: where desktop-app calls keep their log and switch (Settings cannot reach them). */
export const DESKTOP_LOG_NOTE =
  'For calls in the desktop app, use the overlay’s ⋮ menu: Download call log and Timing trace. The log and switch here are for calls in this browser.';

/** ADR-0155: why there is nothing to download yet. */
export const NO_BROWSER_CALLS_TEXT = 'No calls in this browser yet.';

/**
 * A subscription that never fires (useSyncExternalStore needs one).
 *
 * @returns A function that unsubscribes nothing.
 */
const subscribeNever = () => () => {};

/**
 * How many calls the log holds.
 *
 * @returns The count.
 */
const savedCount = () => callTimings.saved().length;

/**
 * The download button and a short explanation.
 *
 * @returns The setting.
 * Rendered by: Settings.tsx
 */
export function CallTimingLog() {
  // How many calls are saved: 0 on the server, read from this device in the browser. The log changes
  // only when a call ends, never while Settings is open, so nothing needs to subscribe.
  const count = useSyncExternalStore(subscribeNever, savedCount, () => 0);
  // ADR-0076: the trace switch, read from this device (off on the server render).
  const traceStored = useSyncExternalStore(subscribeNever, traceEnabled, () => false);
  const [traceChoice, setTraceChoice] = useState<boolean | null>(null);
  const trace = traceChoice ?? traceStored;

  /** Hands the saved calls, with their summaries, to the browser as a JSON download (ADR-0145: core/live/callLogDownload.ts). */
  const download = () => {
    downloadCallLog();
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-ui-muted">
        Call timing log: how quickly lines and answers arrived in your recent calls in this browser
        (the last five). Times and ids only, never words. For testing call speed with the Paramount
        AI team.
      </p>
      {/* ADR-0155: the desktop app's calls keep their own log (its Settings open here, in the browser). */}
      <p className="text-[13px] text-ui-muted">{DESKTOP_LOG_NOTE}</p>
      <Toggle
        label="Timing trace"
        hint="Every call already records its key presses, connections and notices. This adds the detailed speech events (every second), with times and counts only (never words). Calls in this browser, from the one running now."
        checked={trace}
        onChange={(on) => {
          setTraceEnabled(on);
          setTraceChoice(on);
        }}
      />
      {count === 0 ? (
        // ADR-0155: no disabled button without a reason.
        <p className="text-[13px] text-ui-muted" role="status">
          {NO_BROWSER_CALLS_TEXT}
        </p>
      ) : (
        <div>
          <Button size="sm" variant="secondary" onClick={download}>
            Download call timing log
          </Button>
        </div>
      )}
    </div>
  );
}
