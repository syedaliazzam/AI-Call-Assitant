/**
 * File: apps/web/src/features/review/CompassResultsSection.tsx
 * Purpose: A call's Compass results (ADR-0168): the summary, how each goal ended with the words that showed it,
 *          the information gathered, what is still missing, follow-ups, next steps, actions, the follow-up draft
 *          (ADR-0172), "Save as my template" when it is offered (ADR-0170), and the questions Compass suggested
 *          (shown, used or skipped). A quote is a button that goes to its transcript line.
 * Used by: src/features/review/SessionReview.tsx, src/features/meetings/CallPane.tsx
 * Depends on: src/core/compass/resultsText.ts, src/core/storage (compass, types),
 *             src/features/compass/setup/draft.ts, src/ui (Badge, Button, Input)
 * Architecture: docs/decisions/ADR-0168-compass-after-call-results.md
 *
 * Call words are shown on screen only; nothing is logged.
 */
'use client';

import {
  COMPASS_LIMITS,
  type CompassFollowUp,
  type CompassGoalStatus,
  type Evidence,
} from '@kite/shared';
import { useState, type ReactNode } from 'react';
import {
  compassHeading,
  GOAL_STATUS_LABELS,
  goalLabel,
  followUpHeading,
  followUpText,
  lengthText,
  LOG_STATUS_LABELS,
} from '@/core/compass/resultsText';
import { saveCompassResults, saveCompassTemplate } from '@/core/storage/compass';
import type { StoredCompassResults } from '@/core/storage/types';
import { templateFromSetup } from '@/features/compass/setup/draft';
import { Badge, type BadgeTone } from '@/ui/Badge';
import { Button } from '@/ui/Button';
import { Input } from '@/ui/Input';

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
 * The follow-up draft, with a button that copies it.
 *
 * @param props.followUp The follow-up.
 * @returns The part.
 * Rendered by: CompassResultsSection
 */
function FollowUp({
  followUp,
}: {
  /** The follow-up. */
  followUp: CompassFollowUp;
}) {
  const [copied, setCopied] = useState(false);
  const text = followUpText(followUp);
  return (
    <Part title={followUpHeading(followUp)}>
      <p className="mt-1 whitespace-pre-wrap rounded-control border border-ui-border p-3">{text}</p>
      <div className="mt-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(text).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </Part>
  );
}

/**
 * "Save as my template" (ADR-0170), when the plan was used with few edits or the same edit was made again.
 *
 * @param props.row The results with the offer.
 * @returns The offer, or nothing.
 * Rendered by: CompassResultsSection
 */
function TemplateOffer({
  row,
}: {
  /** The results. */
  row: StoredCompassResults;
}) {
  const [name, setName] = useState('');
  const [state, setState] = useState<'open' | 'saved' | 'closed' | 'failed'>('open');
  if (!row.offer || !row.setup || state === 'closed') return null;
  const setup = row.setup;
  // Answered: the offer does not come back.
  const answered = () => {
    const { offer: _offer, setup: _setup, ...rest } = row;
    return saveCompassResults(rest);
  };
  if (state === 'saved') {
    return <p role="status">Saved to your templates. Choose it in a session’s Call plan step.</p>;
  }
  return (
    <div
      role="group"
      aria-label="Save as my template"
      className="flex flex-wrap items-end gap-2 rounded-control border border-ui-border p-3"
    >
      <p className="w-full">
        {row.offer === 'few-edits'
          ? 'This plan worked almost as it was. Save it as your template?'
          : 'You made the same change to this plan before. Save it as your template?'}
      </p>
      <div className="min-w-0 flex-1 basis-56">
        <Input
          label="Template name"
          maxLength={COMPASS_LIMITS.templateName}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <Button
        variant="secondary"
        size="sm"
        disabled={name.trim() === ''}
        onClick={() => {
          const contents = templateFromSetup(setup, name);
          if (!contents) return;
          saveCompassTemplate({ ...contents, id: '' })
            .then(answered)
            .then(
              () => setState('saved'),
              () => setState('failed'),
            );
        }}
      >
        Save as my template
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setState('closed');
          void answered().catch(() => undefined);
        }}
      >
        No, thanks
      </Button>
      {state === 'failed' && (
        <p role="alert" className="w-full text-ui-danger">
          The template could not be saved on this computer.
        </p>
      )}
    </div>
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
                      {score.answer && <span className="font-medium">: {score.answer}</span>}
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
          {(row.results.actions ?? []).length > 0 && (
            <Part title="Actions">
              <ul aria-label="Actions" className="mt-1 space-y-2">
                {(row.results.actions ?? []).map((action, index) => (
                  <li key={index}>
                    {action.text}
                    <span className="text-ui-muted">, {action.owner || 'no owner'}</span>
                    <span className="text-ui-muted">, {action.due || 'no date'}</span>
                    {quotes([action.evidence])}
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {row.results.followUp && <FollowUp followUp={row.results.followUp} />}
          <TemplateOffer key={row.callId} row={row} />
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
