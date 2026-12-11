/**
 * File: apps/web/src/features/updates/UpdateNotice.tsx
 * Purpose: ADR-0186: the small update notice at the top of the desktop home panel's sessions. New desktop apps
 *          (Windows 1.7.25 / Mac 1.8.22): "Downloading update N %", "Update ready (version X)" with Restart to
 *          update (disabled with "Finish your call first" during a call or Drive upload), and the result of Check
 *          for updates. Older apps: "A newer version is available" with the steps for that system and a download
 *          link. Never in the browser, never a system notification (ADR-0131), never blocking: it can be closed.
 * Used by: src/features/home/Launcher.tsx
 * Depends on: ./useDesktopUpdate.ts, src/core/updates/notice.ts, src/features/session-setup/labels.ts, src/ui/Button.tsx
 * Architecture: docs/architecture/kite-architecture-v3.1.md §10 (installation); ADR-0186
 */
'use client';

import { useState } from 'react';
import { behindSteps, type UpdateNoticeView } from '@/core/updates/notice';
import { DESKTOP_DOWNLOAD_URL, MAC_RELEASE_PAGE_URL } from '@/features/session-setup/labels';
import { Button } from '@/ui/Button';
import { useDesktopUpdate } from './useDesktopUpdate';

/** The notice's box: the home panel's notice style (CallMovedNotice, RecordingSavedNotice). */
const BOX =
  'mx-3 mb-2 flex shrink-0 flex-col gap-2 rounded-control border border-ui-border bg-ui-surface p-3 text-[13px] text-ui-text';

/**
 * "version 1.7.26", or nothing when the version is not known.
 *
 * @param version The version or null.
 * @returns The words.
 */
function versionWords(version: string | null): string {
  return version ? ` (version ${version})` : '';
}

/**
 * The update notice.
 *
 * @returns The notice, or nothing.
 * Rendered by: Launcher.tsx (above "Your sessions")
 */
export function UpdateNotice() {
  const update = useDesktopUpdate();
  const [restarting, setRestarting] = useState(false);
  const { view } = update;
  if (view.kind === 'none') return null;

  /** Restart to update; the app quits, installs and opens again. */
  const restart = async () => {
    setRestarting(true);
    const result = await update.restart();
    // 'waiting' (a call or upload started meanwhile) or 'none': the state says why; the button comes back.
    if (result !== 'installing') setRestarting(false);
  };

  return (
    <div role="status" aria-live="polite" data-update-notice={view.kind} className={BOX}>
      <NoticeBody view={view} restarting={restarting} onRestart={() => void restart()} />
      {(view.kind === 'up-to-date' ||
        view.kind === 'error' ||
        view.kind === 'unavailable' ||
        view.kind === 'behind') && (
        <div className="flex justify-end gap-2">
          {view.kind === 'error' && (
            <Button size="sm" variant="secondary" onClick={update.check}>
              Try again
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={update.dismiss}>
            {view.kind === 'behind' ? 'Later' : 'Close'}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The words (and the Restart to update button) for one view.
 *
 * @param props.view       What to show.
 * @param props.restarting True once Restart to update was pressed and the app is quitting.
 * @param props.onRestart  Restart to update.
 * @returns The body.
 * Rendered by: UpdateNotice
 */
function NoticeBody({
  view,
  restarting,
  onRestart,
}: {
  /** What to show. */
  view: Exclude<UpdateNoticeView, { kind: 'none' }>;
  /** True while the app restarts. */
  restarting: boolean;
  /** Restart to update. */
  onRestart: () => void;
}) {
  switch (view.kind) {
    case 'checking':
      return <p>Checking for updates…</p>;
    case 'downloading':
      return (
        <div className="flex flex-col gap-1.5">
          <p>
            Downloading update{view.version ? ` ${view.version}` : ''} · {view.percent}%
          </p>
          <div
            role="progressbar"
            aria-label="Update download"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={view.percent}
            className="h-1 overflow-hidden rounded-full bg-ui-subtle"
          >
            <div className="h-full bg-ui-accent-fill" style={{ width: `${view.percent}%` }} />
          </div>
        </div>
      );
    case 'ready':
      return (
        <div className="flex items-center justify-between gap-3">
          <p>
            <strong className="font-semibold">Update ready{versionWords(view.version)}.</strong>{' '}
            {view.disabledReason ?? 'Restart to use it.'}
          </p>
          <Button
            size="sm"
            variant="primary"
            disabled={view.disabledReason !== null || restarting}
            title={view.disabledReason ?? undefined}
            onClick={onRestart}
          >
            {restarting ? 'Restarting…' : 'Restart to update'}
          </Button>
        </div>
      );
    case 'up-to-date':
      return <p>You’re up to date (version {view.running}).</p>;
    case 'error':
      return (
        <p>
          Couldn’t check for updates. Check your internet connection and try again.
          {view.code ? <span className="text-ui-muted"> ({view.code})</span> : null}
        </p>
      );
    case 'unavailable':
      return (
        <p>This copy of Paramount AI doesn’t update itself (a test copy or the Microsoft Store).</p>
      );
    case 'behind':
      return (
        <div className="flex flex-col gap-1.5">
          <p>
            <strong className="font-semibold">Paramount AI {view.latest} is available</strong>{' '}
            <span className="text-ui-muted">(you have {view.running}).</span> It installs when the
            app quits:
          </p>
          <ol className="list-decimal space-y-1 pl-5">
            {behindSteps(view.os, view.running).map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="text-ui-muted">
            Still on {view.running} after that?{' '}
            <a
              className="text-ui-text underline underline-offset-2"
              href={
                view.os === 'mac'
                  ? MAC_RELEASE_PAGE_URL
                  : new URL(DESKTOP_DOWNLOAD_URL, globalThis.location.origin).toString()
              }
              target="_blank"
              rel="noopener noreferrer"
            >
              Download the latest version
            </a>
          </p>
        </div>
      );
  }
}
