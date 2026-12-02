/**
 * File: apps/web/src/features/review/CompassResultsSection.tsx
 * Purpose: A call's Compass results (ADR-0168): the summary, how each goal ended with the words that showed it,
 *          the information gathered, what is still missing, follow-ups, next steps, and the questions Compass
 *          suggested (shown, used or skipped). A quote is a button that goes to its transcript line.
 * Used by: src/features/review/SessionReview.tsx, src/features/meetings/CallPane.tsx
 * Depends on: src/core/compass/resultsText.ts, src/core/storage/types.ts, src/ui/Badge.tsx
 * Architecture: docs/decisions/ADR-0168-compass-after-call-results.md
 *
 * Call words are shown on screen only; nothing is logged.
 */
'use client';

import type { CompassGoalStatus, Evidence } from '@kite/shared';
import type { ReactNode } from 'react';
import {
  compassHeading,
  GOAL_STATUS_LABELS,
  goalLabel,
  lengthText,
  LOG_STATUS_LABELS,
} from '@/core/compass/resultsText';
import type { StoredCompassResults } from '@/core/storage/types';
import { Badge, type BadgeTone } from '@/ui/Badge';

/** A goal status's colour. */
const STATUS_TONES: Readonly<Record<CompassGoalStatus, BadgeTone>> = {
  achieved: 'success',
  partial: 'warning',
  missing: 'neutral',
};

/** Props for CompassResultsSection. */
export interface CompassResultsSectionProps {
  /** The results, or null while there are none. */
  row: StoredCompassResults | null;
  /** Where they stand, when there are none ('' or absent: show nothing). */
  emptyText?: string | undefined;
  /** The ids of the call's saved lines: only their quotes are links. */
  lineIds: ReadonlySet<string>;
  /** Goes to a transcript line. */
  onShowLine: (lineId: string) => void;
}

/**
 * What to say for a call without results.
 *
 * @param state Where they stand (StoredCall.compass).
 * @returns The words, or undefined when Compass was off in the call.
 * Called from: SessionReview.tsx, CallPane.tsx; tests
 */
export function compassEmptyText(
  state: 'waiting' | 'retry' | 'saved' | 'skipped' | 'failed' | undefined,
): string | undefined {
  if (state === 'waiting') return 'Writing the Compass results…';
  if (state === 'retry') {
    return 'The Compass results could not be written yet. The desktop app tries again when it opens.';
  }
  if (state === 'skipped') return 'No Compass results — nothing was heard.';
  if (state === 'failed') return 'The Compass results could not be written.';
  // Written on another device and not here yet.
  if (state === 'saved') return 'The Compass results are on their way to this device.';
  return undefined;
}

/**
 * A quote: a button to its line when the line is saved, else plain words.
 *
 * @param props.evidence   The quote and its line.
 * @param props.linked     True when the line is saved.
 * @param props.onShowLine Goes to the line.
 * @returns The quote, or nothing without words.
 * Rendered by: CompassResultsSection
 */
function Quote({
  evidence,
  linked,
  onShowLine,
}: {
  /** The quote and its line. */
  evidence: Evidence;
  /** True when the line is saved. */
  linked: boolean;
  /** Goes to the line. */
  onShowLine: (lineId: string) => void;
}) {
  if (!evidence.quote) return null;
  const words = `“${evidence.quote}”`;
  return linked ? (
    <button
      type="button"
      aria-label={`Show in the transcript: ${words}`}
      onClick={() => onShowLine(evidence.lineId)}
      className="block text-left text-[13px] text-ui-link hover:underline focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] pointer-coarse:min-h-11"
    >
      {words}
    </button>
  ) : (
    <span className="block text-[13px] text-ui-muted">{words}</span>
  );
}

/**
 * One titled part.
 *
 * @param props.title    Its heading.
 * @param props.children Its content.
 * @returns The part.
 * Rendered by: CompassResultsSection
 */
function Part({
  title,
  children,
}: {
  /** Its heading. */
  title: string;
  /** Its content. */
  children: ReactNode;
}) {
  return (
    <div>
      <h3 className="font-semibold text-ui-heading">{title}</h3>
      {children}
    </div>
  );
}

/**
 * A bulleted part, or nothing without items.
 *
 * @param props.title The heading.
 * @param props.items The items.
 * @returns The part.
 * Rendered by: CompassResultsSection
 */
function BulletPart({
  title,
  items,
}: {
  /** The heading. */
  title: string;
  /** The items. */
  items: readonly string[];
}) {
  if (items.length === 0) return null;
  return (
    <Part title={title}>
      <ul aria-label={title} className="mt-1 list-disc space-y-1 pl-5">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </Part>
  );
}

/**
 * The Compass results.
 *
 * @param props See CompassResultsSectionProps.
 * @returns The section, or nothing for a call without Compass.
 * Rendered by: SessionReview.tsx, CallPane.tsx
 */
export function CompassResultsSection({
  row,
  emptyText,
  lineIds,
  onShowLine,
}: CompassResultsSectionProps) {
  if (!row && !emptyText) return null;
  const quotes = (evidence: readonly Evidence[]) =>
    evidence.map((one, index) => (
      <Quote key={index} evidence={one} linked={lineIds.has(one.lineId)} onShowLine={onShowLine} />
    ));
  return (
    <section
      aria-label="Compass results"
      className="border border-ui-border rounded-card bg-ui-surface shadow-card p-5"
    >
      <h2 className="text-[18px] font-semibold text-ui-heading">
        {row ? compassHeading(row) : 'Compass results'}
      </h2>
      {!row ? (
        <p className="mt-2 text-[13px] text-ui-muted">{emptyText}</p>
      ) : (
        <div className="mt-3 space-y-4 text-[13px] text-ui-text">
          <p className="text-ui-muted">{lengthText(row)}</p>
          {row.results.summary && (
            <Part title="Summary">
              <p className="mt-1">{row.results.summary}</p>
            </Part>
          )}
          {row.results.scorecard.length > 0 && (
            <Part title="Goals">
              <ul aria-label="Goals" className="mt-1 space-y-2">
                {row.results.scorecard.map((score) => (
                  <li key={score.goalId} className="flex flex-wrap items-start gap-x-2 gap-y-1">
                    <Badge tone={STATUS_TONES[score.status]}>
                      {GOAL_STATUS_LABELS[score.status]}
                    </Badge>
                    <span className="min-w-0 flex-1">
                      {goalLabel(row.goals, score.goalId)}
                      {score.note && <span className="text-ui-muted"> — {score.note}</span>}
                      {quotes(score.evidence)}
                    </span>
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {row.results.facts.length > 0 && (
            <Part title="Information gathered">
              <ul aria-label="Information gathered" className="mt-1 space-y-2">
                {row.results.facts.map((fact, index) => (
                  <li key={index}>
                    <span className="font-medium">{fact.key}:</span> {fact.value}
                    {quotes([fact.evidence])}
                  </li>
                ))}
              </ul>
            </Part>
          )}
          <BulletPart title="Still missing" items={row.results.missing} />
          <BulletPart title="Follow up on" items={row.results.followUps} />
          <BulletPart title="Next steps" items={row.results.nextSteps} />
          {row.log.length > 0 && (
            <Part title="Questions Compass suggested">
              <ul aria-label="Questions Compass suggested" className="mt-1 space-y-1">
                {row.log.map((entry, index) => (
                  <li key={index}>
                    {entry.text}{' '}
                    <span className="text-ui-muted">({LOG_STATUS_LABELS[entry.status]})</span>
                  </li>
                ))}
              </ul>
            </Part>
          )}
        </div>
      )}
    </section>
  );
}
