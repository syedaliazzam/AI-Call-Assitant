/**
 * File: apps/web/src/features/live/overlay/LiveMenu.tsx
 * Purpose: The â‹® menu during a call (spec S16): the email, Dashboard â†—, Get help â†—, Private, Display â€º
 *          (Zoom, Theme, Opacity and Answer text size, in DisplaySheet.tsx since 17 Nov 2026, so the menu stays
 *          one complete card on a laptop screen), Auto answer, Answer preferences and Edit session, then
 *          Open call window and Reset position. ADR-0094: a Model row (Fast / Smart, the current one checked;
 *          Smart disabled with "Turned off by your admin" when an admin has turned it off). An entry shows only where it can work: a browser's
 *          picture-in-picture window has no opacity, a shell before 1.1.0 no separate pages window.
 *          v1.3.0 (ADR-0056): in desktop 1.3.0 a Position row, a 2 Ã— 3 grid of the overlay's six
 *          positions with the current one highlighted, replaces Reset position. ADR-0095: a Voice switch after Auto
 *          answer (removed by ADR-0123); the Model row also offers Fastest (Groq),
 *          and is one row showing the current model that opens its three choices in place. Desktop 1.5.0
 *          (ADR-0068): Recording type (Screen + audio / Audio only), where the app can record.
 *          ADR-0105 (desktop 1.7.1): choosing an item (a switch, a recording type, a position, a link) closes
 *          the menu; Display, Answer preferences and the Model row open more instead.
 *          ADR-0145: Download call log, after Open call window (this device's call log, ids and times only).
 *          ADR-0155: the Timing trace switch after it (the detailed timings, this device; also the running call).
 * Used by: src/features/live/CompactView.tsx
 * Depends on: @kite/shared (ShareProtectionState), lucide-react, ./ModelChoice.tsx, src/core/storage (types),
 *             src/core/live/liveChannel.ts, src/features/privacy/usePrivate.ts,
 *             src/ui (PanelMenu, icons)
 * Architecture: docs/design/paramount-ai-ui-spec.md Â§3 (S16); ADR-0041, ADR-0042, ADR-0145
 */
"use client";

import {
  OVERLAY_GRID,
  type OverlayPreset,
  type RecordingKind,
  type ShareProtectionState,
} from "@kite/shared";
import {
  FileDown,
  LifeBuoy,
  MonitorCog,
  SlidersHorizontal,
  Sparkles,
  User,
  Video,
} from "lucide-react";
import { forwardRef, useState } from "react";
import { setTraceEnabled, traceEnabled } from "@/core/live/callTimings";
import type { CompactCommand, CompactState } from "@/core/live/liveChannel";
import type { AnswerModel } from "@/core/storage/types";
import { OVERLAY_OPACITY } from "@/core/storage/overlayPrefs";
import {
  PRIVATE_LABEL,
  privateHint,
  privateNote,
} from "@/features/privacy/usePrivate";
import { ChevronDownIcon, GridIcon, MonitorIcon, PenIcon } from "@/ui/icons";
// ADR-0128: the Click-through key in words, from the one source (the menu opens after the bars subscribed).
import { shownKeyLabel } from "@/ui/shownKeys";
import { MenuAction, MenuBlock, MenuList, MenuSwitch } from "@/ui/PanelMenu";
import { modelEntry } from "@/core/session/modelChoices";
import { modelOf, ModelOptions } from "./ModelChoice";

/** The â‹® menu's recording types (desktop 1.5.0, ADR-0068). */
export const RECORDING_TYPE_OPTIONS: readonly {
  value: RecordingKind;
  label: string;
}[] = [
  { value: "screen", label: "Screen + audio" },
  { value: "audio", label: "Audio only" },
];

/** The icons in the rows this file adds. */
const ICON = {
  size: 16,
  strokeWidth: 1.75,
  "aria-hidden": true,
  className: "shrink-0",
} as const;
const OPACITY_STEP = 0.05;

/** Each position's name, for its button (ADR-0056). */
export const POSITION_NAMES: Readonly<Record<OverlayPreset, string>> = {
  "top-left": "Top left",
  "top-center": "Top centre",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-center": "Bottom centre",
  "bottom-right": "Bottom right",
};

/**
 * The Position row (v1.3.0, ADR-0056): six small screens in a 2 Ã— 3 grid, each with a bar where the
 * overlay would sit; the current one is highlighted. A click puts the overlay there.
 *
 * @param props.position The current position (null until the shell says).
 * @param props.onSelect Puts the overlay at a position.
 * @returns The row.
 * Rendered by: LiveMenu
 */
