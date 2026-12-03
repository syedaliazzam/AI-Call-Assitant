/**
 * File: apps/web/src/features/settings/HotkeyList.tsx
 * Purpose: Settings → Hotkeys: every shortcut with its keys and where it works, and, in the desktop app, any global
 *          shortcut another app already uses (ADR-0029). ADR-0139: the rows are grouped by purpose (Answers, Chat,
 *          Overlay & window, Screenshots, Click-through, Transcript, Recording), each a heading with a list; each row
 *          shows an icon (the overlay button's own where it has one), the action's name, a one-line description and
 *          its keys as separate key-cap chips ([⌘] [↵]) with the computer's symbols, which a screen reader reads as
 *          words ("Command, Enter"). A note above the list says the keys work only during a call.
 *          Kept from earlier: v1.3.0 (ADR-0056) the overlay's jump and nudge keys and Transcript for a desktop app
 *          with the six positions and the browser, an older desktop app's own move row; ADR-0095 / ADR-0128 a row
 *          shows the keys the desktop app reports holding (a Mac 1.8.2 app's ⌃ keys, a Windows app before 1.7.0's
 *          Ctrl+Alt+Arrows); ADR-0110 (amended 25 Nov 2026) in a browser the desktop-only shortcuts say "Desktop app
 *          only", and a shortcut another app holds says whether it still works with Paramount AI in front; ADR-0055
 *          (amended 26 Nov 2026) a warning when another app holds the Click-through key; ADR-0128 the list opens on
 *          this computer's set with a Mac / Windows switch, and Help shows this same list. ADR-0161: a row whose keys
 *          Teams, Meet or Zoom also use says which and for what (meetingClashWarning()). ADR-0162: the list has every
 *          hotkey, also in a browser (Rec, Escape), and the moved ones say "Changed" and what they were. ADR-0174: the
 *          two rows it moved also say who else uses their keys (HotkeyRow.note).
 * Used by: src/features/settings/Settings.tsx, src/features/help/HelpPage.tsx (the Hotkeys section)
 * Depends on: @kite/shared (hotkeyRows, heldRowKeys, keyCombos, spokenKeys, HOTKEY_GROUPS), src/platform,
 *             src/ui/KeyCap.tsx (KEY_ICONS), src/ui/icons.tsx, lucide-react, src/ui/useIsMac.ts, src/ui/shownKeys.ts,
 *             src/ui/SegmentedControl.tsx
 * Architecture: docs/architecture/kite-architecture-v3.1.md §7.3; docs/design/parakeet-parity.md; ADR-0128, ADR-0139
 * Theme: tokens from src/ui/tokens/theme.css
 */
'use client';

