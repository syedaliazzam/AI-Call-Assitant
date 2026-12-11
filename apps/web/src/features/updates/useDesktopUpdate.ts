/**
 * File: apps/web/src/features/updates/useDesktopUpdate.ts
 * Purpose: ADR-0186: the state behind the desktop home panel's update notice. In a new desktop app it follows the
 *          app's own updater (getUpdateState / onUpdateState) and passes Check for updates and Restart to update
 *          on; in an older one it asks the server for the newest published version once and compares. In the
 *          browser it does nothing. The ⋮ menu's "Check for updates" reaches it through requestUpdateCheck().
 * Used by: src/features/updates/UpdateNotice.tsx
 * Depends on: React, src/core/updates (latest.ts, notice.ts), src/platform (getPlatform, getDesktopInfo)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §10 (installation); ADR-0186
 */
'use client';

import type { DesktopOs, DesktopRestartResult, DesktopUpdateState } from '@kite/shared';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { latestDesktopVersions } from '@/core/updates/latest';
import { updateNotice, type UpdateNoticeView } from '@/core/updates/notice';
import { getDesktopInfo, getPlatform } from '@/platform';

/** How long the result of a Check for updates stays on screen, ms. */
export const MANUAL_RESULT_MS = 10_000;

/** The ⋮ menu's "Check for updates" listeners (the notice that runs the check). */
const checkListeners = new Set<() => void>();

/**
 * ADR-0186: asks the update notice to check for updates now (the home panel's ⋮ menu).
 *
 * Called from: src/features/home/HomeMenu.tsx
 */
export function requestUpdateCheck(): void {
  for (const listener of checkListeners) listener();
}

/**
 * Never changes during a page (the bridge is fixed), so nothing to subscribe to.
 *
 * @returns A no-op unsubscribe.
 */
const subscribeNever = () => () => undefined;

/**
 * The desktop app's version, or '' in the browser and while rendering on the server.
 *
 * @returns The version.
 */
const runningVersion = () => getDesktopInfo()?.version ?? '';

/**
 * The desktop app's system, or '' in the browser and on the server.
 *
 * @returns The system.
 */
const runningOs = (): DesktopOs | '' => getDesktopInfo()?.os ?? '';

/**
 * Whether this desktop app reports its own updater (Windows 1.7.25 / Mac 1.8.22 and later).
 *
 * @returns True when it does.
 */
const hasUpdater = () => getPlatform().updates !== null;

/** What useDesktopUpdate() gives the notice. */
export interface DesktopUpdate {
  /** What to show. */
  view: UpdateNoticeView;
  /** The version running ('' in the browser). */
  running: string;
  /** True when the app reports its own updater (Check for updates is possible). */
  canCheck: boolean;
  /** Check for updates now (shows the result for MANUAL_RESULT_MS). */
  check: () => void;
  /** Restart to update. */
  restart: () => Promise<DesktopRestartResult>;
  /** Hides the notice for this window (the "behind" notice and a manual result). */
  dismiss: () => void;
}

/**
 * ADR-0186: the update notice's state.
 *
 * @returns See DesktopUpdate.
 * Called from: src/features/updates/UpdateNotice.tsx
 */
export function useDesktopUpdate(): DesktopUpdate {
  const running = useSyncExternalStore(subscribeNever, runningVersion, () => '');
  const os = useSyncExternalStore(subscribeNever, runningOs, () => '' as const);
  const canCheck = useSyncExternalStore(subscribeNever, hasUpdater, () => false);
  const [state, setState] = useState<DesktopUpdateState | null>(null);
  const [latest, setLatest] = useState<string | null>(null);
  const [manualAt, setManualAt] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);

  // A new app: follow its updater. An older one: the newest published version, asked once per page.
  useEffect(() => {
    if (!os) return;
    const host = getPlatform().updates;
    if (host) {
      let active = true;
      const stop = host.subscribe((next) => {
        if (active) setState(next);
      });
      host
        .get()
        .then((next) => {
          if (active) setState(next);
        })
        .catch(() => undefined);
      return () => {
        active = false;
        stop();
      };
    }
    let active = true;
    void latestDesktopVersions().then((versions) => {
      if (active && os !== 'linux') setLatest(versions[os]);
    });
    return () => {
      active = false;
    };
  }, [os]);

  // A manual check's result goes away by itself after a while.
  useEffect(() => {
    if (manualAt === null) return;
    const timer = setTimeout(() => setManualAt(null), MANUAL_RESULT_MS);
    return () => clearTimeout(timer);
  }, [manualAt]);

  const check = useCallback(() => {
    const host = getPlatform().updates;
    if (!host) return;
    setDismissed(false);
    setManualAt(Date.now());
    void host
      .check()
      .then((next) => {
        setState(next);
        // The result stays for MANUAL_RESULT_MS from when it arrived.
        setManualAt(Date.now());
      })
      .catch(() => undefined);
  }, []);

  // The ⋮ menu's "Check for updates".
  useEffect(() => {
    checkListeners.add(check);
    return () => {
      checkListeners.delete(check);
    };
  }, [check]);

  const restart = useCallback(async (): Promise<DesktopRestartResult> => {
    const host = getPlatform().updates;
    return host ? host.restart().catch(() => 'none' as const) : 'none';
  }, []);

  const view: UpdateNoticeView =
    !os || !running
      ? { kind: 'none' }
      : updateNotice({
          os,
          running,
          state,
          latest,
          manual: manualAt !== null && !dismissed,
          dismissed,
        });
  return {
    view,
    running,
    canCheck,
    check,
    restart,
    dismiss: () => {
      setDismissed(true);
      setManualAt(null);
    },
  };
}
