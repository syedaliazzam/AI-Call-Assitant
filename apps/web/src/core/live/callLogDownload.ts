/**
 * File: apps/web/src/core/live/callLogDownload.ts
 * Purpose: ADR-0145: the call log as a file the user can send: this device's last calls (callTimings.ts), each with
 *          its summary, the running call included (it is saved every 30 s, and this page's own copy is newer
 *          still). Ids, codes, counts and times only: no words, questions, answers, audio or device names.
 *          The same file from Settings → Transcription and from the call itself (the overlay's ⋮ menu), so it also
 *          works in the desktop app, whose Settings open in the browser (another storage).
 * Used by: src/features/settings/CallTimingLog.tsx, src/features/live/CompactView.tsx (the ⋮ menu)
 * Depends on: src/core/live/callTimings.ts
 * Architecture: docs/decisions/ADR-0145-readable-call-diagnostics.md; ADR-0069, ADR-0076
 */
import { callTimings, summarizeCall, type CallTimingLog } from './callTimings';

/** The file's kind, in the file. */
export const CALL_LOG_KIND = 'paramount-ai-call-timings';

/** The file's version: 2 added the trace (ADR-0076); 3 the light trace on every call and running calls (ADR-0145). */
export const CALL_LOG_VERSION = 3;

/** The downloaded file. */
export interface CallLogFile {
  /** CALL_LOG_KIND. */
  kind: string;
  /** CALL_LOG_VERSION. */
  version: number;
  /** When it was made (Unix ms). */
  exportedAt: number;
  /** The calls, newest first, each with its summary. */
  calls: { summary: ReturnType<typeof summarizeCall>; call: CallTimingLog }[];
}

/**
 * The calls to put in the file: the saved ones, with this page's running call (newer than its last save) in place
 * of its saved copy.
 *
 * @param saved   The saved calls (callTimings.saved()).
 * @param current This page's running call, or null.
 * @returns The calls, newest first.
 * Called from: callLogFile(); tests
 */
export function callsForLog(
  saved: readonly CallTimingLog[],
  current: CallTimingLog | null,
): CallTimingLog[] {
  const rest = current ? saved.filter((call) => call.startedAt !== current.startedAt) : [...saved];
  return [...(current ? [current] : []), ...rest].sort((a, b) => b.startedAt - a.startedAt);
}

/**
 * Builds the file.
 *
 * @param calls The calls (callsForLog()).
 * @param now   The time (default Date.now()).
 * @returns The file's content.
 * Called from: downloadCallLog(); tests
 */
export function callLogFile(calls: readonly CallTimingLog[], now = Date.now()): CallLogFile {
  return {
    kind: CALL_LOG_KIND,
    version: CALL_LOG_VERSION,
    exportedAt: now,
    calls: calls.map((call) => ({ summary: summarizeCall(call), call })),
  };
}

/**
 * Hands this device's call log to the browser (or the desktop app) as a JSON download.
 *
 * @param doc The document to make the link in (default the page's; the overlay passes its own window's).
 * @returns How many calls the file holds (0: nothing was downloaded).
 * Called from: CallTimingLog.tsx, CompactView.tsx
 */
export function downloadCallLog(doc: Document = document): number {
  const calls = callsForLog(callTimings.saved(), callTimings.current());
  if (calls.length === 0) return 0;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(callLogFile(calls))], { type: 'application/json' }),
  );
  const link = doc.createElement('a');
  link.href = url;
  link.download = `paramount-ai-call-log-${new Date().toISOString().slice(0, 16).replace(':', '')}.json`;
  link.click();
  // The download has started; the URL is no longer needed.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return calls.length;
}
