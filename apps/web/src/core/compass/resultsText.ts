/**
 * File: apps/web/src/core/compass/resultsText.ts
 * Purpose: Compass results and setup as plain text (ADR-0168): the paragraphs of the notes PDF (and so of the
 *          Google Drive document), and the lines an Ask AI chat reads when a session is attached. Pure.
 * Used by: src/core/drive/callFiles.ts, src/core/askKite/chat.ts, src/features/review/CompassResultsSection.tsx
 * Depends on: @kite/shared (types), src/core/storage/types.ts
 * Architecture: docs/decisions/ADR-0168-compass-after-call-results.md
 *
 * All of it is the user's own content; nothing here is logged or sent.
 */
import {
  MEETING_TYPE_LABELS,
  type CompassGoal,
  type CompassGoalStatus,
  type CompassLogStatus,
  type CompassSetup,
} from '@kite/shared';
import type { PdfLine } from '../review/pdf';
import type { StoredCompassResults } from '../storage/types';

/** A goal's status in words. */
export const GOAL_STATUS_LABELS: Readonly<Record<CompassGoalStatus, string>> = {
  achieved: 'Achieved',
  partial: 'Partly',
  missing: 'Missing',
};

/** What happened to a suggestion, in words. */
export const LOG_STATUS_LABELS: Readonly<Record<CompassLogStatus, string>> = {
  shown: 'shown',
  used: 'used',
  skipped: 'skipped',
};

/**
 * The section's heading.
 *
 * @param row The results.
 * @returns "Compass results", with "(Practice)" for a conversation on one's own.
 * Called from: compassParagraphs(), compassResultsText(), CompassResultsSection.tsx
 */
export function compassHeading(row: Pick<StoredCompassResults, 'results'>): string {
  return row.results.practice ? 'Compass results (Practice)' : 'Compass results';
}

/**
 * A goal's label.
 *
 * @param goals  The goals of the call.
 * @param goalId The goal.
 * @returns Its label, or the id when the goal is not known.
 * Called from: compassParagraphs(), compassResultsText(), CompassResultsSection.tsx
 */
export function goalLabel(goals: readonly CompassGoal[], goalId: string): string {
  return goals.find((goal) => goal.id === goalId)?.label ?? goalId;
}

/**
 * The length line.
 *
 * @param row The results.
 * @returns For example "32 min (planned 30 min)".
 * Called from: compassParagraphs(), CompassResultsSection.tsx
 */
export function lengthText(
  row: Pick<StoredCompassResults, 'minutesUsed' | 'plannedMinutes'>,
): string {
  return row.plannedMinutes
    ? `${row.minutesUsed} min (planned ${row.plannedMinutes} min)`
    : `${row.minutesUsed} min`;
}

/**
 * The results as PDF paragraphs: the summary, the scorecard with its quotes, facts, what is missing,
 * follow-ups, next steps, and the suggestion log.
 *
 * @param row The results.
 * @returns The paragraphs (a blank line first, so they follow whatever came before).
 * Called from: core/drive/callFiles.ts (the notes PDF); tests
 */
export function compassParagraphs(row: StoredCompassResults): PdfLine[] {
  const { results, goals } = row;
  const lines: PdfLine[] = [
    { text: '' },
    { text: compassHeading(row), bold: true },
    { text: lengthText(row) },
  ];
  const section = (heading: string, body: PdfLine[]) => {
    if (body.length === 0) return;
    lines.push({ text: '' }, { text: heading, bold: true }, ...body);
  };
  const quote = (text: string): PdfLine[] => (text ? [{ text: `“${text}”`, indent: 14 }] : []);
  section('Summary', results.summary ? [{ text: results.summary }] : []);
  section(
    'Goals',
    results.scorecard.flatMap((score) => [
      {
        text: `- ${GOAL_STATUS_LABELS[score.status]}: ${goalLabel(goals, score.goalId)}${score.note ? ` (${score.note})` : ''}`,
      },
      ...score.evidence.flatMap((evidence) => quote(evidence.quote)),
    ]),
  );
  section(
    'Information gathered',
    results.facts.flatMap((fact) => [
      { text: `- ${fact.key}: ${fact.value}` },
      ...quote(fact.evidence.quote),
    ]),
  );
  const bullets = (items: readonly string[]): PdfLine[] =>
    items.map((item) => ({ text: `- ${item}` }));
  section('Still missing', bullets(results.missing));
  section('Follow up on', bullets(results.followUps));
  section('Next steps', bullets(results.nextSteps));
  section(
    'Questions Compass suggested',
    row.log.map((entry) => ({ text: `- ${entry.text} (${LOG_STATUS_LABELS[entry.status]})` })),
  );
  return lines;
}

/**
 * The results as plain text for an Ask AI chat (no quotes and no suggestion log: the chat prepares the next
 * conversation).
 *
 * @param row The results.
 * @returns The lines.
 * Called from: core/askKite/chat.ts (sessionAttachment); tests
 */
export function compassResultsText(row: StoredCompassResults): string[] {
  const { results, goals } = row;
  const list = (heading: string, items: readonly string[]) =>
    items.length > 0 ? [`${heading}:`, ...items.map((item) => `- ${item}`)] : [];
  return [
    `${compassHeading(row)}, ${lengthText(row)}:`,
    ...(results.summary ? [`Summary: ${results.summary}`] : []),
    ...list(
      'Goals',
      results.scorecard.map(
        (score) =>
          `${GOAL_STATUS_LABELS[score.status]}: ${goalLabel(goals, score.goalId)}${score.note ? ` (${score.note})` : ''}`,
      ),
    ),
    ...list(
      'Facts',
      results.facts.map((fact) => `${fact.key}: ${fact.value}`),
    ),
    ...list('Still missing', results.missing),
    ...list('Follow up on', results.followUps),
    ...list('Next steps', results.nextSteps),
  ];
}

/**
 * A session's Compass setup as plain text for an Ask AI chat.
 *
 * @param setup The setup.
 * @returns The lines.
 * Called from: core/askKite/chat.ts (sessionAttachment); tests
 */
export function compassSetupText(setup: CompassSetup): string[] {
  const list = (heading: string, kind: CompassGoal['kind']) => {
    const goals = setup.goals
      .filter((goal) => goal.kind === kind)
      .sort((a, b) => a.priority - b.priority);
    return goals.length > 0
      ? [
          `${heading}:`,
          ...goals.map(
            (goal) => `- ${goal.label}${goal.description ? `: ${goal.description}` : ''}`,
          ),
        ]
      : [];
  };
  return [
    `Meeting goals (${MEETING_TYPE_LABELS[setup.meetingType]}):`,
    ...(setup.goal ? [`Meeting goal: ${setup.goal}`] : []),
    ...list('Information needed from them', 'learn'),
    ...list('Points to make', 'say'),
    ...(setup.instructions ? [`How Compass should help: ${setup.instructions}`] : []),
    ...(setup.plannedMinutes ? [`Planned length: ${setup.plannedMinutes} min`] : []),
  ];
}
