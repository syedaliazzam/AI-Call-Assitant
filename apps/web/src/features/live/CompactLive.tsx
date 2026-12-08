/**
 * File: apps/web/src/features/live/CompactLive.tsx
 * Purpose: The overlay's live side: connects CompactView to the live page of the same session over
 *          the session channel, applies its opacity and fade through the platform, sizes the window to
 *          the open panels (v1.1.0), and handles the shortcuts while the overlay itself has focus. In
 *          the desktop overlay window and in the browser's picture-in-picture window.
 * Used by: app/compact/[id]/page.tsx (desktop overlay window),
 *          src/features/live/LiveAnswers.tsx (browser picture-in-picture)
 * Depends on: src/core/live/liveChannel.ts, src/core/storage/overlayPrefs.ts,
 *             src/features/appearance/useAppearance.ts, src/features/privacy/usePrivate.ts, src/platform,
 *             src/features/live/CompactView.tsx, src/features/live/connectionCheck.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §5 (compact view), §7.1; ADR-0029, ADR-0041
 */
'use client';

import type {
  CompassChatState,
  OverlayLayout,
  OverlayPreset,
  OverlayResizeStep,
} from '@kite/shared';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { authClient } from '@/core/auth/authClient';
import {
  openLiveChannel,
  type CompactLevels,
  type CompactState,
  type LiveChannel,
} from '@/core/live/liveChannel';
import {
  getOverlayFade,
  getOverlayControlStyle,
  getOverlayOpacity,
  getOverlayPanels,
  paintedOpacity,
  setOverlayOpacityPref,
  setOverlayControlStyle,
  setOverlayPanels,
  type OverlayPanels,
} from '@/core/storage/overlayPrefs';
import { stepZoom } from '@/core/storage/appearancePrefs';
import { isVoiceCancelKey } from '@/platform/keymap';
import { useAppearance } from '@/features/appearance/useAppearance';
import { usePrivate } from '@/features/privacy/usePrivate';
import { getPlatform } from '@/platform';
import type { CompassPanel } from '@/core/compass/panel';
import { CompactView } from './CompactView';
import { checkResultView, speechModelResult, type CheckResult } from './connectionCheck';
import { openDashboard } from '@/features/sync/dashboardLink';
import type { CompassStore } from './overlay/CompassSide';
import type { LevelStore } from './overlay/parts';

/**
 * ADR-0180 (amended 8 Dec 2026): two Compass key presses this close together (ms) are one press seen twice (the
 * overlay's own listener and the live page), as the desktop platform's DUPLICATE_PRESS_MS for the other keys.
 */
const COMPASS_DUPLICATE_MS = 150;

/** Props for CompactLive. */
export interface CompactLiveProps {
  /** The live session's id (from the URL). */
  sessionId: string;
  /**
   * Close the window when the call ends (default true: the desktop overlay window). Inside a
   * browser picture-in-picture window, 'window' is the main page, so the platform closes it.
   */
  closeOnEnd?: boolean;
  /** The signed-in person's email, when the route knows it; otherwise it is asked for once. */
  email?: string;
  /**
   * Cloud transcription is on (the server has a Deepgram key), so the on-device speech model is
   * optional. Unknown in the browser's picture-in-picture overlay: the check then uses its own
   * token-endpoint result instead.
   */
  cloudStt?: boolean;
}

/**
 * Nothing to subscribe to: the OS does not change during a page's life.
 *
 * @returns An unsubscribe function that does nothing.
 */
const subscribeNever = () => () => {};

/**
 * Whether the shortcuts use ⌘ (macOS). Server render: not a Mac.
 *
 * @returns True on macOS.
 */
const isMac = () => getPlatform().hotkeyModifier() === '⌘';

/**
 * Creates the store the level bars read, so the levels redraw only them.
 *
 * @returns The store, and how to give it new levels.
 * Called from: CompactLive
 */
function createLevelStore(): LevelStore & {
  /** Gives it new levels. */
  set: (levels: CompactLevels) => void;
} {
  let current: CompactLevels = { you: 0, them: 0 };
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (levels) => {
      current = levels;
      for (const listener of listeners) listener();
    },
  };
}

/**
 * ADR-0166: creates the store the Compass pieces read, so a Compass update redraws only them (never the answers).
 *
 * @returns The store, and how to give it a new card.
 * Called from: CompactLive
 */
function createCompassStore(): CompassStore & {
  /** Gives it a new card. */
  set: (panel: CompassPanel | null) => void;
} {
  let current: CompassPanel | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (panel) => {
      current = panel;
      for (const listener of listeners) listener();
    },
  };
}

