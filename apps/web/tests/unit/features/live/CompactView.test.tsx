/**
 * Tests for apps/web/src/features/live/CompactView.tsx (ADR-0113), from its markup (Node has no layout
 * engine, so widths are checked as the classes and styles that make them): the bars' column is as wide as
 * bar 1 (w-fit, never wider than the window) and lines up by the position's column (left, centre, right;
 * centred with no position); the pieces under bar 1 fill that column without widening it; with the answer
 * open the panels' block takes its remembered share of the bars' width, and with the transcript alone it
 * fills it; the answer's corner grip sits on the side that moves (bottom left on a right position) and its
 * Clear button always shows its key. ADR-0115: before any drag the answer alone is 62 % of the bars' width
 * and the pair beside the transcript the bars' whole width; the question carries a muted "Question:" label.
 * ADR-0118: bar 2 (the transcript bar) stays with the words when the full transcript opens under it, a warning
 * has its own line between them, and both are mirrored on the bottom row.
 * 27 Nov 2026 (ADR-0124 and ADR-0119 amended): the answer alone and the pair line up by the position's column on
 * all six positions, and the pair is one row of min(window, max(720 px, 1.4 × bar 1)) whatever share was dragged.
 */
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OverlayPreset } from '@kite/shared';
import type { CompactState } from '@/core/live/liveChannel';
import type { OverlayPanels } from '@/core/storage/overlayPrefs';

vi.mock('@/platform', () => ({
  getPlatform: () => ({
    getShareProtection: async () => ({ supported: true, on: true }),
    setShareProtection: async (on: boolean) => ({ supported: true, on }),
    hotkeyModifier: () => 'Ctrl',
  }),
  // ADR-0120 §4: the recording warning asks whether this is a Mac (useIsMac); here it is not.
  isMacComputer: () => false,
}));
const { clampPanelHeight, CompactView, OVERLAY_BARS_WIDTH } =
  await import('@/features/live/CompactView');

/** A call with one finished answer on screen. */
const ANSWERED: CompactState = {
  audio: { you: true, them: true },
  chips: [{ id: 'c1', speaker: 'them', text: 'tell me about' }],
  answer: {
    id: 'a1',
    question: 'how would you design it',
    text: 'Start from latency.\n- Stream every stage',
    headline: 'Start from latency.',
    claims: [],
    askedAt: 0,
    rating: null,
    reported: false,
    auto: false,
    status: 'done',
    mode: 'answer',
    error: null,
    unavailable: false,
  },
  index: 0,
  total: 1,
  answering: false,
  capturing: false,
  notice: null,
  ended: false,
};

/** ADR-0119 amended: the pair's row in the markup (1.4 × bar 1, at least 720 px, at most the window). */
const PAIR_ROW = /data-panels-block=""[^>]*style="width:min\(100cqw, 1000px\)"/;

/** The fake storage's contents. */
let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

/**
 * The overlay as HTML, as the desktop app shows it (see-through, with the shell's resize steps).
 *
 * @param position The overlay's position (undefined: none, as in a browser).
 * @param panels   Which panels are open.
 * @param state    What the live page shows (a call with one answer by default).
 * @returns The markup.
 */
function overlay(
  position: OverlayPreset | undefined,
  panels: OverlayPanels = { transcript: false, answer: true },
  state: CompactState = ANSWERED,
): string {
  return renderToString(
    <CompactView
      state={state}
      protection={{ supported: true, on: true }}
      onCommand={() => undefined}
      glass
      panels={panels}
      onPanels={() => undefined}
      {...(position ? { position } : {})}
      onResize={() => undefined}
    />,
  );
}

/**
 * The class attribute of the first element carrying a data attribute.
 *
 * @param html      The markup.
 * @param attribute The data attribute (for example data-bars-column).
 * @returns Its class list, or '' when there is none.
 */
function classOf(html: string, attribute: string): string {
  const tag = html.match(new RegExp(`<[^>]*${attribute}=""[^>]*>`))?.[0] ?? '';
  return tag.match(/class="([^"]*)"/)?.[1] ?? '';
}

/**
 * The page root's class attribute (the first element with k-overlay-root).
 *
 * @param html The markup.
 * @returns Its class list.
 */
function rootClass(html: string): string {
  return html.match(/class="([^"]*k-overlay-root[^"]*)"/)?.[1] ?? '';
}