import {
  askKiteHeldOutsideCalls,
  desktopOnlyRow,
  heldRowKeys,
  HOTKEY_GROUPS,
  hotkeyLabel,
  hotkeyRows,
  keycapParts,
  keyCombos,
  meetingClashWarning,
  spokenKeys,
  type HotkeyGroupInfo,
  type HotkeyIcon,
  type HotkeyRow,
  type HotkeyStatus,
} from '@kite/shared';
import {
  ArrowLeftRight,
  AudioLines,
  Camera,
  Captions,
  Circle,
  CircleX,
  Crosshair,
  Eraser,
  Eye,
  MousePointerClick,
  PanelTop,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { getPlatform } from '@/platform';
import { ChatIcon, MoveIcon, PersonIcon, SparkIcon } from '@/ui/icons';
import { KEY_ICONS } from '@/ui/KeyCap';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { rememberHeldHotkeys } from '@/ui/shownKeys';
import { useIsMac } from '@/ui/useIsMac';

/**
 * Whether another app holds any of a row's global shortcuts.
 *
 * @param row      The row.
 * @param statuses What the desktop app found (null: not checked).
 * @returns True when one is taken.
 * Called from: HotkeyList; tests
 */
export function rowHasConflict(row: HotkeyRow, statuses: readonly HotkeyStatus[] | null): boolean {
  return (statuses ?? []).some(
    (status) => !status.registered && row.actions.includes(status.action),
  );
}

/**
 * The rows for a desktop app with or without the overlay's six positions. ADR-0162: every other row always shows
 * (recording's too: in a browser it says "Desktop app only").
 *
 * @param positions True for a desktop app from 1.3.0, or the browser.
 * @param mac       True on a Mac (ADR-0110: the Mac's keys).
 * @returns The rows to show.
 * Called from: HotkeyList; tests
 */
export function hotkeyRowsFor(positions: boolean, mac = false): readonly HotkeyRow[] {
  return hotkeyRows(mac).filter(
    (row) => row.shells === undefined || (row.shells === 'positions') === positions,
  );
}

/** ADR-0139: one group of the list, with the rows it shows. */
export interface RowGroup {
  /** The group (its id and heading). */
  group: HotkeyGroupInfo;
  /** Its rows, in the table's order (most used first). */
  rows: readonly HotkeyRow[];
}

/**
 * ADR-0139: the rows by group, in HOTKEY_GROUPS' order; a group with no rows (Recording without recording) is left
 * out.
 *
 * @param rows The rows to show (hotkeyRowsFor()).
 * @returns The groups with their rows.
 * Called from: HotkeyList; tests
 */
export function groupRows(rows: readonly HotkeyRow[]): RowGroup[] {
  return HOTKEY_GROUPS.map((group) => ({
    group,
    rows: rows.filter((row) => row.group === group.id),
  })).filter((entry) => entry.rows.length > 0);
}

/**
 * The keys a row shows: its own, or (ADR-0095) the ones the desktop app reports it really holds when they
 * differ. ADR-0128: a group row ("Command+Left / Right", the zoom keys) shows the held modifiers too, so a Mac 1.8.2
 * app reads ⌃ ← / → (ADR-0139) and a Mac 1.8.0 app ⌃ ⌥ ← / →; the rule is the shared heldRowKeys(), which Help uses
 * through this list.
 *
 * @param row      The row.
 * @param statuses What the desktop app reported (null in a browser, before it answers, or for the other
 *                 computer's set).
 * @param mac      True for the Mac's keys (ADR-0110: the Mac's keys are the row's own).
 * @returns The accelerator to show.
 * Called from: HotkeyList; tests
 */
export function rowKeys(
  row: HotkeyRow,
  statuses: readonly HotkeyStatus[] | null,
  mac = false,
): string {
  return heldRowKeys(row, statuses, mac);
}

/** ADR-0128: which computer's keys the list shows. */
export type KeySet = 'mac' | 'windows';

/** ADR-0128: the switch's two choices. */
const KEY_SETS = [
  { value: 'mac', label: 'Mac' },
  { value: 'windows', label: 'Windows' },
] as const;

/**
 * ADR-0110 (amended 25 Nov 2026): where a row works.
 *
 * @param row     The row.
 * @param desktop True in the desktop app (false in a browser).
 * @returns "Any app", "Paramount AI in front", or "Desktop app only" (a browser, for show or hide, moves,
 *          Click-through and Rec, which only the desktop app has).
 * Called from: HotkeyList; tests
 */
export function rowWhere(row: HotkeyRow, desktop: boolean): string {
  if (!desktop && desktopOnlyRow(row)) return 'Desktop app only';
  return row.scope === 'global' && desktop ? 'Any app' : 'Paramount AI in front';
}

/**
 * ADR-0110 (amended 25 Nov 2026): what a row says when another app holds its keys. The page handles some
 * shortcuts itself, which then still work with Paramount AI in front; the others do not work at all.
 *
 * @param row The row (with a conflict).
 * @returns The words after "In use by another app".
 * Called from: HotkeyList; tests
 */
export function conflictEffect(row: HotkeyRow): string {
  // ADR-0055 (amended 26 Nov 2026): Click-through's key is the one way to turn the mode off from the overlay.
  if (isClickThroughRow(row)) {
    return 'cannot turn Click-through off, so the bars keep their clicks in Click-through mode (W turns it off)';
  }
  return desktopOnlyRow(row)
    ? 'does not work during calls'
    : 'works only while Paramount AI is in front';
}

/**
 * Whether a row is Click-through's (ADR-0055 amended 26 Nov 2026: its key is the way to turn the mode off).
 *
 * @param row The row.
 * @returns True for the Click-through row.
 * Called from: conflictEffect(), HotkeyList; tests
 */
export function isClickThroughRow(row: HotkeyRow): boolean {
  return row.actions.includes('click-through');
}

/**
 * ADR-0055 (amended 26 Nov 2026), safety net (d): the warning when another app holds the Click-through key.
 *
 * @param keys The key as the user reads it ("Ctrl+Alt+X", "⌘ ⌥ X").
 * @returns The warning.
 * Called from: HotkeyList; tests
 */
export function clickThroughClashWarning(keys: string): string {
  return `Another app uses ${keys}, the shortcut that turns Click-through off. While Click-through is on, the whole overlay passes clicks to the app behind it and only that shortcut turns it off, so until you free it the bars keep their clicks in Click-through mode and W on bar 1 turns it off. The call window's "Turn click-through off" always works.`;
}

/**
 * ADR-0110 (amended 25 Nov 2026): on a Mac, macOS may give a shortcut to Paramount AI even when another app
 * (a window tool) uses the same keys, so "In use by another app" may never show there.
 */
export const MAC_CLASH_NOTE =
  'On a Mac, macOS may not tell Paramount AI that another app uses the same keys, so a clash may not show here. If a key does nothing during a call, check window tools such as Rectangle or Magnet.';

/**
 * ADR-0139 / ADR-0179: the note above the list: keys work only during a call; conflict-prone editing keys
 * are also released while the overlay is hidden or reduced to its green icon.
 *
 * @param mac     True while the list shows the Mac's set.
 * @param desktop True in the desktop app (false in a browser, which adds when its keys work).
 * @returns The note.
 * Called from: HotkeyList; tests
 */
export function callOnlyNote(mac: boolean, desktop: boolean): string {
  const examples = mac
    ? '⌘ ↵, ⌘ ⇧ ↵, ⌘ ⌥ ⌫ and the others'
    : 'Ctrl+Enter, Ctrl+Shift+Enter, Ctrl+Alt+Backspace and the others';
  const askAi = askKiteHeldOutsideCalls(mac)
    ? ' Open Ask AI is the one exception: it works whenever the desktop app runs.'
    : '';
  const browser = desktop
    ? ''
    : ' In a browser they work while the Paramount AI tab has the keyboard, except the ones marked “Desktop app only”.';
  const editing = desktop
    ? ' The answer-navigation and clear keys are also released while the overlay is hidden or reduced to its green icon.'
    : '';
  return `Hotkeys work only during a call. When the call ends, Paramount AI lets go of them, so ${examples} work as usual in other apps again.${editing}${askAi}${browser}`;
}

/**
 * ADR-0139: with the Mac set, what an older Mac app holds until it updates (the browser cannot ask the app; the
 * call's own bars show the keys it holds).
 */
export const OLD_MAC_APP_NOTE =
  'Mac desktop app 1.8.7 or earlier keeps the keys it came with (1.8.6 and 1.8.7: Move the overlay ⌘ ⌥ Home, End, Page Up, Page Down) until it updates itself. The call’s bars show the keys your app holds.';

/** ADR-0161: the same for Windows. */
export const OLD_WINDOWS_APP_NOTE =
  'Windows desktop app 1.7.11 or earlier keeps the keys it came with (1.7.10 and 1.7.11: Move the overlay Ctrl+Alt+Home, End, Page Up, Page Down) until it updates itself. The call’s bars show the keys your app holds.';

/** ADR-0139: the picture for each kind of row (the overlay button's own icon where it has one). */
const ROW_ICONS: Readonly<Record<HotkeyIcon, (props: { size?: number }) => ReactNode>> = {
  answer: SparkIcon,
  'own-question': PersonIcon,
  'prev-next': lucide(ArrowLeftRight),
  clear: lucide(Eraser),
  // The overlay's Chat button.
  chat: ChatIcon,
  'show-hide': lucide(Eye),
  zoom: lucide(ZoomIn),
  'script-bar': lucide(PanelTop),
  // The overlay's drag handle.
  move: MoveIcon,
  nudge: lucide(Crosshair),
  screenshot: lucide(Camera),
  'screenshot-voice': lucide(AudioLines),
  cancel: lucide(CircleX),
  'click-through': lucide(MousePointerClick),
  transcript: lucide(Captions),
  'clear-transcript': lucide(Eraser),
  record: lucide(Circle),
};

/**
 * A Lucide icon drawn like the named ones in src/ui/icons.tsx (hidden from screen readers, the same stroke).
 *
 * @param Glyph The Lucide icon.
 * @returns The icon component.
 * Called from: ROW_ICONS
 */
function lucide(Glyph: LucideIcon) {
  return function RowIcon({ size = 16 }: { size?: number }) {
    return <Glyph aria-hidden="true" size={size} strokeWidth={1.75} />;
  };
}

/** What a chip shows for the "…+Arrows" part (the four arrow keys). */
const ARROWS_CHIP = '← → ↑ ↓';

/**
 * ADR-0139: a row's keys as separate key-cap chips, one combination after another ("[⌘] [←] / [⌘] [→]"). The chips
 * are hidden from screen readers, which read the words instead ("Command, Left arrow or Command, Right arrow").
 *
 * @param props.keys The row's keys (rowKeys()).
 * @param props.mac  True for the Mac's symbols and key names.
 * @returns The chips.
 * Rendered by: HotkeyList
 */
export function KeyChips({ keys, mac }: { keys: string; mac: boolean }) {
  const combos = keyCombos(keys);
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1" data-key-chips="">
      <span className="sr-only">{combos.map((combo) => spokenKeys(combo, mac)).join(' or ')}</span>
      {combos.map((combo, index) => (
        <span key={combo} aria-hidden="true" className="inline-flex items-center gap-1">
          {index > 0 && <span className="px-0.5 text-ui-muted">/</span>}
          {keycapParts(combo, mac).map((part, at) => {
            const Icon = KEY_ICONS[part];
            return (
              <kbd
                key={`${part}-${at}`}
                data-key-chip={part}
                className="inline-flex h-6 min-w-6 items-center justify-center rounded-[6px] border border-ui-border bg-ui-keycap px-1.5 font-sans text-chip text-ui-text whitespace-nowrap"
              >
                {Icon ? <Icon size={14} /> : part === 'Arrows' ? ARROWS_CHIP : part}
              </kbd>
            );
          })}
        </span>
      ))}
    </span>
  );
}

