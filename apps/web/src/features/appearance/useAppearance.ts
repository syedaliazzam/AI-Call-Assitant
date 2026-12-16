/**
 * File: apps/web/src/features/appearance/useAppearance.ts
 * Purpose: The theme and text size for a desktop panel (v1.1.0, ADR-0041): the saved choices (shared by every
 *          Kite window on this device) and the theme actually painted. ADR-0198: there is no UI zoom any more;
 *          a zoom stored by an earlier version is forgotten here.
 * Used by: src/features/home/HomePanel.tsx, src/features/live/CompactLive.tsx
 * Depends on: src/core/storage/appearancePrefs.ts
 * Architecture: docs/design/kite-ui-theme.md; ADR-0041
 */
'use client';

import { useEffect, useSyncExternalStore } from 'react';
import {
  forgetStoredZoom,
  getFontScale,
  getTheme,
  resolveTheme,
  subscribeAppearance,
  THEME_DEFAULTS,
  type ResolvedTheme,
  type ThemeChoice,
  type ThemeSurface,
} from '@/core/storage/appearancePrefs';

/** The media query for a system set to dark. */
const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Listens for the system's light or dark setting changing.
 *
 * @param listener Called after a change.
 * @returns A function that stops listening.
 * Called from: useAppearance()
 */
function subscribeSystem(listener: () => void): () => void {
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

/**
 * Whether the system prefers dark.
 *
 * @returns True when it does.
 * Called from: useAppearance()
 */
const systemPrefersDark = () => window.matchMedia(DARK_QUERY).matches;

/** What useAppearance() returns. */
export interface Appearance {
  /** The theme the user chose. */
  theme: ThemeChoice;
  /** The theme to paint. */
  resolved: ResolvedTheme;
  /** The overlay's text size. */
  fontScale: number;
}

/**
 * The saved appearance, kept up to date. Server render: the surface's default theme.
 *
 * @param surface Whose theme: 'dashboard' (home panel) or 'call' (compact view, call windows; v1.3.0).
 * @returns The appearance.
 * Called from: HomePanel.tsx, CompactLive.tsx, LiveAnswers.tsx, LiveCallLayout.tsx,
 *              BrowserCallLayout.tsx, TranscriptStrip.tsx
 */
export function useAppearance(surface: ThemeSurface): Appearance {
  const theme = useSyncExternalStore<ThemeChoice>(
    subscribeAppearance,
    () => getTheme(surface),
    () => THEME_DEFAULTS[surface],
  );
  const fontScale = useSyncExternalStore(subscribeAppearance, getFontScale, () => 1);
  const prefersDark = useSyncExternalStore(subscribeSystem, systemPrefersDark, () => true);
  useEffect(forgetStoredZoom, []);
  return { theme, resolved: resolveTheme(theme, prefersDark), fontScale };
}
