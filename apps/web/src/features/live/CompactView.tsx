/**
 * File: apps/web/src/features/live/CompactView.tsx
 * Purpose: The overlay (the compact live view; spec S13–S16, ADR-0029, ADR-0041): separate pieces rather
 *          than one window-sized panel. Bar 1 (status, Rec, Chat, Auto answer and Click-through toggles, move,
 *          compact, timer, ⋮ and Exit; ADR-0082: no Answer or Screenshot buttons, the shortcuts do those;
 *          ADR-0122: Chat is back and opens the chat bar right under bar 1, overlay/ChatBar.tsx), then bar 2,
 *          the transcript bar (ADR-0118, like ParakeetAI: always there during
 *          a call, always the live words as phrase chips, with the level, Clear and expand buttons;
 *          StatusBar.tsx), then the call's current warning in a slim line of its own (WarningLine.tsx; it
 *          shared bar 2's line from ADR-0082 to ADR-0118), then the panels: the full transcript opens under
 *          bar 2 (it no longer replaces it). The answer panel opens by itself when an
 *          answer starts; with both panels open they sit side by side when the window is wide enough, and
 *          stack when it is not. Compact shrinks everything to an icon. The panels are see-through with
 *          the opacity setting, and are remembered. The script bar (v1.0.2) replaces all of it with one
 *          slim bar. Presentational: CompactLive.tsx gives it the state.
 * Used by: src/features/live/CompactLive.tsx (desktop overlay window; browser picture-in-picture)
 * Depends on: src/core/live/liveChannel.ts (types), @kite/shared, src/core/storage (overlayPrefs,
 *             appearancePrefs), src/features/live/overlay/*
 * Architecture: docs/design/paramount-ai-ui-spec.md §3 (S13–S16);
 *               docs/architecture/kite-architecture-v3.1.md §5, §4 (protection);
 *               ADR-0029, ADR-0041, ADR-0045
 *
 * Bar 1 is the window's drag handle (the desktop window has no frame); its buttons opt out. Nothing
 * here calls focus() on its own: updates never take the keyboard from the meeting; clicking into a box
 * does.
 *
 * ADR-0055: the empty space around and between the pieces is marked data-gap; in desktop 1.3.0 clicks
 * there pass through to the app behind the overlay (overlay/useClickThrough.ts).
 *
 * v1.3.2: the panels are as tall as what they show (up to the height the window allows), and the page
 * tells the shell that height (OverlayLayout.contentHeight), so the window is exactly its visible box;
 * the space beside a narrower panel stays a gap. A click on a panel's button gives the keyboard back to
 * the app that had it (onReleaseFocus). Click-through mode (W, ⋮ or Ctrl+Alt+X, held by the live page):
 * ADR-0055 (amended 26 Nov 2026): the whole overlay passes every click to the app behind (the bars, the chat
 * bar, the script bar, the panels and W's spot), nothing in it reacts to the pointer, and bar 1 shows a hint
 * that takes no clicks ("Click-through on — press Ctrl+Alt+X to turn off"). While another app holds that
 * shortcut, the bars keep their clicks as before (v1.3.2), so W can turn it off.
 *
 * ADR-0056 (desktop 1.3.0): the overlay sits at one of six positions. On the bottom row everything is
 * mirrored: bar 1 at the bottom edge, the chat bar and bar 2 above it, the panels above them, and the
 * menus open upward (theme.css .k-overlay-up); the window grows upward to fit them. The ⋮ menu has the
 * Position grid, and Ctrl+Alt+T turns the transcript on or off while the bars have focus.
 *
 * 1.6.3 (ADR-0075): on the bottom row the panels sit on the bars, as they hang from them on the top row
 * (they were at the top of the window, with empty space between them and the bars, which also kept the
 * window from shrinking to them); stacked panels are mirrored too, the transcript nearest the bars.
 * Auto answer moved to bar 1, so there is no floating Auto answer pill. The panels' look and the
 * opacity setting are unchanged (ADR-0033).
 *
 * ADR-0085: the transcript (left) and the answer (right) sit side by side from 600 CSS px wide, with a
 * divider between them (overlay/PanelSplit.tsx; remembered per device); below that they stack. A panel open
 * alone fills the width. (ADR-0118 removed bar 1's Transcript switch: bar 2's level and expand buttons and
 * Ctrl+Alt+T open and close the full transcript.)
 *
 * ADR-0094: bar 1's model chip and the ⋮ menu's Model row switch the answer model (Fast / Smart) for the
 * next answers; once the live page has switched, a short toast says so under bar 1 (above it on the bottom
 * row), and the window grows for it as it does for a menu.
 *
 * ADR-0105 (desktop 1.7.1): with an answer shown, the answer panel is at least its default height (a typical
 * answer with no scrolling; overlay/answerHeight.ts), grows with a longer answer up to what the shell allows
 * (70 % of the work area) and, while the same answer shows, never shrinks (no jumping as it streams); the next
 * answer fits again. Any open menu closes on a press outside it (the closing press triggers nothing), when the
 * window loses focus, on Esc, or when an item is chosen (overlay/usePopupDismiss.ts, LiveMenu.tsx).
 *
 * ADR-0113 (reverses ADR-0085's "a panel open alone fills the width"): the pieces sit in one column as wide as
 * bar 1's natural width (up to the window's), so bar 1 never stretches and never gives way because the answer
 * was resized; bar 2, the warnings and the panels' area are exactly that wide. The answer panel (with the
 * transcript beside it, as one block) has its own width, a share of the bars' width (never wider, so the
 * window never has to grow for it) and never narrower than its button strip; its corner grip changes it (the
 * window's width never changes; up and down still sets the window's height). The column and the panels line
 * up by the position's column: left positions on the left edge, centre ones centred, right ones on the right
 * edge (overlay/panelWidth.ts). The transcript open alone still fills the bars' width.
 *
 * ADR-0115: until the user drags the grip, the answer open alone is 62 % of the bars' width (a reading
 * column; it was the bars' whole width), and the transcript and the answer side by side keep the bars' width
 * (overlay/panelWidth.ts panelsShare()). A dragged width is remembered and used for both, as before.
 *
 * ADR-0124 (like ParakeetAI): with the transcript and the answer side by side they are always the same height:
 * the answer sizes itself and the transcript copies its height (--k-pair-height) and scrolls inside itself
 * ("Scroll to bottom" when scrolled up); the window follows the answer alone. Opening the transcript puts it on
 * the answer's left without changing the height (the held height ignores the transcript side by side).
 *
 * 27 Nov 2026 (ADR-0124 and ADR-0119 amended, like ParakeetAI): the answer, alone or with the transcript, lines up
 * by the position's column again (left, centre, right). Opening the transcript opens the answer beside it. The
 * pair is one row about 1.4 × bar 1's width (at least 720 CSS px, never wider than the window), and the window
 * grows for it and narrows back afterwards through the shell's resize steps, with the bars held at their width
 * (overlay/usePairWindow.ts). The pair stacks only in a window under 600 CSS px that cannot grow.
 *
 * ADR-0166 (Compass): while Compass is in the call the overlay has a left side with "Compass | Transcript" tabs
 * (the tabs switch them; the green transcript button and Ctrl+Alt+T, from any app, show or hide the whole left side:
 * ADR-0173), collapsible to a 44 px strip. Under 1,500 px of screen one tab at a time
 * sits beside the answer; wider, Compass, the transcript and the answer sit side by side. The Compass pieces read
 * their own store (overlay/CompassSide.tsx), so its updates never re-render the answer. Without Compass nothing here
 * changes.
 *
 * An older desktop shell (1.1.0) has a fixed height for "no panels open" and cannot make an icon. So the
 * page tells every shell how tall its bars are (OverlayLayout.popupHeight, which any shell from 1.1.0
 * honours), and compact collapses to bar 1 where there is no icon.
 *
 * ADR-0187: the status row carries the private Compass call status pill; a click opens Compass, and a stale status
 * sends the 'status' command (a status-only request on the live page).
 */
'use client';

import {
  overlayRow,
  type OverlayLayout,
  type OverlayMode,
  type OverlayPreset,
  type OverlayResizeStep,
  type ShareProtectionState,
} from '@kite/shared';
import type { CompassChatState } from '@kite/shared';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import type { CompactCommand, CompactState, CompassChatCommand } from '@/core/live/liveChannel';
import {
  THEME_DEFAULTS,
  type ResolvedTheme,
  type ThemeChoice,
} from '@/core/storage/appearancePrefs';
import {
  getOverlayPanelsWidth,
  getOverlaySplit,
  getOverlayWindowSize,
  OVERLAY_OPACITY,
  setOverlayWindowSize,
  setOverlaySplit,
  type OverlayPanels,
  type OverlayControlStyle,
  type OverlayWindowSize,
} from '@/core/storage/overlayPrefs';
import type { CompassCommand } from '@/core/compass/panel';
import {
  COMPASS_STRIP_WIDTH,
  getCompassCollapsed,
  getCompassWidth,
  setCompassCollapsed,
  setCompassWidth,
} from '@/core/storage/compassPanelPrefs';
import type { AnswerModel } from '@/core/storage/types';
import { isTranscriptKey } from '@/platform/keymap';
import {
  answerHoldKey,
  answerPanelMinHeight,
  holdHeight,
  neededPanelHeight,
  type HeldHeight,
} from './overlay/answerHeight';
import { AnswerPreferencesSheet } from './overlay/AnswerPreferencesSheet';
import { ChatBar } from './overlay/ChatBar';
import {
  AnswerStrip,
  CompassDivider,
  CompassSide,
  CompassStrip,
  LeftTabs,
  NO_COMPASS,
  useCompassPresent,
  useCompassShown,
  type CompassStore,
  type LeftTab,
} from './overlay/CompassSide';
import { DisplaySheet } from './overlay/DisplaySheet';
import { ControlBar, type DeviceList } from './overlay/ControlBar';
import { DevicePicker } from './overlay/DevicePicker';
import { pressRecPill, RecordPopover } from './overlay/RecordControls';
import { usePrivateOffWhileRecording } from './PrivateOffWarning';
import { IconMode } from './overlay/IconMode';
import { LiveMenu } from './overlay/LiveMenu';
import {
  modelOf,
  ModelPopover,
  modelRefusedToast,
  modelSwitchToast,
  modelOff,
} from './overlay/ModelChoice';
import { downloadCallLog } from '@/core/live/callLogDownload';
import { OverlayAnswer } from './overlay/OverlayAnswer';
import { clampDockedSplit, PanelSplit } from './overlay/PanelSplit';
import {
  columnAlignClass,
  gripSide,
  overlayColumn,
  PAIR_ROW_MIN,
  panelsShare,
  panelsWidthStyle,
} from './overlay/panelWidth';
import { ownResizeObserver, pieceClass, type LevelStore } from './overlay/parts';
import { PanelResizeGrips } from './overlay/ResizeGrips';
import { ScriptBar } from './overlay/ScriptBar';
import { StatusBar } from './overlay/StatusBar';
import { statusMessage } from './overlay/statusLine';
import { TranscriptPanel } from './overlay/TranscriptPanel';
import { BARS_ATTRIBUTE, GAP_ATTRIBUTE, useClickThrough } from './overlay/useClickThrough';
import { usePairWindow } from './overlay/usePairWindow';
import { usePopupDismiss } from './overlay/usePopupDismiss';
import { WarningLine } from './overlay/WarningLine';
import { CompassChatPanel } from './overlay/CompassChatPanel';
import { toggleCompassSlot } from './overlay/compassSlot';

