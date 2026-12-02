/**
 * File: apps/web/src/core/storage/compassPanelPrefs.ts
 * Purpose: How the overlay's Compass panel is kept on this device (ADR-0166): its width, whether it is collapsed to
 *          the strip (the default on a Mac), and whether the Mac tip was closed.
 * Used by: src/features/live/CompactView.tsx, src/features/live/overlay/CompassSide.tsx
 * Depends on: localStorage (missing or blocked: the defaults)
 * Architecture: docs/decisions/ADR-0166-compass-overlay-panel.md
 */

/** The panel's width, CSS px. */
export const COMPASS_WIDTH = { min: 260, default: 300, max: 380 } as const;

/** The collapsed strip's width, CSS px. */
export const COMPASS_STRIP_WIDTH = 44;

/** The localStorage keys. */
const WIDTH_KEY = 'kite.compass.width';
const COLLAPSED_KEY = 'kite.compass.collapsed';
const TIP_KEY = 'kite.compass.macTip';

/**
 * Reads a key.
 *
 * @param key The key.
 * @returns The value, or null.
 * Called from: the getters below
 */
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Writes a key.
 *
 * @param key   The key.
 * @param value The value.
 * Called from: the setters below
 */
function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: it lasts for this call only.
  }
}

/**
 * A width inside the panel's limits.
 *
 * @param width The width, CSS px.
 * @returns The width.
 * Called from: getCompassWidth(), CompassDivider; tests
 */
export function clampCompassWidth(width: number): number {
  if (!Number.isFinite(width)) return COMPASS_WIDTH.default;
  return Math.round(Math.min(COMPASS_WIDTH.max, Math.max(COMPASS_WIDTH.min, width)));
}

/**
 * The remembered width.
 *
 * @returns The width, CSS px.
 * Called from: CompactView.tsx; tests
 */
export function getCompassWidth(): number {
  const raw = read(WIDTH_KEY);
  return raw === null ? COMPASS_WIDTH.default : clampCompassWidth(Number(raw));
}

/**
 * Remembers the width.
 *
 * @param width The width, CSS px.
 * Called from: CompactView.tsx; tests
 */
export function setCompassWidth(width: number): void {
  write(WIDTH_KEY, String(clampCompassWidth(width)));
}

/**
 * Whether the panel is collapsed to its strip.
 *
 * @param mac True on macOS: collapsed until the user opens it (a whole-screen share shows the overlay there).
 * @returns True when collapsed.
 * Called from: CompactView.tsx; tests
 */
export function getCompassCollapsed(mac: boolean): boolean {
  const raw = read(COLLAPSED_KEY);
  return raw === null ? mac : raw === 'true';
}

/**
 * Remembers whether the panel is collapsed.
 *
 * @param collapsed True for the strip.
 * Called from: CompactView.tsx; tests
 */
export function setCompassCollapsed(collapsed: boolean): void {
  write(COLLAPSED_KEY, String(collapsed));
}

/**
 * Whether the Mac tip was closed on this device.
 *
 * @returns True once closed.
 * Called from: CompassSide.tsx; tests
 */
export function macTipClosed(): boolean {
  return read(TIP_KEY) === 'seen';
}

/**
 * Closes the Mac tip for good.
 *
 * Called from: CompassSide.tsx; tests
 */
export function closeMacTip(): void {
  write(TIP_KEY, 'seen');
}