describe('CompactView (ADR-0113)', () => {
  it('aligns the bars and panels to the selected screen column', () => {
    for (const position of [
      'top-left',
      'bottom-left',
      'top-center',
      'top-right',
      'bottom-right',
    ] as const) {
      expect(rootClass(overlay(position))).toContain(
        position.endsWith('left')
          ? 'items-start'
          : position.endsWith('right')
            ? 'items-end'
            : 'items-center',
      );
    }
    expect(rootClass(overlay(undefined))).toContain('items-center');
  });

  it('keeps every bar at the same fixed 700 px width, and the pieces under bar 1 at its width', () => {
    const html = overlay('top-left');
    const column = classOf(html, 'data-bars-column');
    expect(column).toContain('w-full');
    expect(column).toContain('max-w-[700px]');
    expect(OVERLAY_BARS_WIDTH).toBe(700);
    expect(html).toContain('w-0 min-w-full');
    // Mirrored on the bottom row, as the page was.
    expect(classOf(overlay('bottom-left'), 'data-bars-column')).toContain('flex-col-reverse');
  });

  it('gives each layout its independent default width', () => {
    // ADR-0115: never dragged, the answer alone is 62 % of the bars (it was 100 %). ADR-0119 amended: beside the
    // transcript the pair is its own row, 1.4 × bar 1 (at least 720 px, never wider than the window).
    expect(overlay('top-left')).toMatch(
      /data-panels-block=""[^>]*style="width:min\(100cqw, 560px\)"/,
    );
    expect(overlay('top-left', { transcript: true, answer: true })).toMatch(PAIR_ROW);
    const html = overlay('top-right');
    expect(html).toMatch(/data-panels-block=""[^>]*style="width:min\(100cqw, 560px\)"/);
    // The answer and pair follow the right column beneath the fixed bars.
    expect(html).toMatch(
      /class="[^"]*items-end[^"]*w-0 min-w-full[^"]*"><div data-gap="" data-panels-block/,
    );
    expect(overlay('top-right', { transcript: true, answer: true })).toMatch(
      /class="[^"]*items-end[^"]*w-0 min-w-full[^"]*"><div data-gap="" data-panels-block/,
    );
    expect(classOf(html, 'data-panels-block')).toContain('@container');
    // ADR-0119 amended: the dragged share is the answer alone's; the pair keeps its own row.
    expect(overlay('top-right', { transcript: true, answer: true })).toMatch(PAIR_ROW);
    // The transcript alone still fills the bars' width.
    expect(overlay('top-right', { transcript: true, answer: false })).toMatch(
      /data-panels-block=""[^>]*style="width:min\(100cqw, 400px\)"/,
    );
  });

  it('uses a 330 px default height and reduces it on short displays', () => {
    expect(clampPanelHeight(330, 900)).toBe(330);
    expect(clampPanelHeight(330, 420)).toBe(270);
    expect(clampPanelHeight(900, 1000)).toBe(700);
    expect(clampPanelHeight(100, 900)).toBe(200);
  });

  it('keeps the answer panel at least as wide as its button strip, with the Clear key always shown', () => {
    const html = overlay('top-center');
    expect(classOf(html, 'data-answer-panel')).toContain('overflow-hidden');
    // The text under the strip never sets the panel's smallest width.
    expect(html).toContain('[contain:inline-size]');
    // The key-cap after "Clear" has no width rule hiding it (until ADR-0113: hidden under 620 px).
    const clear = html.match(/aria-label="Clear answers"[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? '';
    expect(clear).toContain('Clear');
    expect(clear).toContain('inline-flex');
    expect(clear).not.toMatch(/class="(?:[^"]* )?hidden[ "]/);
  });

  it('labels the question with a muted "Question:" before it, inside the accent bar (ADR-0115)', () => {
    const html = overlay('top-left');
    const card = html.match(/<p aria-label="Question"[^>]*>([\s\S]*?)<\/p>/);
    expect(card?.[0]).toContain('border-l-2');
    const label = card?.[1]?.match(/<span([^>]*)>([^<]*)<\/span>/);
    expect(label?.[2]).toBe('Question:');
    // Subtle: hidden from screen readers (the paragraph is named), smaller, lighter and grey.
    expect(label?.[1]).toContain('aria-hidden="true"');
    expect(label?.[1]).toContain('text-ui-muted');
    expect(label?.[1]).toContain('font-medium');
    // The question's words follow it, still the bold title.
    expect(card?.[1]).toContain('How would you design it');
    expect(card?.[0]).toMatch(/class="[^"]*font-semibold[^"]*text-ui-heading/);
  });

  it('ADR-0123: says "Your question:" when the question is the user’s own words', () => {
    const mine = overlay('top-left', undefined, {
      ...ANSWERED,
      answer: { ...ANSWERED.answer!, mode: 'chat', yours: true },
    });
    expect(mine).toMatch(/data-question-label="yours"[^>]*>Your question:</);
    expect(overlay('top-left')).toMatch(/data-question-label="theirs"[^>]*>Question:</);
  });

  it('puts the corner grip on the side that moves', () => {
    const both = { transcript: true, answer: true };
    expect(overlay('top-left', both).match(/data-panel-grip="se"/g)).toHaveLength(2);
    expect(overlay('top-center', both)).toContain('data-panel-split');
    expect(overlay('top-right', both)).toContain('data-panel-grip="sw"');
    expect(overlay('bottom-right', both)).toContain('data-panel-grip="sw"');
    // ADR-0124 amended: the answer alone lines up by the position too, so on a right position its left edge moves.
    expect(overlay('top-right')).toContain('data-panel-grip="se"');
    expect(overlay('top-center')).toContain('data-panel-grip="se"');
    expect(overlay('bottom-left')).toContain('data-panel-grip="se"');
  });
});

describe('CompactView (ADR-0124: transcript and answer the same height; amended: aligned by the position)', () => {
  it('makes the transcript exactly as tall as the answer side by side, and only then', () => {
    const pair = classOf(
      overlay('top-center', { transcript: true, answer: true }),
      'data-transcript-panel',
    );
    expect(pair).toContain('shrink-0');
    // It scrolls inside itself (its own scroll area; "Scroll to bottom" when scrolled up).
    expect(pair).toContain('overflow-hidden');
    expect(pair).toContain('min-h-0');
    // The transcript alone keeps its own height.
    expect(
      classOf(overlay('top-center', { transcript: true, answer: false }), 'data-transcript-panel'),
    ).not.toContain('--k-pair-height');
  });

  it('gives the pair the default answer height even before the first answer', () => {
    const none: CompactState = { ...ANSWERED, answer: null, index: -1, total: 0 };
    expect(overlay('top-center', { transcript: true, answer: true }, none)).toContain(
      'data-answer-panel="" data-fixed-panel=""',
    );
    // The answer alone with no answer yet stays as small as its "no answer" view.
    expect(overlay('top-center', { transcript: false, answer: true }, none)).not.toContain(
      'data-min-height',
    );
  });

  it('aligns the answer and pair below the bars at all six positions', () => {
    const positions: OverlayPreset[] = [
      'top-left',
      'top-center',
      'top-right',
      'bottom-left',
      'bottom-center',
      'bottom-right',
    ];
    for (const position of positions) {
      for (const transcript of [false, true]) {
        const html = overlay(position, { transcript, answer: true });
        const column = position.endsWith('left')
          ? 'items-start'
          : position.endsWith('right')
            ? 'items-end'
            : 'items-center';
        expect(html).toMatch(
          new RegExp(
            `class="[^"]*${column}[^"]*w-0 min-w-full[^"]*"><div data-gap="" data-panels-block`,
          ),
        );
        expect(rootClass(html)).toContain(column);
      }
    }
    // With no position (a browser's picture-in-picture window) everything is centred, as before.
    expect(overlay(undefined)).toMatch(
      /class="[^"]*items-center[^"]*w-0 min-w-full[^"]*"><div data-gap="" data-panels-block/,
    );
  });
});

