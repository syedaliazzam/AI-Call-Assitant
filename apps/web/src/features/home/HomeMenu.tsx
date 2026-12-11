/**
 * File: apps/web/src/features/home/HomeMenu.tsx
 * Purpose: The home panel's ⋮ menu (spec S12): the email, Dashboard ↗, Voice profile ("Soon"), Get help ↗,
 *          Private (screen-share protection), Meeting detect ("Soon"), Zoom, Theme and Log out. ADR-0186: the
 *          desktop app's full version ("Paramount AI 1.7.25") and, in an app that reports its updater, "Check for
 *          updates" (the result shows in the panel's update notice).
 * Used by: src/features/home/HomePanel.tsx
 * Depends on: src/core/auth/authClient.ts, src/core/storage/appearancePrefs.ts,
 *             src/features/privacy/usePrivate.ts, src/platform, src/ui (PanelMenu, icons)
 * Architecture: docs/design/paramount-ai-ui-spec.md §3 (S12); ADR-0041, ADR-0042
 */
'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { signOut } from '@/core/auth/authClient';
import {
  clampStep,
  setTheme,
  setZoom,
  ZOOM_RANGE,
  type ThemeChoice,
} from '@/core/storage/appearancePrefs';
import { PRIVATE_LABEL, privateHint, privateNote, usePrivate } from '@/features/privacy/usePrivate';
import { openDashboard } from '@/features/sync/dashboardLink';
import { requestUpdateCheck } from '@/features/updates/useDesktopUpdate';
import { getDesktopInfo, getPlatform } from '@/platform';
import { Info, LayoutDashboard, LifeBuoy, LogOut, RefreshCw, User, Waves } from 'lucide-react';
import { MenuAction, MenuBlock, MenuStepper, MenuSwitch, MenuTheme } from '@/ui/PanelMenu';
import { useIsMac } from '@/ui/useIsMac';

/** The rows' icons. */
const ICON = { size: 18, strokeWidth: 1.75, 'aria-hidden': true } as const;

/**
 * The bridge never changes in a page: nothing to subscribe to.
 *
 * @returns A no-op unsubscribe.
 */
const subscribeNever = () => () => undefined;

/**
 * ADR-0186: the desktop app's version ('' in the browser and on the server).
 *
 * @returns The version.
 */
const desktopVersion = () => getDesktopInfo()?.version ?? '';

/**
 * ADR-0186: whether this desktop app reports its updater (Check for updates).
 *
 * @returns True when it does.
 */
const canCheckUpdates = () => getPlatform().updates !== null;

/** Props for HomeMenu. */
export interface HomeMenuProps {
  /** The signed-in person's email. */
  email: string;
  /** The theme chosen. */
  theme: ThemeChoice;
  /** The UI scale. */
  zoom: number;
  /** Closes the menu (after an action that leaves it). */
  onClose: () => void;
  /** True in the launcher (ADR-0051): Dashboard and Get help open the web app in the browser. */
  launcher?: boolean;
}

/**
 * The menu.
 *
 * @param props See HomeMenuProps.
 * @returns The menu.
 * Rendered by: HomePanel.tsx
 */
export function HomeMenu({ email, theme, zoom, onClose, launcher = false }: HomeMenuProps) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const { state: protection, change: changeProtection } = usePrivate();
  const mac = useIsMac();
  const version = useSyncExternalStore(subscribeNever, desktopVersion, () => '');
  const updatable = useSyncExternalStore(subscribeNever, canCheckUpdates, () => false);

  /** Signs out on this device. The shell keeps this window on the sign-in page. */
  const leave = async () => {
    setLeaving(true);
    await signOut();
    router.replace('/login');
    router.refresh();
  };

  return (
    <div
      role="group"
      aria-label="Home panel menu"
      data-menu="home"
      className="k-anim-menu absolute right-2 top-12 z-30 flex max-h-[calc(100vh-3.5rem)] w-72 flex-col overflow-y-auto rounded-menu bg-ui-surface shadow-modal [-webkit-app-region:no-drag]"
    >
      <MenuBlock>
        <p className="flex min-h-10 items-center gap-2.5 px-3 text-input text-ui-text">
          <User {...ICON} className="shrink-0" />
          <span className="min-w-0 truncate">{email}</span>
        </p>
        <MenuAction
          label="Dashboard"
          icon={<LayoutDashboard {...ICON} />}
          out
          onSelect={() => {
            onClose();
            if (launcher) openDashboard('/');
            else getPlatform().openPagesWindow('/');
          }}
        />
        <MenuAction label="Voice profile" icon={<Waves {...ICON} />} soon />
        <MenuAction
          label="Get help"
          icon={<LifeBuoy {...ICON} />}
          out
          onSelect={() => {
            onClose();
            if (launcher) openDashboard('/help');
            else getPlatform().openPagesWindow('/help');
          }}
        />
        <MenuSwitch
          label={PRIVATE_LABEL}
          info={privateHint(protection, mac)}
          // ADR-0111: on a Mac, while Private is on, the advice to share one window or tab.
          note={privateNote(protection, mac)}
          checked={protection?.on ?? false}
          disabled={!protection?.supported}
          onChange={changeProtection}
        />
        <MenuSwitch
          label="Meeting detect"
          info="Noticing a meeting by itself is on its way."
          soon
          checked={false}
          onChange={() => undefined}
        />
        <MenuStepper
          label="Zoom"
          value={`${Math.round(zoom * 100)}%`}
          canMore={zoom < ZOOM_RANGE.max}
          canLess={zoom > ZOOM_RANGE.min}
          onMore={() => setZoom(clampStep(zoom + ZOOM_RANGE.step, ZOOM_RANGE))}
          onLess={() => setZoom(clampStep(zoom - ZOOM_RANGE.step, ZOOM_RANGE))}
          onReset={() => setZoom(ZOOM_RANGE.default)}
        />
        <MenuTheme value={theme} onChange={(choice) => setTheme(choice, 'dashboard')} />
        {/* ADR-0186: the running version, in full, and Check for updates. */}
        {version && (
          <p
            data-app-version={version}
            className="flex min-h-10 items-center gap-2.5 px-3 text-input text-ui-muted"
          >
            <Info {...ICON} className="shrink-0" />
            <span>Paramount AI {version}</span>
          </p>
        )}
        {updatable && (
          <MenuAction
            label="Check for updates"
            icon={<RefreshCw {...ICON} />}
            onSelect={() => {
              onClose();
              requestUpdateCheck();
            }}
          />
        )}
        <MenuAction
          label={leaving ? 'Logging out…' : 'Log out'}
          icon={<LogOut {...ICON} />}
          danger
          disabled={leaving}
          onSelect={() => void leave()}
        />
      </MenuBlock>
    </div>
  );
}
