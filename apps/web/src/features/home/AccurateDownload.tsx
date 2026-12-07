/**
 * File: apps/web/src/features/home/AccurateDownload.tsx
 * Purpose: Offers the optional Accurate transcription model without blocking first-run Connect.
 * Used by: src/features/home/HomePanel.tsx, src/features/home/Launcher.tsx
 * Depends on: src/platform (accurate), src/core/storage/transcriptionPrefs.ts, src/ui/Button.tsx
 * Architecture: docs/decisions/ADR-0066-accurate-on-them-by-default.md
 */

"use client";

import type { AccurateStatus } from "@kite/shared";
import { useEffect, useState } from "react";
import { getTranscriptionMode } from "@/core/storage/transcriptionPrefs";
import { getPlatform } from "@/platform";
import { Button } from "@/ui/Button";

const PROGRESS_EVERY_MS = 1_000;
/**
 * Formats a byte count.
 * @param bytes Number of bytes.
 * @returns A rounded megabyte label.
 */
function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}

/**
 * Offers the optional 661 MB model without making first-run calls wait for it.
 * @returns The download card, or null when unavailable or ready.
 * Called from: HomePanel.tsx and Launcher.tsx.
 */
export function AccurateDownload() {
  const [status, setStatus] = useState<AccurateStatus | null>(null);
  const [hidden, setHidden] = useState(false);
  const engine = getPlatform().accurate;

  useEffect(() => {
    if (!engine || getTranscriptionMode() === "off") return;
    let active = true;
    void engine.status().then((next) => {
      if (active) setStatus(next);
    });
    return () => {
      active = false;
    };
  }, [engine]);

  const downloading = status?.state === "downloading";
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
    !engine ||
    !status ||
    status.state === "ready" ||
    status.state === "unavailable" ||
    hidden
  )
    return null;
  const start = () => {
    setHidden(false);
    getPlatform().shellLog?.("accurate-download-start");
    void engine.download().then((next) => {
      setStatus(next);
      getPlatform().shellLog?.("accurate-download-state", {
        state: next.state,
      });
    });
  };
  const pause = () => {
    getPlatform().shellLog?.("accurate-download-pause");
    void engine.cancel().then(setStatus);
  };
  const failed = status.state === "error";

  return (
    <div
      role="status"
      className="mx-3 mb-2 flex shrink-0 flex-col gap-2 rounded-control border border-ui-border bg-ui-surface p-3 text-[13px] text-ui-text"
    >
      <p>
        Optional Accurate transcription (661 MB). Cloud transcription works
        immediately; this download never blocks Connect.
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
              {megabytes(status.receivedBytes)} of{" "}
              {megabytes(status.totalBytes)}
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
                "Download stopped. Partial files are preserved and can be resumed.")
              : "Use local Accurate transcription when it is ready."}
          </span>
          <Button size="sm" onClick={start}>
            {failed
              ? "Download again"
              : "Download Accurate transcription (661 MB)"}
          </Button>
        </div>
      )}
      <Button size="sm" variant="ghost" onClick={() => setHidden(true)}>
        Hide
      </Button>
    </div>
  );
}