export function PositionGrid({
  position,
  onSelect,
}: {
  /** The current position (null until the shell says). */
  position: OverlayPreset | null;
  /** Puts the overlay at a position. */
  onSelect: (preset: OverlayPreset) => void;
}) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 px-3 py-2 text-input text-ui-text">
      <span id="overlay-position-label">Position</span>
      <div
        role="radiogroup"
        aria-labelledby="overlay-position-label"
        className="grid grid-cols-3 gap-1"
      >
        {[...OVERLAY_GRID.top, ...OVERLAY_GRID.bottom].map((preset) => {
          const current = preset === position;
          const bottom = preset.startsWith("bottom");
          const column = preset.endsWith("left")
            ? "justify-start"
            : preset.endsWith("right")
              ? "justify-end"
              : "justify-center";
          return (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={current}
              aria-label={POSITION_NAMES[preset]}
              onClick={() => onSelect(preset)}
              className={`flex h-6 w-9 rounded-[5px] border p-[3px] ${column} ${bottom ? "items-end" : "items-start"} ${
                current
                  ? "border-ui-primary bg-ui-primary/15"
                  : "border-ui-border hover:bg-ui-hover"
              } focus-visible:outline-none focus-visible:shadow-[var(--k-focus)]`}
            >
              <span
                aria-hidden="true"
                className={`block h-1.5 w-3.5 rounded-[2px] ${current ? "bg-ui-primary" : "bg-ui-muted"}`}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Props for LiveMenu. */
export interface LiveMenuProps {
  /** What the live page shows. */
  state: CompactState | null;
  /** Sends a command to the live page. */
  onCommand: (command: CompactCommand) => void;
  /** Protection (null where it does not apply). */
  protection: ShareProtectionState | null;
  /** Turns protection on or off. */
  onProtection?: ((on: boolean) => void) | undefined;
  /** The signed-in person's email, once known. */
  email?: string | null | undefined;
  /** Opens the Display sheet (Zoom, Theme, Opacity, Answer text size: DisplaySheet.tsx). */
  onDisplay: () => void;
  /** Current overlay background opacity; absent in a solid browser window. */
  opacity?: number | undefined;
  /** Changes overlay background opacity. */
  onOpacity?: ((value: number) => void) | undefined;
  /** Opens the dashboard, where this app has a separate window for it. */
  onDashboard?: (() => void) | undefined;
  /** Opens the user guide, likewise. */
  onHelp?: (() => void) | undefined;
  /** Runs the read-only first-run connection check. */
  onConnectionCheck?: (() => void) | undefined;
  /** Opens Edit session, likewise. */
  onEditSession?: (() => void) | undefined;
  /** Puts the overlay back at the top centre, where the window can do it (before desktop 1.3.0). */
  onResetPosition?: (() => void) | undefined;
  /** The overlay's position (desktop 1.3.0, ADR-0056). */
  position?: OverlayPreset | null;
  /** Puts the overlay at one of the six positions; absent where there are none. */
  onPosition?: ((preset: OverlayPreset) => void) | undefined;
  /** Opens the full call window. */
  onCallWindow: () => void;
  /**
   * ADR-0145: downloads this device's call log (ids, codes and times only), the running call included; absent where
   * the page cannot make a download.
   */
  onDownloadLog?: (() => void) | undefined;
  /**
   * v1.3.2: turns Click-through on or off; absent where the window cannot pass clicks through (a
   * browser, an older desktop app).
   */
  onClickThrough?: ((on: boolean) => void) | undefined;
  /** v1.3.2: true on macOS, for the shortcut's words (âŒ˜ for Ctrl). */
  mac?: boolean;
  /** Opens the answer preferences. */
  onPreferences: () => void;
  /**
   * ADR-0094: switches this session's answer model (from the next answer). Absent: no Model row.
   */
  onModel?: ((model: AnswerModel) => void) | undefined;
  /**
   * ADR-0166: turns Compass on or off for this call; absent when Compass is not in the call.
   */
  onCompass?: ((on: boolean) => void) | undefined;
  /** ADR-0166: whether Compass is on now. */
  compassOn?: boolean;
  /** ADR-0094: closes the menu (after a model is picked; ADR-0105: after any choice). */
  onClose?: (() => void) | undefined;
}

/**
 * The menu.
 *
 * @param props See LiveMenuProps.
 * @param ref   Its element, so the window can grow to fit it.
 * @returns The menu.
 * Rendered by: CompactView.tsx
 */
export const LiveMenu = forwardRef<HTMLDivElement, LiveMenuProps>(
  function LiveMenu(props, ref) {
    const { state, onCommand, protection } = props;
    // ADR-0094: the Model row, when the live page says its model.
    const modelChoice = props.onModel ? modelOf(state) : null;
    // The Model row's three choices, open in place under it (one row while shut keeps the menu short).
    const [modelOpen, setModelOpen] = useState(false);
    // ADR-0155: the "Timing trace" switch, read from this device's storage (the desktop app's overlay shares the call
    // window's storage, so it is the switch the desktop app's calls read).
    const [trace, setTrace] = useState(() => traceEnabled());
    /**
     * ADR-0105: a choice (a switch, a recording type, a position) is applied, then the menu closes. Rows that
     * open more (Display, Answer preferences, the Model row) keep it open; the links close it in CompactView.
     *
     * @param apply Applies the choice.
     * @returns The handler for the row.
     */
    const chosen =
      <T,>(apply: (value: T) => void) =>
      (value: T) => {
        apply(value);
        props.onClose?.();
      };
    return (
      <div
        ref={ref}
        role="group"
        aria-label="Overlay settings"
        data-menu="overlay"
        // The window grows to fit it; it scrolls rather than being cut off on a short screen.
        className="k-overlay-menu absolute right-1.5 top-[calc(100%+6px)] z-30 flex max-h-[calc(100vh/var(--k-zoom,1)-3.75rem)] w-[21.5rem] flex-col gap-1.5 overflow-y-auto rounded-menu border border-ui-border p-1.5 shadow-modal [-webkit-app-region:no-drag]"
      >
        <MenuBlock>
          {props.email && (
            <p className="flex min-h-10 items-center gap-2.5 px-3 text-input text-ui-text">
              <User {...ICON} />
              <span className="min-w-0 truncate">{props.email}</span>
            </p>
          )}
          {props.onDashboard && (
            <MenuAction
              label="Dashboard"
              icon={<GridIcon />}
              out
              onSelect={props.onDashboard}
            />
          )}
          {props.onHelp && (
            <MenuAction
              label="Get help"
              icon={<LifeBuoy {...ICON} />}
              out
              onSelect={props.onHelp}
            />
          )}
          {props.onConnectionCheck && (
            <MenuAction
              label="Run connection check"
              icon={<LifeBuoy {...ICON} />}
              onSelect={props.onConnectionCheck}
            />
          )}
          <MenuSwitch
            label={PRIVATE_LABEL}
            info={privateHint(protection, props.mac ?? false)}
            // ADR-0111: on a Mac, while Private is on, the advice to share one window or tab.
            note={privateNote(protection, props.mac ?? false)}
            checked={protection?.on ?? false}
            disabled={!protection?.supported || !props.onProtection}
            onChange={chosen((on: boolean) => props.onProtection?.(on))}
          />
          <MenuAction
            label="Display"
            icon={<MonitorCog {...ICON} />}
            info="Zoom, theme and answer text size."
            onSelect={props.onDisplay}
          />
          {props.opacity !== undefined && props.onOpacity && (
            <label className="flex min-h-10 items-center gap-3 px-3 text-input text-ui-text">
              <span>Opacity</span>
              <input
                aria-label="Overlay opacity"
                className="min-w-0 flex-1 accent-ui-primary"
                type="range"
                min={OVERLAY_OPACITY.min}
                max={OVERLAY_OPACITY.max}
                step={OPACITY_STEP}
                value={props.opacity}
                onChange={(event) =>
                  props.onOpacity?.(Number(event.currentTarget.value))
                }
              />
              <span className="w-10 text-right text-[12px] tabular-nums text-ui-muted">
                {Math.round(props.opacity * 100)}%
              </span>
            </label>
          )}
        </MenuBlock>

        <MenuBlock>
          {/* ADR-0085: no Answer language here: calls are in English, and the session sets it. */}
          {state?.recording && (
            // Desktop 1.5.0 (ADR-0068): the type the Rec pill and Ctrl+Alt+R start (remembered here).
            <MenuList
              label="Recording type"
              icon={<Video {...ICON} />}
              value={state.recording.kind}
              options={RECORDING_TYPE_OPTIONS}
              onChange={chosen((kind: RecordingKind) =>
                onCommand({ type: "record-kind", kind }),
              )}
            />
          )}
          {modelChoice && props.onModel && (
            // ADR-0094: the same choices as the wizard's "Select model"; applies from the next answer. One row
            // with the model in use; its choices open in place under it.
            <div role="group" aria-label="Model" data-menu-row="model">
              <button
                type="button"
                aria-expanded={modelOpen}
                aria-label={`Model: ${modelEntry(modelChoice.model).label}`}
                onClick={() => setModelOpen((was) => !was)}
                className="flex min-h-10 w-full items-center gap-2.5 px-3 py-1 text-left text-input text-ui-text hover:bg-ui-hover focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
              >
                <Sparkles {...ICON} />
                <span className="shrink-0">Model</span>
                <span className="min-w-0 flex-1 truncate text-right text-[13px] text-ui-muted">
                  {modelEntry(modelChoice.model).label}
                </span>
                <ChevronDownIcon size={14} />
              </button>
              {modelOpen && (
                <div className="px-1 pb-1">
                  <ModelOptions
                    label="Answer model"
                    model={modelChoice.model}
                    smartAllowed={modelChoice.smartAllowed}
                    groqAllowed={modelChoice.groqAllowed}
                    geminiAllowed={modelChoice.geminiAllowed}
                    moreModels={modelChoice.moreModels}
                    onSelect={props.onModel}
                    onClose={() => {
                      setModelOpen(false);
                      props.onClose?.();
                    }}
                  />
                </div>
              )}
            </div>
          )}
          <MenuSwitch
            label="Auto answer"
            checked={state?.autoAnswer ?? false}
            disabled={!state}
            info="Paramount AI answers a finished question by itself, at most once every 15 seconds. This call only."
            onChange={chosen((on: boolean) =>
              onCommand({ type: "auto-answer", on }),
            )}
          />
          {props.onCompass && (
            <MenuSwitch
              label="Compass"
              checked={props.compassOn ?? false}
              info="Follows this meeting's goals and suggests the next question. This call only."
              onChange={chosen((on: boolean) => props.onCompass?.(on))}
            />
          )}
          {/* ADR-0123: no Voice switch any more (Voice mode is gone; own questions answer on a key press). */}
          {props.onClickThrough && (
            <MenuSwitch
              label="Click-through"
              checked={state?.clickThrough ?? false}
              disabled={!state}
              // ADR-0055 (amended 26 Nov 2026): the whole overlay passes clicks; only the shortcut turns it off here.
              info={`Every click and key on the whole overlay, the bars too, goes to the app behind, so you can work in it with the panels open. Turn it off with ${shownKeyLabel("click-through", props.mac ?? false)} (bar 1 says so).`}
              onChange={(on) => props.onClickThrough?.(on)}
            />
          )}
          {state?.style && (
            <MenuAction
              label="Answer preferences"
              icon={<SlidersHorizontal {...ICON} />}
              info="How answers are shaped: format, length and tone."
              onSelect={props.onPreferences}
            />
          )}
          {props.onEditSession && (
            <MenuAction
              label="Edit session"
              icon={<PenIcon />}
              info="Opens this session's details in another window. The call keeps running."
              onSelect={props.onEditSession}
            />
          )}
        </MenuBlock>

        <MenuBlock>
          <MenuAction
            label="Open call window"
            icon={<MonitorIcon />}
            onSelect={props.onCallWindow}
          />
          {props.onDownloadLog && (
            <MenuAction
              label="Download call log"
              icon={<FileDown {...ICON} />}
              info="Saves this computer's log of your recent calls: key presses, connections, notices and timings. No words, questions or answers. Send it to us when something went wrong on a call."
              onSelect={() => {
                props.onDownloadLog?.();
                props.onClose?.();
              }}
            />
          )}
          {/* ADR-0155: the detailed timings for this computer's calls, here because the desktop app's Settings open
            in the browser (another storage), where the switch could not reach the desktop app's calls. */}
          {props.onDownloadLog && (
            <MenuSwitch
              label="Timing trace"
              checked={trace}
              info="Adds detailed speech timings to the call log on this computer: times and counts only, never words. Applies to the call now running and the calls after it. For when we ask you to."
              // ADR-0105: a switch closes the menu once applied.
              onChange={chosen((on: boolean) => {
                setTraceEnabled(on);
                setTrace(on);
              })}
            />
          )}
          {props.onPosition && (
            <PositionGrid
              position={props.position ?? null}
              onSelect={chosen(props.onPosition)}
            />
          )}
          {props.onResetPosition && (
            <MenuAction
              label="Reset position"
              onSelect={props.onResetPosition}
            />
          )}
        </MenuBlock>
      </div>
    );
  },
);