/** A call where the other side cannot be heard (a warning with its button). */
const SILENT_THEM: CompactState = {
  ...ANSWERED,
  callNotice: {
    kind: 'them-silent',
    text: "We can't hear the other side — check the audio source.",
    detail: '',
    action: { list: 'audio', label: 'Choose audio source' },
  },
};

describe('CompactView (ADR-0118: the transcript bar like ParakeetAI)', () => {
  it('keeps bar 2 with the live words when the full transcript opens, and the panel under it', () => {
    const html = overlay('top-left', { transcript: true, answer: true });
    const bar2 = html.indexOf('aria-label="Status bar"');
    const panel = html.indexOf('aria-label="Transcript panel"');
    expect(bar2).toBeGreaterThan(-1);
    expect(panel).toBeGreaterThan(bar2);
    // Only one status bar (the panel has no header of its own) and it still shows the words.
    expect(html.split('aria-label="Status bar"')).toHaveLength(2);
    expect(html).toContain('tell me about');
    expect(html).toContain('aria-label="Close the transcript"');
    // Bar 1 has no Transcript switch any more.
    expect(html).not.toContain('aria-label="Transcript"');
  });

  it('shows a warning in its own line under bar 2, never in place of the words', () => {
    const html = overlay('top-left', { transcript: false, answer: true }, SILENT_THEM);
    const bar2 = html.indexOf('aria-label="Status bar"');
    const line = html.indexOf('data-status="them-silent"');
    expect(line).toBeGreaterThan(bar2);
    expect(line).toBeLessThan(html.indexOf('data-panels-block'));
    expect(html).toContain('Choose audio source');
    expect(html).toContain('tell me about');
    // No line at all when nothing applies.
    expect(overlay('top-left')).not.toContain('data-status=');
  });

  it('mirrors bar 2 and the warning line on the bottom row (the line above bar 2)', () => {
    const top = overlay('top-left', { transcript: false, answer: true }, SILENT_THEM);
    const bottom = overlay('bottom-left', { transcript: false, answer: true }, SILENT_THEM);
    // The wrapper that holds bar 2 and the line: a column on the top row, reversed on the bottom row.
    const wrapper = (html: string) =>
      html.match(
        /<div data-gap="" class="([^"]*)"><div class="[^"]*"[^>]*data-bars=""[^>]*><div role="group" aria-label="Status bar"/,
      )?.[1] ?? '';
    expect(wrapper(top)).toMatch(/(^| )flex-col( |$)/);
    expect(wrapper(bottom)).toContain('flex-col-reverse');
  });
});