/**
 * Never changes after load (the platform is fixed for the page's life).
 *
 * @returns An unsubscribe function that does nothing.
 * Called from: HotkeyList (useSyncExternalStore)
 */
const subscribeNever = () => () => undefined;

/**
 * ADR-0128: the desktop app's report as the list uses it for the set it shows. Only this computer's own set comes
 * from the app: the other computer's keys are the table's, and this app's clashes say nothing about them.
 *
 * @param viewMac  True while the list shows the Mac's set.
 * @param thisMac  True on a Mac.
 * @param statuses What the desktop app reported (null in a browser, or before it answers).
 * @returns The report for the shown set, or null.
 * Called from: HotkeyList; tests
 */
export function statusesForView(
  viewMac: boolean,
  thisMac: boolean,
  statuses: readonly HotkeyStatus[] | null,
): readonly HotkeyStatus[] | null {
  return viewMac === thisMac ? statuses : null;
}

/** Props for HotkeyList. */
export interface HotkeyListProps {
  /**
   * ADR-0139: the level of the group headings, under the heading the list sits in (Settings' and Help's "Hotkeys"
   * are h2, so the groups are h3 by default).
   */
  headingLevel?: 3 | 4;
}

/**
 * The shortcut list, grouped, with the Mac / Windows switch (ADR-0128, ADR-0139).
 *
 * @param props See HotkeyListProps.
 * @returns The list.
 * Rendered by: Settings.tsx, HelpPage.tsx
 */
