/**
 * Tests for the ⋮ menu's "Download call log" row in apps/web/src/features/live/overlay/LiveMenu.tsx (ADR-0145):
 * shown when the overlay can download; absent otherwise.
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CompactState } from '@/core/live/liveChannel';

vi.mock('@/platform', () => ({
  getPlatform: () => ({
    getShareProtection: async () => ({ supported: true, on: true }),
    setShareProtection: async (on: boolean) => ({ supported: true, on }),
    hotkeyModifier: () => 'Ctrl',
  }),
  isMacComputer: () => false,
}));
const { LiveMenu } = await import('@/features/live/overlay/LiveMenu');

/** A call's overlay state. */
const STATE: CompactState = {
  audio: { you: true, them: true },
  chips: [],
  answer: null,
  index: -1,
  total: 0,
  answering: false,
  capturing: false,
  notice: null,
  ended: false,
  autoAnswer: false,
  model: 'fast',
  smartAllowed: true,
  style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
};

/**
 * The menu as HTML.
 *
 * @param withLog True to give it a download handler.
 * @returns The markup.
 */
function menu(withLog: boolean): string {
  return renderToString(
    <LiveMenu
      state={STATE}
      onCommand={() => undefined}
      protection={{ supported: true, on: true }}
      onDisplay={() => undefined}
      onCallWindow={() => undefined}
      onPreferences={() => undefined}
      {...(withLog ? { onDownloadLog: () => undefined } : {})}
    />,
  );
}

describe('the ⋮ menu: Download call log (ADR-0145)', () => {
  it('shows the row when the overlay can download (its explanation opens from the info button)', () => {
    expect(menu(true)).toContain('Download call log');
  });

  it('leaves the row out without a handler', () => {
    expect(menu(false)).not.toContain('Download call log');
  });
});