type CompassChatStore = {
  /** Returns current state. */
  get: () => CompassChatState;
  /** Subscribes to state changes. */
  subscribe: (listener: () => void) => () => void;
};

/** The overlay's window-level settings (desktop app; a browser window cannot do these). */
export interface OverlayWindowSettings {
  /** The chosen panel-background opacity, 0.4–1 (ADR-0033). */
  opacity: number;
  /** The opacity to paint right now: with fading on, lower when the pointer is elsewhere. */
  panelAlpha: number;
  /** Sets the opacity. */
  onOpacity: (value: number) => void;
  /** The explicit, persistent labelled/icon-only bar presentation. */
  controlStyle?: OverlayControlStyle;
  /** Changes the bar presentation only by user choice. */
  onControlStyle?: (value: OverlayControlStyle) => void;
}

/** Props for CompactView. */
export interface CompactViewProps {
  /** What to show (null until the live page answers). */
  state: CompactState | null;
  /** Protection (null where it does not apply, for example a browser). */
  protection: ShareProtectionState | null;
  /** Sends a command to the live page. */
  onCommand: (command: CompactCommand) => void;
  /** Turns protection on or off (desktop). */
  onProtection?: (on: boolean) => void;
  /** True on macOS (for the shortcuts' spoken names). */
  mac?: boolean;
  /** The signed-in person's email, once known. */
  email?: string | null | undefined;
  /** Opacity; undefined where the window cannot do it (a browser). */
  windowSettings?: OverlayWindowSettings;
  /**
   * Tells the window which shape the overlay has (desktop: it changes size): full, collapsed to its
   * controls bar, the icon, or the script bar with or without its input (v1.0.2, ADR-0035).
   */
  onMode?: (mode: OverlayMode) => void;
  /** Tells the window which panels are open, so it fits them (desktop 1.1.0+, ADR-0041). */
  onLayout?: (layout: OverlayLayout) => void;
  /** Resizes the window from an edge (desktop 1.0.2+: the see-through window has no frame). */
  onResize?: (step: OverlayResizeStep) => void;
  /**
   * ADR-0203: listens for the window being resized by its own top or bottom border (desktop), so the open panel follows
   * it. Returns a function that stops listening.
   */
  onEdgeDrag?: (handler: (step: OverlayResizeStep) => void) => () => void;
  /** Moves the window to a preset place at its default size (desktop 1.0.2+). */
  onPlace?: (preset: OverlayPreset) => void;
  /**
   * The overlay's position (desktop 1.3.0, ADR-0056): on the bottom row the panels open above the bars.
   * Null until the shell says; absent where there are no positions.
   */
  position?: OverlayPreset | null;
  /** Puts the overlay at one of the six positions (the ⋮ grid; desktop 1.3.0). */
  onPosition?: (preset: OverlayPreset) => void;
  /** Moves the window by a distance; given only where the shell can make the icon (1.2.0). */
  onMove?: ((dx: number, dy: number) => void) | undefined;
  /** Opens the dashboard, where this app has a separate window for it (desktop 1.1.0+, a browser). */
  onDashboard?: () => void;
  /** Opens the user guide, likewise. */
  onHelp?: () => void;
  /** Runs the read-only connection check dialog. */
  onConnectionCheck?: () => void;
  /** Opens Edit session, likewise. */
  onEditSession?: () => void;
  /** True for the see-through panels (the desktop window); otherwise they are solid. */
  glass?: boolean;
  /** Which panels are open. */
  panels: OverlayPanels;
  /** Opens or closes panels (remembered). */
  onPanels: (panels: OverlayPanels) => void;
  /** The theme chosen. */
  theme?: ThemeChoice;
  /** The theme to paint (a solid picture-in-picture window stays dark). */
  resolvedTheme?: ResolvedTheme;
  /** The overlay's text size. */
  fontScale?: number;
  /** Where the live levels come from. */
  levels?: LevelStore;
  /** ADR-0166: where the Compass pieces read what to show (absent: no Compass). */
  compass?: CompassStore;
  /** Manual private Compass chat state. */
  compassChat?: CompassChatStore;
  /** Sends a manual Compass chat command to the live page. */
  onCompassChat?: (command: CompassChatCommand) => void;
  /** Incremented by the desktop's Ctrl+Alt+C / Cmd+Opt+C focused shortcut. */
  compassHotkey?: number;
  /** Puts text on the clipboard (tests pass a fake). */
  copy?: (text: string) => Promise<void>;
  /**
   * Lets clicks pass through the transparent gaps (desktop 1.3.0, ADR-0055); absent where the window is
   * solid or the shell cannot.
   */
  onClickThrough?: (through: boolean) => void;
  /**
   * v1.3.2: gives the keyboard back to the app behind after a click on a panel's button (desktop 1.3.2;
   * absent where the window cannot).
   */
  onReleaseFocus?: () => void;
}

/** Which floating list or menu is open. */
type Popup = DeviceList | 'menu' | 'preferences' | 'display' | 'record' | 'record-notice' | 'model';

/**
 * The most a menu may ask the desktop app's window to grow, in DIPs: the shell refuses a larger request
 * outright (MAX_POPUP_HEIGHT in apps/desktop/src/windows.ts, every version so far), and then the window does
 * not grow at all and the menu is cut off. Asked for at most this, the window grows as far as the screen allows.
 */
export const OVERLAY_MAX_POPUP_HEIGHT = 900;

/** ADR-0094: how long the model toast stays, ms (the --k-toast-ms token's 3 s, spec §1 motion). */
export const MODEL_TOAST_MS = 3_000;

/**
 * ADR-0113: a piece under bar 1 (bar 2, a warning, the panels' area) is exactly as wide as bar 1: it fills the
 * bars' column without widening it (w-0: its own content never counts toward the column's width, which is
 * bar 1's natural width up to the window's). Until ADR-0113 every bar filled the window up to 980 CSS px.
 */
const UNDER_BAR = 'w-0 min-w-full';

/** Stable width shared by the script/status rows; narrower displays may clamp it. */
export const OVERLAY_BARS_WIDTH = 700;

/** Panel height limits as a share of the visible display and room left for the bars. */
const PANEL_HEIGHT = { min: 200, default: 330, displayShare: 0.7, barsReserve: 150 } as const;

/**
 * Keeps a panel height usable on the current display.
 *
 * @param height      Requested height in CSS pixels.
 * @param availHeight Visible display height in CSS pixels.
 * @returns A height between 200 px and the smaller of 70% of the display or the room below the bars.
 * Called from: CompactView initialization and panel resizing.
 */
export function clampPanelHeight(height: number, availHeight: number): number {
  const maximum = Math.max(
    PANEL_HEIGHT.min,
    Math.min(availHeight * PANEL_HEIGHT.displayShare, availHeight - PANEL_HEIGHT.barsReserve),
  );
  return Math.round(Math.max(PANEL_HEIGHT.min, Math.min(maximum, height)));
}

/**
 * Reads a persisted layout size and reduces its height when the current display is short.
 *
 * @param layout Persisted layout to read.
 * @returns The saved/default size fitted to the visible display.
 * Called from: CompactView state initialization.
 */
function initialWindowSize(
  layout: Parameters<typeof getOverlayWindowSize>[0],
): OverlayWindowSize | null {
  const size = getOverlayWindowSize(layout);
  if (!size) return null;
  const availHeight = typeof screen === 'undefined' ? 768 : screen.availHeight;
  return { ...size, height: clampPanelHeight(size.height, availHeight) };
}

/**
 * ADR-0113: how wide the answer panel must be to show its button strip whole, as a share of the bars'
 * width: its max-content width (the strip; the text below it is size-contained and wraps), measured with both
 * boxes in the page's client coordinates.
 *
 * @param panel The answer panel.
 * @param bars  The bars' column.
 * @returns The share (0 when the bars have no width yet).
 * Called from: CompactView (the minimum width effect, the grip's drag)
 */
function answerMinShare(panel: HTMLElement, bars: HTMLElement): number {
  const barsWidth = bars.getBoundingClientRect().width;
  if (!(barsWidth > 0)) return 0;
  return answerMinWidth(panel) / barsWidth;
}

/**
 * ADR-0113: the answer panel's smallest width (its button strip whole), in client coordinates: its
 * max-content width, measured by sizing it so for one synchronous layout and putting it back.
 *
 * @param panel The answer panel.
 * @returns The width.
 * Called from: answerMinShare(), CompactView (the grip's drag)
 */
function answerMinWidth(panel: HTMLElement): number {
  const { width, flex } = panel.style;
  panel.style.width = 'max-content';
  panel.style.flex = 'none';
  const measured = panel.getBoundingClientRect().width;
  panel.style.width = width;
  panel.style.flex = flex;
  return measured;
}

/**
 * How far an element's top is below the top of the page, whatever it sits inside.
 *
 * @param element The element.
 * @returns The distance, in the page's own pixels (before the UI scale).
 * Called from: extentOf()
 */
function topOf(element: HTMLElement): number {
  let top = 0;
  for (let at: HTMLElement | null = element; at; at = at.offsetParent as HTMLElement | null) {
    top += at.offsetTop;
  }
  return top;
}

/**
 * How much of the window an element needs, from the edge the overlay grows from: from the top down to
 * its bottom, or (on the bottom row, ADR-0056) from the bottom up to its top.
 *
 * @param element The element.
 * @param up      True on the bottom row.
 * @param height  The page's height, in its own pixels.
 * @returns The distance, in the page's own pixels (before the UI scale).
 * Called from: CompactView
 */
function extentOf(element: HTMLElement, up: boolean, height: number): number {
  return up ? height - topOf(element) : topOf(element) + element.scrollHeight;
}

/**
 * ADR-0107: how much of the window a floating menu, sheet or toast needs to show all it holds: its content
 * (scrollHeight) and its borders, from the edge the overlay grows from. On the bottom row the visible box
 * was measured before, which the menu's own max height had already squeezed (the ⋮ menu showed two rows),
 * and the 2 px of borders were never counted (a scrollbar showed in every menu at rest).
 *
 * @param element The floating element (its own box scrolls when it is too tall).
 * @param up      True on the bottom row.
 * @param height  The page's height, in its own pixels.
 * @returns The distance, in the page's own pixels (before the UI scale).
 * Called from: CompactView (the popup height effect)
 */
