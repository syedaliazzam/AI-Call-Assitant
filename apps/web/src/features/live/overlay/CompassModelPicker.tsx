/**
 * File: apps/web/src/features/live/overlay/CompassModelPicker.tsx
 * Purpose: The Compass side chat's model picker (ADR-0196, amended 16 Dec 2026): a small ✦ icon button in the chat
 *          input bar, like bar 1's live-answer picker (ModelChoice.tsx), that opens a compact menu of the Claude
 *          models (newest Opus first, then Sonnet, then Haiku) with a ✓ on the current one. Its tooltip names the
 *          model. Keyboard: Enter or Space opens it on the current model, the arrow keys, Home and End move, Enter or
 *          Space picks, Esc closes it and goes back to the button. It opens upward, inside the Compass panel, so the
 *          window needs no extra room and the menu is protected with it (ADR-0042). ADR-0199: the menu is placed from
 *          the input bar (the nearest positioned element), so it fits at the panel's smallest width too.
 * Used by: src/features/live/overlay/CompassChatPanel.tsx
 * Depends on: @kite/shared (the choices and their names), lucide-react, src/ui/Tooltip.tsx, ./parts.tsx (the bars'
 *             icon button), ./usePopupDismiss.ts (a press outside, Esc, the window losing focus)
 * Architecture: docs/decisions/ADR-0196-compass-chat-on-claude.md;
 *               docs/decisions/ADR-0094-switch-the-answer-model-during-a-call.md (the picker it matches)
 */
'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Check, Sparkles } from 'lucide-react';
import {
  COMPASS_CHAT_DEFAULT_MODEL,
  COMPASS_CHAT_MODEL_LABELS,
  COMPASS_CHAT_MODELS,
  type CompassChatModel,
} from '@kite/shared';
import { Tooltip } from '@/ui/Tooltip';
import { ICON_BUTTON } from './parts';
import { usePopupDismiss } from './usePopupDismiss';

/** Props for CompassModelPicker. */
export interface CompassModelPickerProps {
  /** The model in use. */
  model: CompassChatModel;
  /** True while Compass is off. */
  disabled: boolean;
  /** Called with a different choice. */
  onSelect: (model: CompassChatModel) => void;
  /** Called after any choice, so the panel can put the cursor back in the question box. */
  onPicked: () => void;
}

/**
 * The row an arrow, Home or End key moves to (the ends wrap round, as in any radio group).
 *
 * @param key   The key pressed.
 * @param at    The row with the focus.
 * @param count How many rows there are.
 * @returns The row's index, or null for any other key.
 * Called from: CompassModelPicker
 */
function nextRow(key: string, at: number, count: number): number | null {
  if (key === 'ArrowDown') return (at + 1) % count;
  if (key === 'ArrowUp') return (at - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * The picker: its button and, while open, its menu.
 *
 * @param props See CompassModelPickerProps.
 * @returns The picker.
 * Rendered by: CompassChatPanel
 */
export function CompassModelPicker({
  model,
  disabled,
  onSelect,
  onPicked,
}: CompassModelPickerProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const shown = open && !disabled;
  usePopupDismiss(shown, menu, (reason) => {
    setOpen(false);
    if (reason === 'escape') button.current?.focus();
  });
  // The keyboard starts on the current model, whichever way the menu was opened.
  useLayoutEffect(() => {
    if (shown) menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [shown]);
  /**
   * Moves the focus between the rows; Enter and Space press the focused row themselves.
   *
   * @param event The key press.
   */
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const at = rows.indexOf(event.target as HTMLElement);
    const next = nextRow(event.key, at, rows.length);
    if (next === null) return;
    event.preventDefault();
    rows[next]?.focus();
  };
  const name = COMPASS_CHAT_MODEL_LABELS[model];
  const isDefault = model === COMPASS_CHAT_DEFAULT_MODEL;
  return (
    // data-keeps-focus: a click on a panel's button otherwise gives the keyboard back to the app behind
    // (CompactView.tsx), and the window losing focus would close the menu at once.
    // ADR-0199: not positioned itself: the menu is placed from the input bar, which also keeps the button clear of
    // the panel's corner resize grips.
    <div className="inline-flex shrink-0" data-keeps-focus="">
      <Tooltip content={`Model: ${name}`} suppressed={shown}>
        <button
          ref={button}
          type="button"
          aria-label={`Compass model: ${name}`}
          aria-haspopup="true"
          aria-expanded={shown}
          data-compass-model={model}
          disabled={disabled}
          onClick={() => setOpen((was) => !was)}
          className={`${ICON_BUTTON} ${isDefault ? '' : 'ring-1 ring-inset ring-ui-accent-fill'}`}
        >
          {/* As bar 1's chip (ADR-0130): the default model's ✦ is the normal colour, another one's the accent. */}
          <span
            aria-hidden="true"
            className={`inline-flex ${isDefault ? 'text-ui-text' : 'text-ui-accent'}`}
          >
            <Sparkles size={15} strokeWidth={1.75} />
          </span>
        </button>
      </Tooltip>
      {shown && (
        <div
          ref={menu}
          role="radiogroup"
          aria-label="Compass model"
          data-menu="compass-model"
          onKeyDown={onKeyDown}
          // An inline place, not a class: theme.css puts every .k-overlay-menu under its button on the top row
          // and over it on the bottom row, and this one always opens upward, inside the panel.
          style={{ top: 'auto', bottom: 'calc(100% + 6px)' }}
          className="k-overlay-menu absolute right-0 z-40 flex w-44 flex-col rounded-menu border border-ui-border p-1.5 text-ui-text shadow-modal [-webkit-app-region:no-drag]"
        >
          <p className="px-3 pb-0.5 pt-1 text-[12px] font-medium text-ui-muted">Model</p>
          {COMPASS_CHAT_MODELS.map((choice) => {
            const checked = choice === model;
            return (
              <button
                key={choice}
                type="button"
                role="radio"
                aria-checked={checked}
                data-model={choice}
                // One Tab stop for the group, as a radio group has: the arrow keys move inside it.
                tabIndex={checked ? 0 : -1}
                onClick={() => {
                  setOpen(false);
                  if (!checked) onSelect(choice);
                  onPicked();
                }}
                className={`flex min-h-8 w-full items-center gap-2.5 rounded-control px-3 py-1 text-left text-[13px] text-ui-text hover:bg-ui-hover focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] ${checked ? 'font-semibold' : ''}`}
              >
                <span aria-hidden="true" className="inline-flex w-4 shrink-0 justify-center">
                  {checked && <Check size={15} strokeWidth={2.25} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{COMPASS_CHAT_MODEL_LABELS[choice]}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
