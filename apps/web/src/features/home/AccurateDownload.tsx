/**
 * File: apps/web/src/features/home/AccurateDownload.tsx
 * Purpose: Offers the optional Accurate transcription model without blocking first-run Connect. Shown
 *          only when calls do NOT use cloud transcription (ADR-0184): with cloud transcription the
 *          accurate engine never runs (LivePage.tsx), so the 661 MB download would be wasted. Hide is
 *          remembered on this computer (core/storage/hintPrefs.ts).
 * Used by: src/features/home/Launcher.tsx
 * Depends on: src/platform (accurate), src/core/storage/transcriptionPrefs.ts,
 *             src/core/storage/hintPrefs.ts, src/ui/Button.tsx
 * Architecture: docs/decisions/ADR-0066-accurate-on-them-by-default.md, ADR-0184
 */

'use client';

import type { AccurateStatus } from '@kite/shared';
import { useEffect, useState } from 'react';
import { hintSeen, markHintSeen } from '@/core/storage/hintPrefs';
import { getTranscriptionMode } from '@/core/storage/transcriptionPrefs';
import { getPlatform } from '@/platform';
import { Button } from '@/ui/Button';

const PROGRESS_EVERY_MS = 1_000;
/**
 * Formats a byte count.
 * @param bytes Number of bytes.
 * @returns A rounded megabyte label.
 */
function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

/** Props for AccurateDownload. */
export interface AccurateDownloadProps {
  /**
   * ADR-0160: calls use cloud transcription (decided on the server, the same value the Connect card
   * gets). When true the card never shows.
   */
  cloudStt: boolean;
}

/**
 * Offers the optional 661 MB model without making first-run calls wait for it.
 * @param props See AccurateDownloadProps.
 * @returns The download card, or null with cloud transcription, after Hide, when the setting is Off,
 *          or when the model is unavailable or ready.
 * Called from: Launcher.tsx.
 */
export function AccurateDownload({ cloudStt }: AccurateDownloadProps) {
  const [status, setStatus] = useState<AccurateStatus | null>(null);
  // Hide pressed on this page. A Hide from an earlier visit is read in the effect below instead
  // (localStorage does not exist during the server render).
  const [hidden, setHidden] = useState(false);
  const engine = getPlatform().accurate;

  useEffect(() => {
    // ADR-0184: no status is asked for when the card cannot show (cloud transcription, Off, or
    // hidden on this computer earlier), so status stays null and nothing renders or flashes.
    if (cloudStt || !engine || getTranscriptionMode() === 'off' || hintSeen('accurate-download'))
      return;
    let active = true;
    void engine.status().then((next) => {
      if (active) setStatus(next);
    });
    return () => {
      active = false;
    };
  }, [engine, cloudStt]);

  const downloading = status?.state === 'downloading';
  useEffect(() => {
    if (!engine || !downloading) return;
    let active = true;
    const timer = setInterval(() => {
      void engine.status().then((next) => {
        if (active) setStatus(next);
      });
    }, PROGRESS_EVERY_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [downloading, engine]);

  if (
    cloudStt ||
    !engine ||
    !status ||
    status.state === 'ready' ||
    status.state === 'unavailable' ||
    hidden
  )
    return null;
  const start = () => {
    getPlatform().shellLog?.('accurate-download-start');
    void engine.download().then((next) => {
      setStatus(next);
      getPlatform().shellLog?.('accurate-download-state', {
        state: next.state,
      });
    });
  };
  const pause = () => {
    getPlatform().shellLog?.('accurate-download-pause');
    void engine.cancel().then(setStatus);
  };
  const hide = () => {
    // ADR-0184: remembered on this computer; Settings → Transcription still offers the download.
    markHintSeen('accurate-download');
    getPlatform().shellLog?.('accurate-download-hidden');
    setHidden(true);
  };
  const failed = status.state === 'error';

  return (
    <div
      role="status"
      className="mx-3 mb-2 flex shrink-0 flex-col gap-2 rounded-control border border-ui-border bg-ui-surface p-3 text-[13px] text-ui-text"
    >
      <p>
        Optional Accurate transcription (661 MB). Calls work without it, using the standard
        transcription; this download never blocks Connect.
      </p>
      {downloading ? (
        <>
          <progress
            aria-label="Accurate transcription download"
            max={status.totalBytes}
            value={status.receivedBytes}
            className="h-2 w-full"
          />
          <div className="flex items-center justify-between gap-3">
            <span>
              {megabytes(status.receivedBytes)} of {megabytes(status.totalBytes)}
            </span>
            <Button size="sm" variant="ghost" onClick={pause}>
              Pause
            </Button>
          </div>
        </>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <span>
            {failed
              ? (status.error ??
                'Download stopped. Partial files are preserved and can be resumed.')
              : 'Use local Accurate transcription when it is ready.'}
          </span>
          <Button size="sm" onClick={start}>
            {failed ? 'Download again' : 'Download Accurate transcription (661 MB)'}
          </Button>
        </div>
      )}
      <Button size="sm" variant="ghost" onClick={hide}>
        Hide
      </Button>
    </div>
  );
}