export function HotkeyList({ headingLevel = 3 }: HotkeyListProps = {}) {
  const [reported, setReported] = useState<HotkeyStatus[] | null>(null);
  useEffect(() => {
    getPlatform()
      .checkHotkeys()
      .then((found) => {
        setReported(found);
        // ADR-0128: the key-caps and tooltips of this page read the same, newer report.
        rememberHeldHotkeys(found);
      })
      .catch(() => undefined);
  }, []);
  // ADR-0128: null until the user picks a set, so the list follows this computer (known after hydration).
  const [picked, setPicked] = useState<KeySet | null>(null);
  const positions = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().kind !== 'desktop' || getPlatform().overlayPositions(),
    () => true,
  );
  const thisMac = useIsMac();
  // ADR-0128: the set shown ("mac" shows ⌘ ⌥ ⇧, "windows" Ctrl Alt Shift), this computer's until picked.
  const mac = picked === null ? thisMac : picked === 'mac';
  const statuses = statusesForView(mac, thisMac, reported);
  // ADR-0110 (amended 25 Nov 2026): a browser has no global shortcuts, and none of the desktop-only ones.
  const desktop = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().kind === 'desktop',
    () => false,
  );
  const idBase = useId();
  const rows = hotkeyRowsFor(positions, mac);
  const conflicts = rows.filter((row) => rowHasConflict(row, statuses));
  // ADR-0055 (amended 26 Nov 2026): Click-through's key taken gets a warning of its own.
  const clickThroughClash = conflicts.find(isClickThroughRow);
  const Heading = headingLevel === 4 ? 'h4' : 'h3';
  return (
    <div data-hotkey-list="" data-key-set={mac ? 'mac' : 'windows'}>
      <p className="mb-3 text-[13px] text-ui-muted" data-call-only-note="">
        {callOnlyNote(mac, desktop)}
      </p>
      {/* ADR-0128: a small switch to see the other computer's keys; it opens on this computer's. */}
      <div className="mb-3 w-56">
        <SegmentedControl
          label="Keys for"
          options={KEY_SETS}
          value={mac ? 'mac' : 'windows'}
          onChange={(value) => setPicked(value)}
        />
      </div>
      {mac !== thisMac && (
        <p className="mb-3 text-[13px] text-ui-muted">
          {mac
            ? 'These are the keys on a Mac (Mac desktop app 1.8.9 or later, or a browser on a Mac).'
            : 'These are the keys on Windows (Windows desktop app 1.7.13 or later, or a browser on Windows).'}
        </p>
      )}
      {/* ADR-0139: the browser cannot ask an older Mac app which keys it holds, so this says it. */}
      <p className="mb-3 text-[13px] text-ui-muted" data-old-app-note="">
        {mac ? OLD_MAC_APP_NOTE : OLD_WINDOWS_APP_NOTE}
      </p>
      {mac && thisMac && desktop && (
        <p className="mb-3 text-[13px] text-ui-muted">{MAC_CLASH_NOTE}</p>
      )}
      {groupRows(rows).map(({ group, rows: groupRowList }) => {
        const headingId = `${idBase}-${group.id}`;
        return (
          <section
            key={group.id}
            aria-labelledby={headingId}
            data-hotkey-group={group.id}
            className="mt-5 first-of-type:mt-2"
          >
            <Heading id={headingId} className="mb-1 text-[14px] font-semibold text-ui-heading">
              {group.title}
            </Heading>
            {/* role="list": list-style none removes the list from some screen readers otherwise. */}
            <ul role="list" className="divide-y divide-ui-border border-y border-ui-border">
              {groupRowList.map((row) => {
                const Icon = ROW_ICONS[row.icon];
                const keys = rowKeys(row, statuses, mac);
                const taken = rowHasConflict(row, statuses);
                // A key only Paramount AI's own window reads (Transcript) takes nothing from the meeting.
                const isDefault = keys === (row.keysOverride ?? row.accelerator);
                const clash =
                  row.scope === 'global'
                    ? meetingClashWarning(keyCombos(keys), mac, isDefault)
                    : null;
                return (
                  <li
                    key={row.id}
                    data-hotkey-row={row.id}
                    className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5"
                  >
                    <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-control bg-ui-keycap text-ui-text">
                      <Icon size={16} />
                    </span>
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="text-[13px] font-semibold text-ui-text">
                        {row.label}
                        {/* ADR-0162: the moved ones, while the new keys are the ones shown. */}
                        {row.changedFrom && isDefault && (
                          <span data-changed="" className="ml-2 text-[12px] font-normal">
                            <span className="rounded-full border border-ui-border px-1.5 text-ui-text">
                              Changed
                            </span>{' '}
                            <span className="text-ui-muted">
                              Was {hotkeyLabel(row.changedFrom, mac)}
                            </span>
                          </span>
                        )}
                      </p>
                      <p className="text-[12px] text-ui-muted">
                        {row.description}{' '}
                        <span data-hotkey-where="">· {rowWhere(row, desktop)}</span>
                      </p>
                      {/* ADR-0174: about today's default keys only, never an older app's. */}
                      {row.note && isDefault && (
                        <p data-hotkey-note="" className="mt-1 text-[12px] text-ui-muted">
                          {row.note}
                        </p>
                      )}
                      {clash && (
                        <p
                          data-meeting-clash={isDefault ? 'kept' : 'warning'}
                          className={`mt-1 text-[12px] ${isDefault ? 'text-ui-muted' : 'text-ui-warning'}`}
                        >
                          {clash}
                        </p>
                      )}
                      {taken && (
                        <p className="mt-1 text-[12px] text-ui-danger">
                          In use by another app: {conflictEffect(row)}
                        </p>
                      )}
                    </div>
                    <div className="ml-10 shrink-0 sm:ml-0">
                      <KeyChips keys={keys} mac={mac} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {conflicts.length > 0 && (
        <p role="status" className="mt-3 text-[13px] text-ui-danger">
          Another app uses {conflicts.map((row) => row.label).join(', ')}. Close that app or change
          its shortcut. Until then each one works only while Paramount AI is in front, or not at all
          during calls, as its row says.
        </p>
      )}
      {clickThroughClash && (
        <p
          role="alert"
          data-click-through-clash=""
          className="mt-3 rounded-control border border-ui-warning bg-ui-warning-bg px-3 py-2 text-[13px] text-ui-text"
        >
          {clickThroughClashWarning(hotkeyLabel(rowKeys(clickThroughClash, statuses, mac), mac))}
        </p>
      )}
    </div>
  );
}
