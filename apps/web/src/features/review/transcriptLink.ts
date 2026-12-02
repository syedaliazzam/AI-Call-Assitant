/**
 * File: apps/web/src/features/review/transcriptLink.ts
 * Purpose: Takes the reader from a Compass quote to its transcript line (ADR-0168): finds the turn that holds
 *          the line, scrolls to it and marks it for a moment. Turns carry their lines' ids in data-line-ids.
 * Used by: src/features/review/SessionReview.tsx, src/features/meetings/CallPane.tsx,
 *          src/features/review/ConversationSection.tsx, src/features/meetings/ConversationTab.tsx
 * Depends on: nothing (the page's DOM)
 * Architecture: docs/decisions/ADR-0168-compass-after-call-results.md
 *
 * Ids only; nothing is logged.
 */

/** The attribute that lists a turn's line ids, separated by spaces (a line id never holds one). */
export const LINE_IDS_ATTRIBUTE = 'data-line-ids';

/** How long the line stays marked, ms. */
export const LINE_MARK_MS = 2_500;

/** The look of a marked turn (the mark is data-marked on it). */
export const MARKED_CLASSES = 'data-[marked]:bg-ui-pale rounded-control';

/**
 * The value of LINE_IDS_ATTRIBUTE for a turn.
 *
 * @param parts The turn's parts.
 * @returns Its line ids, separated by spaces.
 * Called from: ConversationSection.tsx, ConversationTab.tsx
 */
export function lineIdsOf(parts: readonly { lineIds: readonly string[] }[]): string {
  return parts.flatMap((part) => [...part.lineIds]).join(' ');
}

/**
 * Scrolls to the turn that holds a line and marks it for LINE_MARK_MS.
 *
 * @param lineId The saved line's id.
 * @param root   Where to look (default: the page).
 * @returns True when the turn is on the page.
 * Called from: SessionReview.tsx, CallPane.tsx; tests
 */
export function showTranscriptLine(lineId: string, root: ParentNode = document): boolean {
  const turn = [...root.querySelectorAll<HTMLElement>(`[${LINE_IDS_ATTRIBUTE}]`)].find((element) =>
    (element.getAttribute(LINE_IDS_ATTRIBUTE) ?? '').split(' ').includes(lineId),
  );
  if (!turn) return false;
  turn.scrollIntoView?.({ block: 'center' });
  turn.setAttribute('data-marked', '');
  setTimeout(() => turn.removeAttribute('data-marked'), LINE_MARK_MS);
  return true;
}