export function popupExtentOf(element: HTMLElement, up: boolean, height: number): number {
  const borders = element.offsetHeight - element.clientHeight;
  const full = element.scrollHeight + Math.max(0, borders);
  return up ? height - topOf(element) - element.offsetHeight + full : topOf(element) + full;
}

/**
 * How much of the window a panel would need to show everything it holds (v1.3.2): its extent now plus
 * what its scroll areas (data-scroll) hide. Measured from what is there, so a window that is already
 * smaller than the content still learns how tall it should be.
 *
 * @param panel  The panel.
 * @param up     True on the bottom row.
 * @param height The page's height, in its own pixels.
 * @returns The distance, in the page's own pixels (before the UI scale).
 * Called from: CompactView
 */
function naturalExtentOf(panel: HTMLElement, up: boolean, height: number): number {
  if (panel.hasAttribute('data-fixed-panel')) {
    const before = up ? height - topOf(panel) - panel.offsetHeight : topOf(panel);
    return before + panel.offsetHeight;
  }
  const hidden = [...panel.querySelectorAll<HTMLElement>('[data-scroll]')].reduce(
    (sum, scroller) => sum + Math.max(0, scroller.scrollHeight - scroller.clientHeight),
    0,
  );
  // ADR-0105: the answer panel's default height (data-min-height), which a window still shorter than it
  // cannot show yet: the window is asked for it too.
  const minHeight = Number(panel.dataset.minHeight ?? 0) || 0;
  // What lies between the panel and the edge the overlay grows from (the bars, the panels before it).
  const before = up ? height - topOf(panel) - panel.offsetHeight : topOf(panel);
  return before + neededPanelHeight(panel.offsetHeight, hidden, minHeight);
}

/**
 * ADR-0107: whether the open panels are stacked one above the other (both open, under 600 CSS px).
 *
 * @param area   The panels' area.
 * @param panels Its panels.
 * @returns True when there are two panels in a column.
 * Called from: CompactView (the height effect)
 */
function stackedPanels(area: HTMLElement, panels: readonly HTMLElement[]): boolean {
  return panels.length > 1 && getComputedStyle(area).flexDirection.startsWith('column');
}

/**
 * ADR-0107: how much of the window stacked panels need: from the edge the overlay grows from to the far
 * edge of the farthest panel, plus what every panel still hides (each one's own need, its default height
 * included). Measuring each panel alone and taking the largest left the stack short by the other panel's
 * hidden part (the transcript was squeezed to ~10 px under a 1.7.1 answer).
 *
 * @param panels The stacked panels.
 * @param up     True on the bottom row.
 * @param height The page's height, in its own pixels.
 * @returns The distance, in the page's own pixels (before the UI scale).
 * Called from: CompactView (the height effect)
 */
function stackedExtentOf(panels: readonly HTMLElement[], up: boolean, height: number): number {
  const far = Math.max(
    ...panels.map((panel) => (up ? height - topOf(panel) : topOf(panel) + panel.offsetHeight)),
  );
  const missing = panels.reduce((sum, panel) => {
    const hidden = [...panel.querySelectorAll<HTMLElement>('[data-scroll]')].reduce(
      (total, scroller) => total + Math.max(0, scroller.scrollHeight - scroller.clientHeight),
      0,
    );
    const minHeight = Number(panel.dataset.minHeight ?? 0) || 0;
    return sum + neededPanelHeight(panel.offsetHeight, hidden, minHeight) - panel.offsetHeight;
  }, 0);
  return far + missing;
}

/**
 * How the panels' area lays out its panels (1.6.3, ADR-0075). Top row: they hang from the bars, side by
 * side from 600 CSS px (ADR-0085; 900 before) or stacked below that (the transcript first). Bottom row: mirrored, so they sit on
 * the bars: side by side along the bottom, or stacked upward with the transcript nearest the bars. ADR-0119: 600 px
 * of the window (the root, container "overlay"), not of the panels' block, which since ADR-0113 was never wider
 * than bar 1 and so stacked in every 640 px window.
 *
 * @param both True when both panels are open.
 * @param up   True on the bottom row (ADR-0056).
 * @returns The area's flex classes.
 * Called from: CompactView
 */
export function panelsLayout(both: boolean, up: boolean): string {
  if (!both) return up ? 'items-end' : 'items-start';
  return up
    ? 'flex-col-reverse @min-[600px]/overlay:flex-row @min-[600px]/overlay:items-end'
    : 'flex-col @min-[600px]/overlay:flex-row @min-[600px]/overlay:items-start';
}

/** ADR-0166: from this much screen (CSS px) Compass, the transcript and the answer sit side by side. */
export const COMPASS_WIDE_SCREEN = 1_500;

/** ADR-0166: the answer's least width beside Compass, CSS px (its min-w class below). */
const ANSWER_BESIDE_COMPASS = 420;

/** ADR-0166: Compass's height when it is open alone, CSS px (27rem, its h class below). */
const COMPASS_ALONE_HEIGHT = 432;

/** ADR-0166: the transcript's least width, CSS px. */
const TRANSCRIPT_MIN = 240;

/** ADR-0166: the gaps and dividers of a row, CSS px. */
const ROW_GAPS = 24;

/** v1.3.2: the window's height follows the content in steps of this many pixels (fewer resizes). */
const CONTENT_STEP = 8;

/** v1.3.2: what a click lands on to give the keyboard back afterwards (buttons, switches, links). */
const RELEASING = 'button, a, [role="switch"], [role="menuitem"]';
const subscribeNever = () => () => {};
const EMPTY_COMPASS_CHAT: CompassChatState = {
  enabled: false,
  status: 'idle',
  messages: [],
  draft: '',
};
const emptyCompassChat = () => EMPTY_COMPASS_CHAT;

/**
 * The overlay.
 *
 * @param props See CompactViewProps.
 * @returns The view.
 * Rendered by: CompactLive.tsx
 */
