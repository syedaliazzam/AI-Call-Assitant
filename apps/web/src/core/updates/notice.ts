/**
 * File: apps/web/src/core/updates/notice.ts
 * Purpose: ADR-0186: what the desktop home panel's update notice shows, decided without React. A new app
 *          (Windows 1.7.25 / Mac 1.8.22 and later) reports its own updater state: "Downloading update N %",
 *          "Update ready (version X)" with Restart to update (disabled with "Finish your call first" during a call
 *          or Drive upload), and the result of Check for updates. An older app cannot, so its running version is
 *          compared with the newest published one and, when it is behind, the notice says how to update on that
 *          system (quit from the tray or menu bar, open again) with a download link as a fallback.
 * Used by: src/features/updates/useDesktopUpdate.ts, src/features/updates/UpdateNotice.tsx; tests
 * Depends on: @kite/shared (DesktopUpdateState, DesktopOs types)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §10 (installation); ADR-0186
 */
import type { DesktopOs, DesktopUpdateState } from '@kite/shared';

/**
 * Compares two x.y.z versions number by number (a missing or non-numeric part counts as 0).
 *
 * @param a One version, for example '1.7.9'.
 * @param b The other, for example '1.7.24'.
 * @returns A negative number when a is older, 0 when equal, positive when a is newer.
 * Called from: updateNotice(); tests
 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    v
      .split(/[.+-]/)
      .slice(0, 3)
      .map((part) => (/^\d+$/.test(part) ? Number(part) : 0));
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The words on a disabled Restart to update during a call (also used for a Drive upload's wording). */
export const FINISH_CALL_TEXT = 'Finish your call first';

/** The words on a disabled Restart to update while Drive uploads are left. */
export const FINISH_UPLOAD_TEXT = 'Finish the Drive upload first';

/** What the notice shows. */
export type UpdateNoticeView =
  | {
      /** Nothing to show. */
      kind: 'none';
    }
  | {
      /** Check for updates was pressed and the app is asking the feed. */
      kind: 'checking';
    }
  | {
      /** A newer version is downloading. */
      kind: 'downloading';
      /** The newer version, when known. */
      version: string | null;
      /** Progress, 0 to 100. */
      percent: number;
    }
  | {
      /** A newer version is downloaded: Restart to update. */
      kind: 'ready';
      /** The newer version, when known. */
      version: string | null;
      /** Why the button is disabled now (a call or an upload), or null when it can be pressed. */
      disabledReason: string | null;
    }
  | {
      /** Check for updates found nothing newer. */
      kind: 'up-to-date';
      /** The version running. */
      running: string;
    }
  | {
      /** Check for updates failed. */
      kind: 'error';
      /** The short code the app gave, or null. */
      code: string | null;
    }
  | {
      /** This copy does not update itself (a test run or the Microsoft Store). */
      kind: 'unavailable';
    }
  | {
      /** An older app that cannot report its updater: a newer version is published. */
      kind: 'behind';
      /** The version running. */
      running: string;
      /** The newest published version. */
      latest: string;
      /** The system, for the steps. */
      os: DesktopOs;
    };

/** What updateNotice() decides from. */
export interface UpdateNoticeInput {
  /** The system the app runs on. */
  os: DesktopOs;
  /** The app's running version. */
  running: string;
  /** The app's update state, or null for an app too old to report it. */
  state: DesktopUpdateState | null;
  /** The newest published version for this system, or null when unknown. */
  latest: string | null;
  /** True after the user pressed Check for updates (its result is shown, then cleared). */
  manual: boolean;
  /** True when the user closed the "behind" notice in this window. */
  dismissed: boolean;
}

/**
 * ADR-0186: what the update notice shows.
 *
 * @param input See UpdateNoticeInput.
 * @returns The view (kind 'none' for nothing).
 * Called from: src/features/updates/UpdateNotice.tsx; tests
 */
export function updateNotice(input: UpdateNoticeInput): UpdateNoticeView {
  const { state } = input;
  if (!state) {
    // An older app: only the published version can tell it is behind.
    if (input.dismissed || !input.latest || input.os === 'linux') return { kind: 'none' };
    return compareVersions(input.running, input.latest) < 0
      ? { kind: 'behind', running: input.running, latest: input.latest, os: input.os }
      : { kind: 'none' };
  }
  switch (state.phase) {
    case 'ready':
      return { kind: 'ready', version: state.version, disabledReason: restartBlockedBy(state) };
    case 'downloading':
      return { kind: 'downloading', version: state.version, percent: state.percent ?? 0 };
    case 'checking':
      return input.manual ? { kind: 'checking' } : { kind: 'none' };
    case 'up-to-date':
      return input.manual ? { kind: 'up-to-date', running: state.running } : { kind: 'none' };
    case 'error':
      return input.manual ? { kind: 'error', code: state.error } : { kind: 'none' };
    case 'unavailable':
      return input.manual ? { kind: 'unavailable' } : { kind: 'none' };
    case 'idle':
      return { kind: 'none' };
  }
}

/**
 * ADR-0186: why Restart to update cannot be pressed now: never during a call or while Drive uploads are left
 * (the app refuses too; this only says so).
 *
 * @param state The app's update state.
 * @returns FINISH_CALL_TEXT, FINISH_UPLOAD_TEXT, or null when the restart may go ahead.
 * Called from: updateNotice(); tests
 */
export function restartBlockedBy(state: Pick<DesktopUpdateState, 'busy'>): string | null {
  if (state.busy === 'call') return FINISH_CALL_TEXT;
  if (state.busy === 'upload') return FINISH_UPLOAD_TEXT;
  return null;
}

/**
 * ADR-0186: the steps an older app's user follows to install a newer version. An older app installs a
 * downloaded update only when it really quits (its window has no taskbar button or Dock icon, so closing it
 * may leave it running in the tray), so the steps quit it from the tray or menu bar and open it again.
 *
 * @param os      The system.
 * @param running The version running (Windows 1.7.24 and Mac 1.8.20 have "Restart to update" in the tray or
 *                menu bar).
 * @returns The steps, in order.
 * Called from: src/features/updates/UpdateNotice.tsx; tests
 */
export function behindSteps(os: DesktopOs, running: string): string[] {
  if (os === 'mac') {
    return [
      compareVersions(running, '1.8.20') === 0
        ? 'Click the Paramount AI icon in the menu bar and choose Restart to update, or Quit Paramount AI.'
        : 'Click a Paramount AI window, then press ⌘Q to quit (or open Activity Monitor, select Paramount AI and click Quit).',
      'Wait about a minute, then open Paramount AI again from Applications.',
    ];
  }
  return [
    compareVersions(running, '1.7.24') >= 0
      ? 'Right-click the Paramount AI icon by the clock (it may be under ^) and choose Restart to update. If it is not there, choose Quit Paramount AI.'
      : 'Right-click the Paramount AI icon by the clock (it may be under ^) and choose Quit Paramount AI.',
    'Wait about a minute, then open Paramount AI again from the Start menu.',
  ];
}