function createCompassChatStore() {
  let current: CompassChatState = { enabled: false, status: 'idle', messages: [], draft: '' };
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (state: CompassChatState) => {
      current = state;
      for (const listener of listeners) listener();
    },
  };
}

/**
 * The overlay, connected to the live page of the same session.
 *
 * @param props See CompactLiveProps.
 * @returns The view.
 * Rendered by: app/compact/[id]/page.tsx
 */
export function CompactLive({ sessionId, closeOnEnd = true, email, cloudStt }: CompactLiveProps) {
  const [state, setState] = useState<CompactState | null>(null);
  const [askedEmail, setAskedEmail] = useState<string | null>(null);
  const { state: protection, change: changeProtection } = usePrivate();
  const [opacity, setOpacity] = useState(getOverlayOpacity);
  const [controlStyle, changeControlStyle] = useState(getOverlayControlStyle);
  const [fade] = useState(getOverlayFade);
  const [panels, setPanels] = useState<OverlayPanels>(() => ({
    ...getOverlayPanels(),
    transcript: false,
  }));
  const [compassHotkey, setCompassHotkey] = useState(0);
  // ADR-0180 (amended 8 Dec 2026): when the last Compass key press was taken (performance.now()), so one press that
  // arrives both here and through the live page counts once.
  const lastCompassPress = useRef(-Infinity);
  /**
   * One press of the Compass key: CompactView opens, swaps or closes the side chat (when Compass is on).
   * Called from: the overlay's own key listener below; the live page's compassKeyCount (effect below)
   */
  const pressCompass = useCallback(() => {
    const now = performance.now();
    if (now - lastCompassPress.current < COMPASS_DUPLICATE_MS) return;
    lastCompassPress.current = now;
    setCompassHotkey((count) => count + 1);
  }, []);
  // The pointer is over the overlay: a state (not a ref) so the panel's background opacity
  // re-paints when fading is on and the pointer comes and goes (ADR-0033). It starts false: the
  // overlay opens without the pointer on it (v1.0.2 started it true, which kept the panel solid).
  const [hovered, setHovered] = useState(false);
  const [connectionCheck, setConnectionCheck] = useState<Record<string, CheckResult> | null>(null);
  const channel = useRef<LiveChannel | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const levels = useMemo(() => createLevelStore(), []);
  const compass = useMemo(() => createCompassStore(), []);
  const compassChat = useMemo(() => createCompassChatStore(), []);
  // The latest state, for the shortcut handler (added once).
  const stateRef = useRef<CompactState | null>(null);
  useEffect(() => {
    stateRef.current = state;
  });
  // ADR-0180 (amended 8 Dec 2026): the desktop app's global key (and the key while the live tab has focus) arrives at
  // the live page, which counts it; a new count is one press. The first count seen is only remembered.
  const seenCompassKeys = useRef<number | null>(null);
  const compassKeys = state?.compassKeyCount;
  useEffect(() => {
    if (compassKeys === undefined) return;
    const seen = seenCompassKeys.current;
    seenCompassKeys.current = compassKeys;
    if (seen !== null && compassKeys > seen) pressCompass();
  }, [compassKeys, pressCompass]);
  // The desktop shell can place, resize and reshape the see-through window (1.0.2+, ADR-0035).
  const placement = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().overlayPlacement(),
    () => false,
  );
  const mac = useSyncExternalStore(subscribeNever, isMac, () => false);
  const windowControls = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().overlayWindowControls(),
    () => false,
  );
  const iconMode = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().overlayIconMode(),
    () => false,
  );
  // v1.3.0 (ADR-0056): the six positions (desktop 1.3.0); the position says which way panels open.
  const positions = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().overlayPositions(),
    () => false,
  );
  const [position, setPosition] = useState<OverlayPreset | null>(null);
  useEffect(() => {
    if (!positions) return;
    const platform = getPlatform();
    const stop = platform.onOverlayPosition(setPosition);
    void platform.getOverlayPosition().then((preset) => {
      if (preset) setPosition(preset);
    });
    return stop;
  }, [positions]);
  // The call's theme (v1.3.0: dark until chosen), not the dashboard's.
  const { theme, resolved, zoom, fontScale } = useAppearance('call', closeOnEnd);

  useEffect(() => {
    const link = openLiveChannel(sessionId);
    channel.current = link;
    link.onState(setState);
    link.onLevels(levels.set);
    link.onCompass(compass.set);
    link.onCompassChat(compassChat.set);
    // Ask the live page for what it shows now (it answers with a state update).
    link.send({ type: 'hello' });
    return () => {
      link.close();
      channel.current = null;
    };
  }, [sessionId, levels, compass, compassChat]);

  // The picture-in-picture window has no route of its own to give the email. It is only for the menu.
  useEffect(() => {
    if (email !== undefined) return;
    let active = true;
    authClient
      .getSession()
      .then((result) => {
        if (active) setAskedEmail(result.data?.user.email ?? null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [email]);

  // ADR-0033: the opacity dims only the panels' background, not the window; the text stays opaque.
  // The window itself is kept fully opaque (older shells could dim it; set it back once). The
  // background opacity painted now is the chosen value; with fading on, more see-through away from
  // the pointer (v1.0.3, ADR-0039: never more solid, so a change always shows at once).
  const panelAlpha = paintedOpacity(opacity, fade, hovered);
  useEffect(() => {
    getPlatform().setOverlayOpacity(1);
  }, []);

  // The shortcuts while the overlay has focus (the page's window: the picture-in-picture window's
  // own document in a browser). Answer and Screenshot reach this only when another app holds the
  // global shortcut.
  useEffect(() => {
    const target = root.current?.ownerDocument.defaultView;
    if (!target) return;
    const stopKeys = getPlatform().listenForFocusedHotkeys(target, (action) => {
      // ADR-0123: Ctrl+Shift+Space answers the user's own last spoken question; ADR-0082: Ctrl+Alt+Enter is the
      // screenshot and voice question (the live page listens).
      if (action === 'chat') channel.current?.send({ type: 'own-question' });
      else if (action === 'screenshot-send') {
        channel.current?.send({ type: 'voice', screenshot: true });
      } else if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-reset') {
        // ADR-0082: the ⋮ menu's Zoom, one step (every window follows the shared setting).
        stepZoom(action);
      } else if (action === 'voice-cancel') channel.current?.send({ type: 'voice-cancel' });
      else if (action === 'script-bar') {
        // Ctrl+Alt+S with the overlay focused: the live page holds the switch (v1.0.2).
        channel.current?.send({ type: 'script-bar', on: !(stateRef.current?.scriptBar ?? false) });
      } else if (action === 'click-through') {
        // v1.3.2: Ctrl+Alt+X with the overlay focused (another app holds it globally): the live page
        // holds the switch.
        channel.current?.send({
          type: 'click-through',
          on: !(stateRef.current?.clickThrough ?? false),
        });
      } else if (action === 'click-through-off') {
        // ADR-0055 (amended 26 Nov 2026): the tray's "Turn click-through off" only ever turns it off.
        channel.current?.send({ type: 'click-through', on: false });
      } else if (action === 'ask-kite') {
        // ADR-0122: the overlay's chat bar opens (the live page counts it, as for the global key). ADR-0082 to
        // ADR-0122 Ask AI opened in its own window here.
        channel.current?.send({ type: 'open-chat' });
      } else if (action === 'compass') {
        pressCompass();
      } else if (action === 'record') {
        // Desktop 1.5.0 (ADR-0068): Ctrl+Alt+R with the overlay focused: the bars ask Start or Stop.
        channel.current?.send({ type: 'record-prompt' });
      } else if (action !== 'transcript') channel.current?.send({ type: action });
    });
    // ADR-0082: Escape with the overlay focused cancels a voice question while it listens (a menu that is
    // open closes first: CompactView's own Escape). ADR-0123: Voice mode is gone, so nothing else to turn off.
    const onKey = (event: KeyboardEvent) => {
      // ADR-0107: an Escape that closed a menu is not also a voice cancel.
      if (!isVoiceCancelKey(event) || event.defaultPrevented) return;
      if (!stateRef.current?.dictating) return;
      channel.current?.send({ type: 'voice-cancel' });
    };
    target.addEventListener('keydown', onKey);
    return () => {
      stopKeys();
      target.removeEventListener('keydown', onKey);
    };
    // pressCompass never changes (useCallback without inputs), so this still runs once.
  }, [pressCompass]);

  // The call ended: close this window shortly (the live page also asks the shell to close it).
  useEffect(() => {
    if (!state?.ended || !closeOnEnd) return;
    const timer = setTimeout(() => window.close(), 1_500);
    return () => clearTimeout(timer);
  }, [state?.ended, closeOnEnd]);

  const changePanels = useCallback((next: OverlayPanels) => {
    setPanels(next);
    setOverlayPanels(next);
  }, []);
  // ADR-0107: stable functions, so CompactView's Click-through effects (which list them) do not run on every
  // state update: a new function each render gave the keyboard back on every new line, and the shell's
  // blur then closed an open menu.
  const clickThrough = useCallback(
    (through: boolean) => getPlatform().setOverlayClickThrough(through),
    [],
  );
  const releaseFocus = useCallback(() => getPlatform().releaseOverlayFocus(), []);
  const runConnectionCheck = useCallback(async () => {
    const check: Record<string, CheckResult> = {};
    try {
      check['app server'] = (await fetch('/login', { method: 'HEAD', cache: 'no-store' })).ok;
    } catch {
      check['app server'] = false;
    }
    try {
      check['token endpoint'] = (
        await fetch('/api/stt/token', { method: 'POST', cache: 'no-store' })
      ).ok;
    } catch {
      check['token endpoint'] = false;
    }
    try {
      check['speech provider'] =
        (await fetch('https://api.eu.deepgram.com', { method: 'HEAD', mode: 'no-cors' })).type ===
        'opaque';
    } catch {
      check['speech provider'] = false;
    }
    // With cloud transcription on the model is only a fallback: missing is neutral, not a Fail.
    // Without the route's flag (picture-in-picture), a token that could be minted means cloud is on.
    const cloud = cloudStt ?? check['token endpoint'] === true;
    let modelReady = false;
    try {
      modelReady = (await getPlatform().accurate?.status())?.state === 'ready';
    } catch {
      modelReady = false;
    }
    check['speech model'] = speechModelResult(modelReady, cloud);
    try {
      check.microphone = !!navigator.mediaDevices?.getUserMedia;
    } catch {
      check.microphone = false;
    }
    check['system audio'] =
      getPlatform().kind === 'desktop' || !!navigator.mediaDevices?.getDisplayMedia;
    setConnectionCheck(check);
  }, [cloudStt]);

  return (
    <div ref={root} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <CompactView
        state={state}
        protection={protection}
        mac={mac}
        email={email ?? askedEmail}
        {...(iconMode
          ? { onMove: (dx: number, dy: number) => getPlatform().moveOverlay(dx, dy) }
          : {})}
        glass={windowControls}
        panels={panels}
        onPanels={changePanels}
        theme={theme}
        resolvedTheme={resolved}
        zoom={zoom}
        fontScale={fontScale}
        levels={levels}
        compass={compass}
        compassChat={compassChat}
        compassHotkey={compassHotkey}
        onCompassChat={(command) => channel.current?.send(command)}
        onCommand={(command) => channel.current?.send(command)}
        onMode={(mode) => getPlatform().setOverlayMode(mode)}
        onLayout={(layout: OverlayLayout) => getPlatform().setOverlayLayout(layout)}
        // ADR-0055: clicks pass through the gaps to the app behind (desktop 1.3.0).
        {...(windowControls
          ? {
              onClickThrough: clickThrough,
              // v1.3.2: a click on a panel's button gives the keyboard back to the app behind.
              onReleaseFocus: releaseFocus,
            }
          : {})}
        {...(placement
          ? {
              onResize: (step: OverlayResizeStep) => getPlatform().resizeOverlay(step),
              onPlace: (preset: OverlayPreset) => getPlatform().placeOverlay(preset),
            }
          : {})}
        {...(positions
          ? {
              position,
              onPosition: (preset: OverlayPreset) => getPlatform().setOverlayPosition(preset),
            }
          : {})}
        // ADR-0051: the dashboard is the web app, in the system browser.
        onDashboard={() => openDashboard('/')}
        onHelp={() => openDashboard('/help')}
        onConnectionCheck={() => void runConnectionCheck()}
        onEditSession={() => openDashboard(`/sessions/${sessionId}/edit`)}
        onProtection={changeProtection}
        windowSettings={{
          opacity,
          panelAlpha,
          onOpacity: (value: number) => {
            setOpacity(value);
            setOverlayOpacityPref(value);
          },
          controlStyle,
          onControlStyle: (value) => {
            changeControlStyle(value);
            setOverlayControlStyle(value);
          },
        }}
      />
      {connectionCheck && (
        <div
          role="dialog"
          aria-label="Connection check"
          className="absolute inset-x-3 bottom-3 z-40 rounded-control border border-ui-border bg-ui-surface p-3 text-sm text-ui-text shadow-modal"
        >
          <div className="mb-2 flex items-center justify-between">
            <strong>Connection check</strong>
            <button type="button" onClick={() => setConnectionCheck(null)}>
              Close
            </button>
          </div>
          {Object.entries(connectionCheck).map(([name, result]) => {
            const view = checkResultView(result);
            return (
              <div key={name} className="flex justify-between">
                <span>{name}</span>
                <span className={view.className}>{view.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