export function CompactView(props: CompactViewProps) {
  const { state, onCommand, mac = false, panels, onPanels, onMove } = props;
  const compassChatState = useSyncExternalStore(
    props.compassChat?.subscribe ?? subscribeNever,
    props.compassChat?.get ?? emptyCompassChat,
    emptyCompassChat,
  );
  const [compassChatOpen, setCompassChatOpen] = useState(false);
  const manualCompass = compassChatState.enabled;
  // ADR-0182 (C-19): whether Transcript was in the side slot when Compass opened (put back when it closes).
  const transcriptBeforeChat = useRef(false);
  const previousCompassHotkey = useRef(props.compassHotkey ?? 0);
  useEffect(() => {
    const next = props.compassHotkey ?? 0;
    if (next !== previousCompassHotkey.current) {
      previousCompassHotkey.current = next;
      if (manualCompass) {
        // The same rule as the toolbar button and ×: closing puts back what the slot held before.
        const slot = toggleCompassSlot({
          chatOpen: compassChatOpen,
          transcript: panels.transcript,
          transcriptBefore: transcriptBeforeChat.current,
        });
        transcriptBeforeChat.current = slot.transcriptBefore;
        onPanels({ ...panels, transcript: slot.transcript });
        // The native shortcut arrives as an external event; synchronise the shared slot after that event.
        setCompassChatOpen(slot.chatOpen);
      }
    }
  }, [props.compassHotkey, manualCompass, onPanels, panels, compassChatOpen]);
  // 1.5.2 (ADR-0070): a screen recording with Private off: a warning bar, and a hint on the Rec pill.
  const privateOff = usePrivateOffWhileRecording(state?.recording);
  // ADR-0085: Private off during the call (where it can be on), recording or not: an amber line.
  const privateOffInCall =
    props.protection?.supported === true && !props.protection.on && !privateOff.visible;
  const { levels, copy } = props;
  const glass = props.glass ?? false;
  const fontScale = props.fontScale ?? 1;
  const [popup, setPopup] = useState<Popup | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [icon, setIcon] = useState(false);
  // Clear hides the words on screen at once; the live page keeps them out from then on.
  const [scriptInput, setScriptInput] = useState(false);
  const [neededHeight, setNeededHeight] = useState(0);
  // ADR-0085: the transcript's share of the width side by side (the divider; remembered per device).
  // ADR-0113: the panels' own width, a share of the bars' width (the answer's corner grip; remembered per
  // device), and the share the answer panel's button strip needs (measured; the width never goes under it).
  // ADR-0115: null until the user drags the grip; the default then depends on the panels open (panelsShare()).
  const [panelsWidth] = useState<number | null>(getOverlayPanelsWidth);
  const [stripShare, setStripShare] = useState(0);
  // ADR-0113: the bars' column (as wide as bar 1), bar 1's own box (its lists float from it), the answer panel.
  const barsColumn = useRef<HTMLDivElement>(null);
  const barsBlock = useRef<HTMLDivElement>(null);
  const answerPanel = useRef<HTMLDivElement>(null);
  const transcriptPanel = useRef<HTMLDivElement>(null);
  const [answerWindowSize, setAnswerWindowSize] = useState<OverlayWindowSize | null>(() =>
    initialWindowSize('answer'),
  );
  const [transcriptWindowSize, setTranscriptWindowSize] = useState<OverlayWindowSize | null>(() =>
    initialWindowSize('transcript'),
  );
  const [pairWindowSize, setPairWindowSize] = useState<OverlayWindowSize | null>(() =>
    initialWindowSize('both'),
  );
  useEffect(() => {
    const view = root.current?.ownerDocument.defaultView;
    if (!view) return;
    const fitHeights = () => {
      const fit = (size: OverlayWindowSize | null): OverlayWindowSize | null =>
        size ? { ...size, height: clampPanelHeight(size.height, view.screen.availHeight) } : null;
      setAnswerWindowSize(fit);
      setTranscriptWindowSize(fit);
      setPairWindowSize(fit);
    };
    fitHeights();
    view.addEventListener('resize', fitHeights);
    return () => view.removeEventListener('resize', fitHeights);
  }, []);
  const [pairSplit, setPairSplit] = useState(getOverlaySplit);
  const pairWidth = pairWindowSize?.width ?? 1000;
  const dockedSplit = clampDockedSplit(pairSplit, pairWidth);
  const panelResizeStart = useRef<Partial<Record<'answer' | 'transcript', OverlayWindowSize>>>({});
  const pairResizeStart = useRef(pairWidth);
  // ADR-0113: the grip's drag while it runs: where it started, the width then, and its limits.
  const popupElement = useRef<HTMLDivElement>(null);
  const barsEnd = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  // Desktop 1.5.0 (ADR-0068): the Rec pill, whose popover sits under it (its left edge, measured when
  // the popover opens).
  const recButton = useRef<HTMLButtonElement>(null);
  const [recLeft, setRecLeft] = useState(6);
  // ADR-0094: the model chip, whose popover sits under it, and the toast after a switch.
  const modelButton = useRef<HTMLButtonElement>(null);
  const [modelLeft, setModelLeft] = useState(6);
  const toastElement = useRef<HTMLParagraphElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // v1.3.2: the panels' area, measured for the window's height.
  const panelsArea = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState<number | undefined>(undefined);
  // ADR-0105: the content height held for the answer shown (it only grows while that answer shows).
  const answerHeld = useRef<HeldHeight | null>(null);

  /**
   * One step of a panel's resize by its grips (or, ADR-0203, by the window's own border).
   *
   * @param which   The panel ('transcript' is also the Compass chat, which takes its place).
   * @param step    The step: the distance since the drag started.
   * @param forward Whether the window's height is sent to the shell; false when the system already resizes it
   *                (ADR-0203: the window's own border).
   */
  const resizePanel = (which: 'answer' | 'transcript', step: OverlayResizeStep, forward = true) => {
    const onResize = forward ? props.onResize : undefined;
    const element = which === 'answer' ? answerPanel.current : transcriptPanel.current;
    if (!element) return;
    if (step.phase === 'start') {
      panelResizeStart.current[which] = {
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
      };
      if (panels.answer && panels.transcript) {
        pairResizeStart.current = panelsArea.current?.getBoundingClientRect().width ?? pairWidth;
      }
      if (onResize) {
        if (step.edge.includes('s') || step.edge.includes('n'))
          onResize({ ...step, edge: step.edge.includes('s') ? 's' : 'n', dx: 0 });
      }
      return;
    }
    const start = panelResizeStart.current[which];
    if (!start) return;
    const horizontal = step.edge.includes('e') ? step.dx : step.edge.includes('w') ? -step.dx : 0;
    const vertical = step.edge.includes('s') ? step.dy : step.edge.includes('n') ? -step.dy : 0;
    const page = root.current;
    const availableHeight = page?.ownerDocument.defaultView?.screen?.availHeight ?? 768;
    const widthLimit = Math.max(
      360,
      (page?.ownerDocument.defaultView?.screen?.availWidth ?? 1200) - 32,
    );
    const size = {
      width: Math.max(
        which === 'answer' ? 360 : 240,
        Math.min(widthLimit, start.width + horizontal),
      ),
      height: clampPanelHeight(start.height + vertical, availableHeight),
    };
    if (panels.answer && panels.transcript) {
      if (vertical && onResize)
        onResize({ ...step, edge: step.edge.includes('s') ? 's' : 'n', dx: 0 });
      const pairSize = {
        width: Math.max(600, Math.min(widthLimit, pairResizeStart.current + horizontal)),
        height: vertical ? size.height : (pairWindowSize?.height ?? PANEL_HEIGHT.default),
      };
      if (horizontal || vertical) setPairWindowSize(pairSize);
      if (step.phase === 'end') {
        setOverlayWindowSize('both', pairSize);
        delete panelResizeStart.current[which];
      }
      return;
    }
    if (vertical && onResize) {
      onResize({ ...step, edge: step.edge.includes('s') ? 's' : 'n', dx: 0 });
    }
    if (which === 'answer') setAnswerWindowSize(size);
    else setTranscriptWindowSize(size);
    if (step.phase === 'end') {
      setOverlayWindowSize(which, size);
      delete panelResizeStart.current[which];
    }
  };
  // ADR-0056: the bottom row mirrors the overlay, so it grows upward from the bars.
  const up = props.position ? overlayRow(props.position) === 'bottom' : false;
  // Native growth follows the screen position, while the visible bars and panels stay centred in that window.
  const column = overlayColumn(props.position);
  // ADR-0166: Compass, when it is in the call: its width and collapse (per device), and whether the screen has room
  // for Compass, the transcript and the answer side by side.
  const compass = props.compass ?? NO_COMPASS;
  const compassPresent = useCompassPresent(compass) && !state?.ended;
  // Turned off for this call (⋮): the overlay is exactly as without it, but for the ⋮ switch.
  const compassShown = useCompassShown(compass);
  const compassIn = !manualCompass && compassShown && compassPresent;
  const [compassWidth, setWidth] = useState(getCompassWidth);
  const [compassCollapsed, setCollapsedCompass] = useState(() => getCompassCollapsed(mac));
  // ADR-0173: the whole left side hidden (the green transcript button, Ctrl+Alt+T), and whether the transcript was
  // open then, so the same press brings back what was there.
  const [leftHidden, setLeftHidden] = useState(false);
  const transcriptBefore = useRef(false);
  const [wideScreen, setWideScreen] = useState(false);
  useEffect(() => {
    const view = root.current?.ownerDocument.defaultView;
    const page = root.current?.clientWidth ?? 0;
    if (!compassIn || !view || !(page > 0)) return;
    const scale = view.innerWidth / page;
    setWideScreen((view.screen?.availWidth ?? 0) / (scale || 1) >= COMPASS_WIDE_SCREEN);
  }, [compassIn]);
  // What the left side shows: the strip; Compass (alone on a narrow screen, beside the transcript on a wide one); the
  // transcript with the tabs over it. Without Compass: the transcript as ever.
  const stripOpen = compassIn && compassCollapsed && !leftHidden;
  const compassOpen =
    compassIn && !compassCollapsed && !leftHidden && (wideScreen || !panels.transcript);
  const tabsOnTranscript = compassIn && !compassCollapsed && panels.transcript && !wideScreen;
  const sideOpen = panels.transcript || compassOpen || compassChatOpen;
  const rowMin = compassOpen
    ? compassWidth +
      ANSWER_BESIDE_COMPASS +
      ROW_GAPS +
      (panels.transcript ? TRANSCRIPT_MIN + ROW_GAPS : 0)
    : compassIn && panels.transcript
      ? TRANSCRIPT_MIN +
        ANSWER_BESIDE_COMPASS +
        ROW_GAPS +
        (stripOpen ? COMPASS_STRIP_WIDTH + 6 : 0)
      : undefined;
  const pairRowMin = rowMin === undefined ? undefined : Math.max(PAIR_ROW_MIN, rowMin);
  /**
   * ADR-0166: collapses Compass to its strip, or opens it (remembered).
   *
   * @param next True for the strip.
   */
  const collapseCompass = (next: boolean) => {
    setCollapsedCompass(next);
    setCompassCollapsed(next);
  };
  /**
   * ADR-0166: opens a tab of the left side (on a wide screen Compass stays and the transcript opens or closes).
   *
   * @param tab The tab.
   */
  const openTab = (tab: LeftTab) => {
    if (wideScreen) openTranscript(tab === 'transcript' ? !panels.transcript : false);
    else openTranscript(tab === 'transcript');
  };
  /**
   * ADR-0173: shows or hides the WHOLE left side (Compass and the transcript together). Shown again, it is as it was:
   * the tab that was open, or Compass beside the transcript on a wide screen. Without Compass: the transcript as ever.
   */
  const toggleLeft = () => {
    if (manualCompass) {
      if (compassChatOpen) {
        setCompassChatOpen(false);
        onPanels({ ...panels, transcript: true });
      } else if (panels.transcript) onPanels({ ...panels, transcript: false });
      else onPanels({ ...panels, transcript: true });
      return;
    }
    if (!compassIn) {
      openTranscript(!panels.transcript);
      return;
    }
    if (compassOpen || panels.transcript) {
      transcriptBefore.current = panels.transcript;
      setLeftHidden(true);
      if (panels.transcript) openTranscript(false);
      return;
    }
    setLeftHidden(false);
    if (transcriptBefore.current) openTranscript(true);
    else if (compassCollapsed) collapseCompass(false);
    transcriptBefore.current = false;
  };
  /** ADR-0182 (C-19): opens Compass in the side slot, or closes it and puts back what was there before. */
  const toggleCompassChat = () => {
    const slot = toggleCompassSlot({
      chatOpen: compassChatOpen,
      transcript: panels.transcript,
      transcriptBefore: transcriptBeforeChat.current,
    });
    transcriptBeforeChat.current = slot.transcriptBefore;
    onPanels({ ...panels, transcript: slot.transcript });
    setCompassChatOpen(slot.chatOpen);
  };
  /**
   * ADR-0166: a press in the Compass card.
   *
   * @param command The command.
   */
  const compassCommand = (command: CompassCommand): void => {
    onCommand(command);
  };
  // ADR-0166: ⋮ shows Compass on or off.
  const compassOn = useSyncExternalStore(
    compass.subscribe,
    () => {
      const shown = compass.get();
      return shown !== null && shown.status !== 'off' && shown.status !== 'disabled';
    },
    () => false,
  );

  /**
   * Collapses the overlay to bar 1, or opens it again.
   *
   * @param next True to collapse.
   */
  const collapse = (next: boolean) => {
    setCollapsed(next);
    setPopup(null);
  };

  // Desktop 1.5.0 (ADR-0068): Ctrl+Alt+R (the live page counts the presses) opens the Start or Stop
  // question; a new recording notice opens on its own unless another list is open. While rendering, as
  // React advises for state that follows a changed value.
  const recordPrompts = state?.recording?.promptCount ?? 0;
  const [seenPrompts, setSeenPrompts] = useState(recordPrompts);
  if (recordPrompts !== seenPrompts) {
    setSeenPrompts(recordPrompts);
    if (recordPrompts > seenPrompts) {
      setPopup('record');
      setIcon(false);
      setCollapsed(false);
    }
  }
  // ADR-0122: the chat bar under bar 1. Bar 1's Chat button opens and closes it; Ctrl+Alt+K during a call (the
  // live page counts the presses in askKiteCount) opens it. It never takes the keyboard by itself. While
  // rendering, as React advises for state that follows a changed value.
  const [chatOpen, setChatOpen] = useState(false);
  const chatPresses = state?.askKiteCount ?? 0;
  const [seenChatPresses, setSeenChatPresses] = useState(chatPresses);
  if (chatPresses !== seenChatPresses) {
    setSeenChatPresses(chatPresses);
    if (chatPresses > seenChatPresses) {
      setChatOpen(true);
      setIcon(false);
      setCollapsed(false);
    }
  }
  const recordNotice = state?.recording?.notice ?? null;
  const [seenNotice, setSeenNotice] = useState(recordNotice);
  if (recordNotice !== seenNotice) {
    setSeenNotice(recordNotice);
    if (recordNotice && (popup === null || popup === 'record-notice')) setPopup('record-notice');
    else if (!recordNotice && popup === 'record-notice') setPopup(null);
  }

  // ADR-0094: the model picked here, until the live page says it is in use (or refused it); then a toast.
  // While rendering, as React advises for state that follows a changed value.
  const modelChoice = modelOf(state);
  const [pendingModel, setPendingModel] = useState<AnswerModel | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  if (pendingModel && modelChoice?.model === pendingModel) {
    setPendingModel(null);
    setToast((was) => ({
      id: (was?.id ?? 0) + 1,
      text: modelSwitchToast(pendingModel),
    }));
  } else if (pendingModel && modelChoice && modelOff(pendingModel, modelChoice)) {
    // An admin turned Smart off between the menu opening and the pick: the model stays as it was. ADR-0095:
    // the same for Groq (or the server has no key); ADR-0099: and for the Gemini models.
    setPendingModel(null);
    setToast((was) => ({
      id: (was?.id ?? 0) + 1,
      text: modelRefusedToast(pendingModel),
    }));
  }
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), MODEL_TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  /**
   * ADR-0094: switches the answer model (the live page applies it from the next answer and saves it with
   * the session).
   *
   * @param model The model picked.
   */
  const pickModel = (model: AnswerModel) => {
    setPendingModel(model);
    onCommand({ type: 'model', model });
  };

  // The script bar (v1.0.2): the live page holds whether it is on (Ctrl+Alt+S reaches it there).
  const scriptBar = state?.scriptBar ?? false;
  // The window's shape follows the view: the shell resizes it (ADR-0035).
  const mode: OverlayMode = scriptBar
    ? scriptInput
      ? 'script-input'
      : 'script'
    : icon
      ? 'icon'
      : collapsed
        ? 'collapsed'
        : 'full';
  const onModeRef = useRef(props.onMode);
  const onLayout = useRef(props.onLayout);
  useEffect(() => {
    onModeRef.current = props.onMode;
    onLayout.current = props.onLayout;
  });
  // ADR-0203: the window resized by its own top or bottom border: the open panel follows it, as with its own grip. The
  // system is already resizing the window, so nothing is sent back to the shell (forward false).
  const edgeDragStep = useRef<(step: OverlayResizeStep) => void>(() => undefined);
  useEffect(() => {
    edgeDragStep.current = (step) => {
      const which = panels.answer
        ? 'answer'
        : panels.transcript || compassChatOpen
          ? 'transcript'
          : null;
      if (which) resizePanel(which, step, false);
    };
  });
  const listenEdgeDrag = useRef(props.onEdgeDrag);
  useEffect(() => listenEdgeDrag.current?.((step) => edgeDragStep.current(step)), []);
  useEffect(() => {
    onModeRef.current?.(mode);
  }, [mode]);

  // ADR-0119 amended (27 Nov 2026, like ParakeetAI): while the transcript and the answer sit side by side, the window
  // grows for their row (about 1.4 × bar 1) on the side its position allows, and narrows back when they close; the
  // bars are held at their width meanwhile, so they never move. Only where the shell takes resize steps.
  usePairWindow({
    shown: panels.answer && panels.transcript,
    full: mode === 'full',
    column,
    onResize: props.onResize,
    root,
    bar1: barsBlock,
    rowMin: Math.max(pairWindowSize?.width ?? 1000, pairRowMin ?? 0),
  });

  /**
   * Opens or closes the transcript without changing the answer window.
   *
   * @param open Whether to open it.
   */
  const openTranscript = (open: boolean): void => {
    onPanels({ ...panels, transcript: open });
  };

  // ADR-0085: the window's new size arrives after this view's layout effects have measured: measure again on
  // the next frame, and whenever what the panels hold changes size (text re-wrapping at a new text size or
  // width), so the window is fitted to the text as it is drawn. A new measurement that gives the same height
  // changes nothing.
  const [measurePass, setMeasurePass] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMeasurePass((count) => count + 1));
    return () => cancelAnimationFrame(frame);
  }, [fontScale]);
  const answerOpen = panels.answer;
  const transcriptOpen = panels.transcript;
  const shownAnswer = state?.answer?.id;
  const turnCount = state?.groups?.length;
  useEffect(() => {
    const area = panelsArea.current;
    // jsdom (unit tests) has no ResizeObserver. ADR-0107: the observer of the area's own window.
    const Observer = area ? ownResizeObserver(area) : undefined;
    if (!area || !Observer) return;
    const observer = new Observer(() => setMeasurePass((count) => count + 1));
    for (const content of area.querySelectorAll('[data-scroll] > *')) observer.observe(content);
    return () => observer.disconnect();
    // The panels' content elements change when a panel opens or a new answer replaces the last one.
  }, [answerOpen, transcriptOpen, shownAnswer, turnCount, compassOpen]);

  // A menu, and on any shell the bars themselves with no panel open, need more room than the shell's
  // fixed heights: the window grows for them. Measured by content, because a menu's own height is
  // limited by the window it is about to enlarge.
  const noPanels = !sideOpen && !panels.answer && !stripOpen;
  useLayoutEffect(() => {
    const height = root.current?.offsetHeight ?? 0;
    const floating = popupElement.current;
    const forPopup = floating ? popupExtentOf(floating, up, height) + 8 : 0;
    const forBars = noPanels && barsEnd.current ? extentOf(barsEnd.current, up, height) + 2 : 0;
    // ADR-0094: the model toast floats like a menu, so the window grows for it too while it shows.
    const forToast = toastElement.current ? popupExtentOf(toastElement.current, up, height) + 8 : 0;
    // Never more than the shell accepts (17 Nov 2026: a taller ⋮ menu made it refuse, and the menu was cut).
    setNeededHeight(Math.min(OVERLAY_MAX_POPUP_HEIGHT, Math.max(forPopup, forBars, forToast)));
  }, [popup, noPanels, measurePass, collapsed, icon, scriptBar, up, toast, chatOpen]);

  // Desktop 1.5.0 (ADR-0068): the Rec popover sits under its pill.
  useLayoutEffect(() => {
    if (popup !== 'record' && popup !== 'record-notice') return;
    // Under the pill, but inside bar 1's box (the popover is 320 wide; ADR-0113: the bars may be narrower
    // than the window and off its left edge, and the popover is placed from bar 1's left edge).
    const width = barsBlock.current?.clientWidth ?? root.current?.clientWidth ?? 900;
    setRecLeft(Math.max(6, Math.min(recButton.current?.offsetLeft ?? 6, width - 326)));
  }, [popup]);

  // ADR-0107: an open menu that grows after it opens (the Model row expanded, a hint, the microphone list
  // arriving) is measured again, so the window grows with it instead of the menu scrolling.
  useEffect(() => {
    const floating = popupElement.current;
    const Observer = floating ? ownResizeObserver(floating) : undefined;
    if (popup === null || !floating || !Observer) return;
    const observer = new Observer(() => setMeasurePass((count) => count + 1));
    for (const child of floating.children) observer.observe(child);
    return () => observer.disconnect();
  }, [popup]);

  // ADR-0094: the model popover sits under its chip, inside the window (ADR-0107: it is 288 wide, w-72;
  // the old 256 let it run 26 px past the right edge at 480 px).
  useLayoutEffect(() => {
    if (popup !== 'model') return;
    // ADR-0113: inside bar 1's box, as the Rec popover.
    const width = barsBlock.current?.clientWidth ?? root.current?.clientWidth ?? 900;
    setModelLeft(Math.max(6, Math.min(modelButton.current?.offsetLeft ?? 6, width - 294)));
  }, [popup]);

  // v1.3.2: with a panel open, how tall the bars and panels are, so the shell can fit the window to them.
  // Measured after every render (new lines, a streaming answer); a new value only when it changes by a
  // step.
  useLayoutEffect(() => {
    const area = panelsArea.current;
    const page = root.current;
    if (!area || !page) {
      setContentHeight((was) => (was === undefined ? was : undefined));
      return;
    }
    const height = page.offsetHeight;
    const panelElements = [...area.querySelectorAll<HTMLElement>('[data-panel]')];
    const stacked = stackedPanels(area, panelElements);
    // ADR-0124: side by side the transcript is as tall as the answer and scrolls inside itself, so only the
    // answer (at least its default height) sets the window's height; the transcript's hidden lines never do.
    const panelExtents = stacked
      ? [stackedExtentOf(panelElements, up, height)]
      : panelElements.map((panel) => naturalExtentOf(panel, up, height));
    const pieces = [...page.querySelectorAll<HTMLElement>(`[${BARS_ATTRIBUTE}]`)].map((piece) =>
      extentOf(piece, up, height),
    );
    const needed = Math.max(0, ...panelExtents, ...pieces) + 2;
    const stepped = Math.ceil(needed / CONTENT_STEP) * CONTENT_STEP;
    // ADR-0105: while the same answer shows, the height only grows (no jumping as it streams); a new answer,
    // or a new width or text size, fits again.
    const held = holdHeight(
      answerHeld.current,
      answerHoldKey({
        answerId: panels.answer ? state?.answer?.id : null,
        // ADR-0124: opening or closing the transcript beside the answer keeps the height (it changes it only
        // when stacked under 600 px).
        transcript: panels.transcript && stacked,
        up,
        fontScale,
        // ADR-0124: the window's width and the dragged share (a resize or a drag of the corner grip fits the
        // height again), not the block's width, which opening the transcript widens (ADR-0119).
        width: page.clientWidth,
        share: panelsWidth,
      }),
      stepped,
    );
    answerHeld.current = held;
    const reported = held?.height ?? stepped;
    setContentHeight((was) => (was === reported ? was : reported));
    // Everything that changes what the panels hold or where they sit: each state update is new words.
  }, [
    state,
    panels,
    answerWindowSize,
    transcriptWindowSize,
    pairWindowSize,
    pairSplit,
    measurePass,
    up,
    fontScale,
    collapsed,
    popup,
    icon,
    scriptBar,
    panelsWidth,
    chatOpen,
    compassOpen,
    stripOpen,
    compassWidth,
  ]);

  // ADR-0124 (like ParakeetAI): with the transcript and the answer side by side, the transcript is exactly as tall
  // as the answer panel. The answer panel sizes itself (its content, at least its default height, up to the
  // window); its height is copied to --k-pair-height on the panels' area whenever it changes (an observer, so a
  // streaming answer and a re-wrap at a new width are followed), and the transcript panel uses it side by side
  // (a container query; stacked under 600 px it is ignored). Written to the style directly: no re-render.
  // ADR-0113: the share of the bars' width the answer panel's button strip needs, measured after every
  // render that can change it (the panel opening, Stop while streaming, "1 of N", a new window width:
  // measurePass follows the panels' content changing size). A new value only when it moves by more than 0.5 %.
  const streamingAnswer = state?.answer?.status === 'streaming';
  const answerTotal = state?.total ?? 0;
  useLayoutEffect(() => {
    const panel = answerPanel.current;
    const bars = barsColumn.current;
    if (!panel || !bars) return;
    const share = Math.min(1, answerMinShare(panel, bars));
    setStripShare((was) => (Math.abs(was - share) > 0.005 ? share : was));
  }, [panels.answer, streamingAnswer, answerTotal, measurePass, collapsed, icon, scriptBar]);

  useEffect(() => {
    onLayout.current?.({
      // ADR-0166: to the shell the left side is the transcript panel, whatever it shows.
      transcript: sideOpen,
      answer: panels.answer,
      popupHeight: neededHeight,
      ...(contentHeight === undefined || noPanels ? {} : { contentHeight }),
    });
  }, [sideOpen, panels.answer, neededHeight, contentHeight, noPanels]);

  // An answer starting opens its panel, without taking focus from the meeting. 1.5.2 (ADR-0070): any new
  // answer, not only one first seen while streaming: since 1.5.1 the live page sends its state at most every
  // 200 ms, so a quick answer can arrive already finished, and its panel then stayed closed. An answer that
  // was there when this window opened (the initial value) opens nothing.
  const answerId = state?.answer?.id;
  const [seenAnswer, setSeenAnswer] = useState(answerId);
  if (answerId !== seenAnswer) {
    // While rendering, as React advises for state that follows a changed value.
    setSeenAnswer(answerId);
    if (answerId) {
      setCollapsed(false);
      setIcon(false);
    }
  }
  // The panels are the live page's state, so they change from an effect.
  const panelSeenAnswer = useRef(answerId);
  useEffect(() => {
    if (answerId === panelSeenAnswer.current) return;
    panelSeenAnswer.current = answerId;
    if (answerId && !panels.answer) onPanels({ ...panels, answer: true });
  }, [answerId, panels, onPanels]);

  // ADR-0105: a press anywhere else (the bars, the panels, the button that opened it), the window losing focus
  // (a click in another app) or Esc closes a menu; the closing press triggers nothing under it. (Until 1.7.1
  // the opener's own button toggled it, a press on the bars' drag areas never arrived, and a click in another
  // app left it open.)
  usePopupDismiss(popup !== null, popupElement, (reason) => {
    setPopup(null);
    // Esc puts the focus back where the menu was opened from.
    if (reason === 'escape') menuButton.current?.focus();
  });

  // ADR-0056: Ctrl+Alt+T turns the transcript (ADR-0173: with Compass the whole left side) on or off, only while the
  // bars have focus (the shell holds it only in a call with Compass).
  const transcriptKey = useRef<() => void>(() => undefined);
  useEffect(() => {
    transcriptKey.current = () => {
      // ADR-0173: with Compass in the call it shows or hides the whole left side.
      toggleLeft();
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isTranscriptKey(event, mac)) return;
      event.preventDefault();
      transcriptKey.current();
    };
    // ADR-0107: the overlay's own document (Ctrl+Alt+T did nothing in the picture-in-picture window).
    const ownDocument = root.current?.ownerDocument ?? document;
    ownDocument.addEventListener('keydown', onKey);
    return () => ownDocument.removeEventListener('keydown', onKey);
  }, [mac]);
  // ADR-0166: the same key held by the desktop app while Compass is on (it reaches the live page, which counts it).
  useEffect(() => {
    let seen = compass.get()?.switchCount ?? 0;
    return compass.subscribe(() => {
      const count = compass.get()?.switchCount ?? seen;
      if (count > seen) transcriptKey.current();
      seen = count;
    });
  }, [compass]);

  // ADR-0055: clicks pass through the gaps, except while a menu or list is open (a click beside it
  // closes it), in the icon and in the script bar.
  const clickThrough = props.onClickThrough;
  // v1.3.2: Click-through mode, held by the live page (W, ⋮ or Ctrl+Alt+X); only where clicks can pass, and
  // never once the call has ended.
  const passAll =
    clickThrough !== undefined && glass && (state?.clickThrough ?? false) && !state?.ended;
  // ADR-0055 (amended 26 Nov 2026): another app holds the shortcut, so the bars keep their clicks (W turns it
  // off); otherwise the whole overlay passes.
  const keepBars = passAll && (state?.clickThroughKeyTaken ?? false);
  useClickThrough(
    // ADR-0055 (amended 26 Nov 2026): in Click-through mode the slim script bar passes clicks too.
    clickThrough !== undefined && glass && popup === null && !icon && (!scriptBar || passAll),
    (through) => clickThrough?.(through),
    passAll,
    keepBars,
  );
  // ADR-0055 (amended 26 Nov 2026): while the whole overlay passes clicks, nothing in it reacts to the pointer
  // (no hover colours or tooltips on buttons that cannot be pressed). Not while a menu is open: one opened by
  // a shortcut (Rec's consent) still takes its clicks.
  const inertPointer = passAll && !keepBars && popup === null;

  // v1.3.2: a click on a panel's button (copy, ← →, a switch), or in Click-through mode on any of the
  // bars' buttons, gives the keyboard back to the app that had it: the overlay keeps no focus it was not
  // asked to keep. Not when the click opened a box to type in (the report box).
  const releaseFocus = props.onReleaseFocus;
  const releaseAfterBars = useRef(passAll);
  // ADR-0105: whether a menu is open, read after a click (a layout effect: set before the click's timer).
  const popupOpen = useRef(popup !== null);
  useLayoutEffect(() => {
    popupOpen.current = popup !== null;
  });
  useEffect(() => {
    releaseAfterBars.current = passAll;
  });
  useEffect(() => {
    if (!releaseFocus) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest(RELEASING)) return;
      const inPanel = target.closest('[data-panel]') !== null;
      const inBars = target.closest(`[${BARS_ATTRIBUTE}]`) !== null;
      // ADR-0122: Chat on bar 1 and the chat bar's Send and × always give the keyboard back to the meeting:
      // only a click into the chat bar's box keeps it.
      const releases = target.closest('[data-releases-focus]') !== null;
      if (!inPanel && !releases && !(inBars && releaseAfterBars.current)) return;
      if (target.closest('[data-keeps-focus]')) return;
      // After React has applied the click: a box it opened has the focus by then.
      setTimeout(() => {
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
        // ADR-0105: not while a menu is open (the click opened it, ⋮ in Click-through mode): losing focus
        // would close it at once. It is given back when the menu closes (below).
        if (popupOpen.current) return;
        releaseFocus();
      }, 0);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [releaseFocus]);
  // Turning the mode on gives the keyboard back at once (from the menu or Ctrl+Alt+X there).
  useEffect(() => {
    if (passAll) releaseFocus?.();
  }, [passAll, releaseFocus]);
  // ADR-0105: in Click-through mode a menu closing gives the keyboard back too (the overlay kept it only for
  // the menu). After a click in another app it is already gone, and the shell does nothing.
  const hadPopup = useRef(false);
  useEffect(() => {
    if (hadPopup.current && popup === null && passAll) releaseFocus?.();
    hadPopup.current = popup !== null;
  }, [popup, passAll, releaseFocus]);

  /** Opens the full call window (from ⋮ only since v1.1.0): the live page brings it forward. */
  const openCallWindow = () => {
    setPopup(null);
    onCommand({ type: 'call-window' });
  };

  if (scriptBar && state && !state.ended) {
    return (
      <ScriptBar
        state={state}
        glass={glass}
        panelAlpha={props.windowSettings?.panelAlpha}
        inputOpen={scriptInput}
        onInputOpen={setScriptInput}
        onCommand={onCommand}
      />
    );
  }

  const chips = state?.chips ?? [];
  const piece = pieceClass(glass);
  // A solid picture-in-picture window stays dark: nothing shows through it.
  const themeClass = glass && props.resolvedTheme === 'light' ? 'k-light' : 'k-dark';
  // ADR-0033: the see-through panels' background opacity (never the text). The solid
  // picture-in-picture panels ignore it.
  const rootStyle = glass
    ? ({
        '--k-overlay-alpha': props.windowSettings?.panelAlpha ?? OVERLAY_OPACITY.default,
      } as CSSProperties)
    : undefined;

  if (icon && onMove) {
    return (
      <div className={`${themeClass} k-overlay-root h-screen text-ui-text`} style={rootStyle}>
        <IconMode
          piece={piece}
          on={state?.audio.them ?? false}
          levels={levels}
          onMove={onMove}
          onRestore={() => {
            setIcon(false);
            setCollapsed(false);
          }}
        />
      </div>
    );
  }

  const both = sideOpen && panels.answer;
  // ADR-0166: the transcript beside the answer keeps its divider (the split) also with Compass.
  // ADR-0105: the answer panel's default height, while an answer shows (none for the empty panel). ADR-0124:
  // and with the transcript open beside it, so the pair (the transcript is as tall as the answer) is never
  // shorter than a typical answer, even before the first one.
  // ADR-0171: beside Compass at least the card's own height, so its question, Say this and heads-up all show.
  // The docked panels own their explicit height (including the 200 px resize minimum). The older
  // answer content minimum of 380 px would override the pair's 340 px height and break alignment.
  const answerMin = compassOpen
    ? Math.max(answerPanelMinHeight(fontScale), COMPASS_ALONE_HEIGHT)
    : null;

  // ADR-0118: bar 2, the transcript bar: always the live words, with the level, Clear and expand buttons.
  const statusBar = (
    <StatusBar
      state={state}
      chips={chips}
      // ADR-0173: with Compass in the call the button is the whole left side's.
      transcriptOpen={panels.transcript || compassChatOpen || compassOpen}
      onTranscript={toggleLeft}
      answerOpen={panels.answer}
      onAnswer={(open) => onPanels({ ...panels, answer: open })}
      leftSide={compassIn}
      mac={mac}
      levels={levels}
      compassChat={manualCompass}
      compassChatOpen={compassChatOpen}
      onCompassChat={toggleCompassChat}
      compassKeyTaken={compassChatState.hotkeyTaken === true}
      // ADR-0187: the call status pill opens Compass; a stale status asks for a new one.
      compassState={compassChatState}
      onCompassStatus={(stale) => {
        if (!compassChatOpen) toggleCompassChat();
        if (stale) props.onCompassChat?.({ type: 'compass-chat', action: 'status' });
      }}
    />
  );
  // ADR-0118: the call's current message (statusLine.ts) in a slim line of its own under bar 2, only while it
  // applies; until ADR-0118 it replaced the live words on bar 2 (ADR-0082). ADR-0120: the Mac's own Private words.
  const message = statusMessage(state, privateOff.visible, privateOffInCall, mac);
  const warningLine = message ? (
    <div className={`${piece} min-w-0`} {...{ [BARS_ATTRIBUTE]: '' }}>
      <WarningLine
        // ADR-0148: a new message (a second press's notice too) is a new line, shown again from the start.
        key={message.key}
        message={message}
        onCommand={onCommand}
        onList={(list) => setPopup(list)}
        onPrivateOn={privateOff.turnOn}
      />
    </div>
  ) : null;
  // ADR-0082: collapsed to bar 1, a warning that needs the user (a side that cannot be heard, the Answer key
  // held by another app, a recording with Private off) still shows; ADR-0118: as the slim line alone.
  const alertWhileCollapsed = collapsed && message?.tone === 'alert';

  return (
    // @container: buttons drop their key-caps when it is narrow, and (ADR-0119: by its name "overlay") the
    // panels stack under 600 CSS px.
    <div
      ref={root}
      {...{ [GAP_ATTRIBUTE]: '' }}
      data-row={up ? 'bottom' : 'top'}
      // ADR-0105: k-popup-open turns the drag areas off while a menu is open (theme.css), so a press on the
      // bars reaches the page and closes it.
      // ADR-0113: the bars' column lines up by the position's column (columnAlignClass), not always centred.
      // ADR-0055 (amended 26 Nov 2026): k-pass-all while the whole overlay passes clicks (theme.css).
      data-click-through={passAll ? (keepBars ? 'bars' : 'all') : 'off'}
      className={`${themeClass} k-overlay-root h-screen @container/overlay relative flex flex-col ${columnAlignClass(column)} ${up ? 'k-overlay-up' : ''} ${popup !== null ? 'k-popup-open' : ''} ${inertPointer ? 'k-pass-all' : ''} overflow-hidden text-[16px] text-ui-text`}
      style={rootStyle}
    >
      {/* ADR-0113: the bars' column: as wide as bar 1 needs (w-fit), never wider than the window; everything
          under bar 1 fills it (UNDER_BAR). On the bottom row it is mirrored, as the whole page was before. */}
      <div
        ref={barsColumn}
        {...{ [GAP_ATTRIBUTE]: '' }}
        data-bars-column=""
        className={`flex min-h-0 w-full max-w-[700px] flex-1 ${up ? 'flex-col-reverse' : 'flex-col'} gap-1.5`}
      >
        {/* Bar 1's lists float from its own edges, so they stay under their buttons in a wide window. */}
        <div ref={barsBlock} {...{ [GAP_ATTRIBUTE]: '' }} className="relative shrink-0">
          {/* v1.3.2: bar 1 is one of the bars. ADR-0055 (amended 26 Nov 2026): in Click-through mode it passes
              clicks like the rest, unless another app holds the shortcut (keepBars). */}
          <div className={piece} {...{ [BARS_ATTRIBUTE]: '' }}>
            <ControlBar
              state={state}
              onCommand={onCommand}
              mac={mac}
              collapsed={collapsed}
              onCollapse={collapse}
              controlStyle={props.windowSettings?.controlStyle ?? 'icons'}
              onIcon={
                onMove
                  ? () => {
                      setPopup(null);
                      setIcon(true);
                    }
                  : undefined
              }
              menuOpen={popup === 'menu' || popup === 'preferences' || popup === 'display'}
              onMenu={(open) => setPopup(open ? 'menu' : null)}
              deviceList={popup === 'audio' || popup === 'mic' ? popup : null}
              onDeviceList={setPopup}
              menuButton={menuButton}
              recordOpen={popup === 'record'}
              // ADR-0082: starts at once when consent was ticked at Connect; otherwise asks.
              onRecord={() => {
                const ask = () => setPopup(popup === 'record' ? null : 'record');
                if (state?.recording) pressRecPill(state.recording, onCommand, ask);
                else ask();
              }}
              recButton={recButton}
              up={up}
              // ADR-0094: the model chip next to Auto, where the live page says its model.
              {...(modelChoice
                ? {
                    modelOpen: popup === 'model',
                    onModel: () => setPopup(popup === 'model' ? null : 'model'),
                    modelButton,
                  }
                : {})}
              {...(clickThrough && glass
                ? {
                    // ADR-0082: the Click-through toggle on bar 1 (as Ctrl+Alt+X and ⋮ do).
                    onClickThrough: (on: boolean) => onCommand({ type: 'click-through', on }),
                  }
                : {})}
              // ADR-0055 (amended 26 Nov 2026): the whole overlay passes clicks: bar 1 shows the way back.
              passAll={passAll && !keepBars}
              // ADR-0122: Chat opens or closes the chat bar under bar 1.
              onChat={() => {
                setPopup(null);
                setChatOpen((open) => !open);
              }}
              chatOpen={chatOpen}
            />
          </div>
          {popup === 'menu' && (
            <LiveMenu
              ref={popupElement}
              state={state}
              onCommand={onCommand}
              protection={props.protection}
              onProtection={props.onProtection}
              email={props.email}
              onDisplay={() => setPopup('display')}
              opacity={props.windowSettings?.opacity}
              onOpacity={props.windowSettings?.onOpacity}
              onPreferences={() => setPopup('preferences')}
              onDashboard={
                props.onDashboard
                  ? () => {
                      setPopup(null);
                      props.onDashboard?.();
                    }
                  : undefined
              }
              onHelp={
                props.onHelp
                  ? () => {
                      setPopup(null);
                      props.onHelp?.();
                    }
                  : undefined
              }
              onConnectionCheck={
                props.onConnectionCheck
                  ? () => {
                      setPopup(null);
                      props.onConnectionCheck?.();
                    }
                  : undefined
              }
              onEditSession={
                props.onEditSession
                  ? () => {
                      setPopup(null);
                      props.onEditSession?.();
                    }
                  : undefined
              }
              onResetPosition={
                props.onPlace && !props.onPosition
                  ? () => {
                      setPopup(null);
                      props.onPlace?.('top-center');
                    }
                  : undefined
              }
              position={props.position ?? null}
              onPosition={props.onPosition}
              onCallWindow={openCallWindow}
              // ADR-0145: this device's call log, from the call itself (desktop Settings open in the browser).
              onDownloadLog={() => {
                downloadCallLog();
              }}
              mac={mac}
              onModel={pickModel}
              // ADR-0166: Compass on or off for this call, while it is in the call.
              {...(compassPresent
                ? {
                    compassOn,
                    onCompass: (on: boolean) => {
                      setLeftHidden(false);
                      onCommand({ type: 'compass', action: on ? 'on' : 'off' });
                    },
                  }
                : {})}
              onClose={() => setPopup(null)}
              onClickThrough={
                clickThrough && glass
                  ? (on: boolean) => {
                      setPopup(null);
                      onCommand({ type: 'click-through', on });
                    }
                  : undefined
              }
            />
          )}
          {popup === 'display' && (
            // Theme, Control style and Answer text size: a sheet of their own keeps the ⋮ menu one complete card.
            <DisplaySheet
              ref={popupElement}
              theme={props.theme ?? THEME_DEFAULTS.call}
              fontScale={fontScale}
              controlStyle={props.windowSettings?.controlStyle ?? 'icons'}
              onControlStyle={props.windowSettings?.onControlStyle ?? (() => undefined)}
              onBack={() => setPopup('menu')}
            />
          )}
          {popup === 'preferences' && state?.style && (
            <AnswerPreferencesSheet
              ref={popupElement}
              style={state.style}
              onCommand={onCommand}
              onBack={() => setPopup('menu')}
            />
          )}
          {(popup === 'record' || popup === 'record-notice') && state?.recording && (
            <RecordPopover
              ref={popupElement}
              recording={state.recording}
              mode={popup === 'record' ? 'question' : 'notice'}
              onCommand={onCommand}
              onClose={() => setPopup(null)}
              left={recLeft}
              up={up}
            />
          )}
          {popup === 'model' && modelChoice && (
            <ModelPopover
              ref={popupElement}
              model={modelChoice.model}
              smartAllowed={modelChoice.smartAllowed}
              groqAllowed={modelChoice.groqAllowed}
              geminiAllowed={modelChoice.geminiAllowed}
              gptAllowed={modelChoice.gptAllowed}
              moreModels={modelChoice.moreModels}
              openModels={modelChoice.openModels}
              left={modelLeft}
              onSelect={pickModel}
              onClose={() => setPopup(null)}
            />
          )}
          {toast && (
            // ADR-0094: the switch's toast, solid like the menus, centred under bar 1 (above it on the bottom
            // row: k-overlay-menu). It takes no clicks; it hides after MODEL_TOAST_MS.
            <p
              ref={toastElement}
              key={toast.id}
              role="status"
              data-toast="model"
              className="k-overlay-menu pointer-events-none absolute left-1/2 top-[calc(100%+6px)] z-40 w-max max-w-[calc(100%-12px)] -translate-x-1/2 rounded-control border border-ui-border px-3 py-2 text-[13px] font-medium text-ui-text shadow-modal"
            >
              {toast.text}
            </p>
          )}
          {(popup === 'audio' || popup === 'mic') && (
            <DevicePicker
              ref={popupElement}
              list={popup}
              state={state}
              onCommand={onCommand}
              onClose={() => setPopup(null)}
            />
          )}
        </div>

        {/* ADR-0122: the chat bar, right under bar 1 (above it on the bottom row: the column is mirrored). One
            of the bars (it passes clicks in Click-through mode like them, ADR-0055 amended); exactly bar 1's width. */}
        {chatOpen && !collapsed && !state?.ended && (
          <div className={`${piece} shrink-0 ${UNDER_BAR}`} {...{ [BARS_ATTRIBUTE]: '' }}>
            <ChatBar
              onCommand={onCommand}
              onClose={() => setChatOpen(false)}
              onReleaseFocus={releaseFocus}
              disabled={!state}
            />
          </div>
        )}

        {/* ADR-0082: no warning bars of their own (the call notices, the Answer key held elsewhere, a screen
          recording with Private off); ADR-0118: the current one is the slim line, which still shows collapsed
          when it needs the user. */}
        {alertWhileCollapsed && !state?.ended && (
          <div className={`flex shrink-0 flex-col ${UNDER_BAR}`}>{warningLine}</div>
        )}

        {collapsed ? null : state?.ended ? (
          <p className={`${piece} shrink-0 p-3 text-ui-muted ${UNDER_BAR}`}>The call has ended.</p>
        ) : (
          <>
            {/* ADR-0118: bar 2 is always there during a call (the full transcript opens under it), with the
                warning line under it; on the bottom row mirrored (the line above bar 2, ADR-0056). */}
            <div
              ref={barsEnd}
              {...{ [GAP_ATTRIBUTE]: '' }}
              className={`flex shrink-0 ${up ? 'flex-col-reverse' : 'flex-col'} gap-1.5 ${UNDER_BAR}`}
            >
              <div className={`${piece} min-w-0`} {...{ [BARS_ATTRIBUTE]: '' }}>
                {statusBar}
              </div>
              {warningLine}
            </div>
            {(sideOpen || panels.answer || stripOpen) && (
              // v1.3.2: side by side the panels are as tall as their content (items-start), so the space
              // under a shorter one is a gap; the window is fitted to the taller one (contentHeight). ADR-0124:
              // side by side the transcript is as tall as the answer (--k-pair-height), and only the answer
              // sets the window's height.
              // 1.6.3 (ADR-0075): on the bottom row they sit on the bars (items-end), and stacked panels
              // are mirrored (flex-col-reverse: the transcript nearest the bars, the answer above it).
              // ADR-0113: the panels are one block with its own width (with the answer open: its share of the
              // bars' width, never under the button strip; the transcript alone fills it), lined up by the
              // position's column. The block is a container, so side by side or stacked follows its own width.
              // ADR-0124 amended (27 Nov 2026): the answer alone and the pair both line up by the position's
              // column (left positions on bar 1's left edge, right ones on its right edge, centred in the middle).
              <div
                {...{ [GAP_ATTRIBUTE]: '' }}
                className={`flex min-h-0 flex-1 flex-col ${columnAlignClass(column)} ${UNDER_BAR}`}
              >
                <div
                  {...{ [GAP_ATTRIBUTE]: '' }}
                  data-panels-block=""
                  // ADR-0119 amended (27 Nov 2026, like ParakeetAI): with both open, one row about 1.4 × bar 1's
                  // width (at least 720, never wider than the window: pairWidthStyle(); 100cqw is the root, the
                  // nearest container), with no 100 % cap; the window grows for it (usePairWindow()). It overflows
                  // bar 1's column on the side the position's column allows (centred: both sides), never the window.
                  // Side by side from 600 CSS px of window; under that (a window that cannot grow) stacked.
                  className={`@container flex min-h-0 flex-1 flex-col ${both ? 'max-w-none' : 'max-w-full'}`}
                  style={{
                    // ADR-0115: the user's width, else 62 % for the answer alone (panelsShare()); never under the
                    // button strip. The transcript alone fills the bars' width.
                    width: both
                      ? `min(100cqw, ${pairWindowSize?.width ?? 1000}px)`
                      : panels.answer
                        ? // ADR-0166: beside the collapsed strip the answer keeps its own width.
                          stripOpen
                          ? `calc(${panelsWidthStyle(Math.max(panelsShare(panelsWidth, false), stripShare))} + ${COMPASS_STRIP_WIDTH + 6}px)`
                          : `min(100cqw, ${answerWindowSize?.width ?? 560}px)`
                        : compassOpen && !panels.transcript
                          ? `${compassWidth}px`
                          : stripOpen && !panels.transcript
                            ? `${COMPASS_STRIP_WIDTH}px`
                            : `min(100cqw, ${transcriptWindowSize?.width ?? 400}px)`,
                  }}
                >
                  <div
                    ref={panelsArea}
                    {...{ [GAP_ATTRIBUTE]: '' }}
                    data-panels-area=""
                    className={`flex min-h-0 flex-1 ${both ? 'gap-px' : 'gap-1.5'} ${panelsLayout(both, up)}`}
                    {...(compassIn ? { 'data-compass': '' } : {})}
                  >
                    {stripOpen && (
                      // ADR-0166: Compass collapsed: the progress, and a press opens it. As tall as the answer.
                      <div
                        data-compass-strip=""
                        style={{ width: COMPASS_STRIP_WIDTH }}
                        className={`${piece} max-h-full min-h-11 shrink-0 overflow-hidden ${panels.answer ? 'h-[var(--k-pair-height,auto)]' : ''}`}
                      >
                        <CompassStrip store={compass} onOpen={() => collapseCompass(false)} />
                      </div>
                    )}
                    {compassOpen && (
                      <div
                        data-panel=""
                        data-compass-panel=""
                        // Alone under the bars it asks the window for a fixed height (it scrolls inside).
                        {...(panels.answer ? {} : { 'data-min-height': COMPASS_ALONE_HEIGHT })}
                        style={{ '--k-compass-width': `${compassWidth}px` } as CSSProperties}
                        // ADR-0166: its own width beside the others; as tall as the answer, scrolling inside.
                        className={`${piece} flex max-h-full min-h-0 flex-1 flex-col overflow-hidden ${both || panels.transcript ? '@min-[600px]/overlay:grow-0 @min-[600px]/overlay:shrink-0 @min-[600px]/overlay:basis-(--k-compass-width)' : ''} ${panels.answer ? '@min-[600px]/overlay:h-[var(--k-pair-height,auto)]' : 'h-[min(27rem,100%)]'}`}
                      >
                        <CompassSide
                          store={compass}
                          onCommand={compassCommand}
                          fontScale={fontScale}
                          mac={mac}
                          tab="compass"
                          transcriptToo={panels.transcript}
                          onTab={openTab}
                          onCollapse={() => collapseCompass(true)}
                        />
                      </div>
                    )}
                    {compassOpen && (panels.transcript || panels.answer) && (
                      <CompassDivider
                        width={compassWidth}
                        onMove={setWidth}
                        onCommit={setCompassWidth}
                      />
                    )}
                    {compassChatOpen && (
                      <div
                        ref={transcriptPanel}
                        data-panel=""
                        data-transcript-panel=""
                        data-fixed-panel=""
                        className={`${piece} @container relative flex min-h-0 max-h-full shrink-0 flex-col overflow-hidden`}
                        style={{
                          width: both
                            ? `calc(${dockedSplit * 100}% - ${dockedSplit * 2}px)`
                            : '100%',
                          height: both
                            ? (pairWindowSize?.height ?? PANEL_HEIGHT.default)
                            : (transcriptWindowSize?.height ?? PANEL_HEIGHT.default),
                        }}
                      >
                        <CompassChatPanel
                          state={compassChatState}
                          mac={mac}
                          onMessage={(question) =>
                            props.onCompassChat?.({
                              type: 'compass-chat',
                              action: 'message',
                              question,
                            })
                          }
                          onClose={() => {
                            // ADR-0182 (C-19): × closes as the hotkey does, Transcript back if it was there.
                            toggleCompassChat();
                            props.onCompassChat?.({ type: 'compass-chat', action: 'close' });
                            props.onReleaseFocus?.();
                          }}
                          onDraft={(draft) =>
                            props.onCompassChat?.({
                              type: 'compass-chat',
                              action: 'draft',
                              question: draft,
                            })
                          }
                          onClear={() =>
                            props.onCompassChat?.({ type: 'compass-chat', action: 'clear' })
                          }
                          onRetry={() =>
                            props.onCompassChat?.({ type: 'compass-chat', action: 'retry' })
                          }
                          // ADR-0196: the input bar's model selector.
                          onModel={(model) =>
                            props.onCompassChat?.({ type: 'compass-chat', action: 'model', model })
                          }
                        />
                        <PanelResizeGrips onResize={(step) => resizePanel('transcript', step)} />
                      </div>
                    )}
                    {panels.transcript && !compassChatOpen && (
                      <div
                        ref={transcriptPanel}
                        data-panel=""
                        data-transcript-panel=""
                        data-fixed-panel=""
                        style={{
                          // Keep the 1 px visual separation inside the row at narrow no-shell widths: the
                          // percentage shares otherwise sum to 100% and the gap would overflow the window.
                          width: both
                            ? `calc(${dockedSplit * 100}% - ${dockedSplit * 2}px)`
                            : '100%',
                          height: both
                            ? (pairWindowSize?.height ?? PANEL_HEIGHT.default)
                            : (transcriptWindowSize?.height ?? PANEL_HEIGHT.default),
                        }}
                        // ADR-0085: side by side its width is the split (at least 240); alone it fills the width. A
                        // container of its own, so its header's key-caps follow the panel's width, not the window's.
                        // ADR-0124 (like ParakeetAI): side by side it is exactly as tall as the answer panel
                        // (--k-pair-height, kept equal to the answer's height below) and scrolls inside itself, with
                        // "Scroll to bottom" when scrolled up; its own length never makes the window taller.
                        className={`${piece} @container relative flex min-h-0 max-h-full shrink-0 flex-col overflow-hidden`}
                      >
                        {tabsOnTranscript && (
                          <LeftTabs
                            tab="transcript"
                            onTab={openTab}
                            onCollapse={() => {
                              openTranscript(false);
                              collapseCompass(true);
                            }}
                          />
                        )}
                        <TranscriptPanel
                          state={state}
                          onCommand={onCommand}
                          fontScale={fontScale}
                        />
                        <PanelResizeGrips onResize={(step) => resizePanel('transcript', step)} />
                      </div>
                    )}
                    {(panels.transcript || compassChatOpen) && panels.answer && (
                      <PanelSplit
                        ratio={dockedSplit}
                        area={panelsArea}
                        onMove={setPairSplit}
                        onCommit={setOverlaySplit}
                        up={up}
                      />
                    )}
                    {panels.answer && (
                      <div
                        ref={answerPanel}
                        data-panel=""
                        data-answer-panel=""
                        data-fixed-panel=""
                        // ADR-0105: with an answer shown, at least the default height (a typical answer, no
                        // scrolling), but never taller than the window allows (100 %): longer answers grow it.
                        {...(answerMin === null ? {} : { 'data-min-height': answerMin })}
                        // ADR-0107 (fixes a 1.7.1 regression): stacked under the transcript (both open, under 600 CSS
                        // px), the default height leaves the transcript 7.5 rem; it was squeezed to ~10 px.
                        style={{
                          ...(answerMin === null
                            ? {}
                            : {
                                minHeight: `min(${answerMin}px, calc(100% - var(--k-stack-reserve, 0px)))`,
                              }),
                          width: both
                            ? `calc(${(1 - dockedSplit) * 100}% - ${(1 - dockedSplit) * 2}px)`
                            : '100%',
                          height: both
                            ? (pairWindowSize?.height ?? PANEL_HEIGHT.default)
                            : (answerWindowSize?.height ?? PANEL_HEIGHT.default),
                        }}
                        // ADR-0085: side by side it takes the rest, at least 340. ADR-0113: otherwise never narrower
                        // than its button strip (min-w-max: the text below the strip is size-contained).
                        className={`${piece} relative flex min-h-0 max-h-full shrink-0 flex-col overflow-hidden`}
                      >
                        {tabsOnTranscript && (
                          // ADR-0166: the question stays in view while the transcript has the left side.
                          <AnswerStrip store={compass} onCommand={compassCommand} />
                        )}
                        <OverlayAnswer
                          state={state}
                          onCommand={onCommand}
                          onCollapse={() => onPanels({ ...panels, answer: false })}
                          mac={mac}
                          fontScale={fontScale}
                          copy={copy}
                          // ADR-0124 amended: the grip sits on the side that moves for the position's column.
                          gripSide={gripSide(column)}
                        />
                        <PanelResizeGrips onResize={(step) => resizePanel('answer', step)} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