describe('CompactView (ADR-0119: side by side from the window width)', () => {
  it('makes the root the named container "overlay" that the panels follow', () => {
    expect(rootClass(overlay('top-left'))).toContain('@container/overlay');
    const area = classOf(
      overlay('top-left', { transcript: true, answer: true }),
      'data-panels-area',
    );
    expect(area).toContain('@min-[600px]/overlay:flex-row');
    // The bottom row is mirrored, as before.
    const bottom = classOf(
      overlay('bottom-left', { transcript: true, answer: true }),
      'data-panels-area',
    );
    expect(bottom).toContain('flex-col-reverse');
    expect(bottom).toContain('@min-[600px]/overlay:items-end');
  });

  it('makes the pair one row 1.4 × bar 1 wide (at least 720, at most the window), only with both open', () => {
    const html = overlay('top-center', { transcript: true, answer: true });
    expect(html).toMatch(PAIR_ROW);
    // Not held to the bars' width (it may be wider than bar 1; the window grows for it).
    expect(classOf(html, 'data-panels-block')).toContain('max-w-none');
    // One panel alone keeps ADR-0113 / ADR-0115's width (the answer's share, the transcript the bars' width).
    expect(classOf(overlay('top-center'), 'data-panels-block')).toContain('max-w-full');
    expect(overlay('top-center')).not.toMatch(/data-panels-block=""[^>]*140%/);
    expect(overlay('top-center', { transcript: true, answer: false })).toMatch(
      /data-panels-block=""[^>]*style="width:min\(100cqw, 400px\)"/,
    );
    // No hold on the bars in the markup: the page writes it only while the window is grown (usePairWindow).
    expect(html).not.toMatch(/data-bars-column=""[^>]*style=/);
  });

  it('keeps each panel’s minimum (transcript 240, answer 340) side by side, by the window', () => {
    const html = overlay('top-left', { transcript: true, answer: true });
    expect(html).toContain('data-panel-split');
    expect(html.match(/data-panel-grip="se"/g)).toHaveLength(2);
    // No query left on the block's own width.
    expect(html).not.toMatch(/@min-\[600px\]:(flex-row|min-w|grow-0|basis|flex )/);
  });
});
