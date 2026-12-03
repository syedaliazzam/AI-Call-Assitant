/**
 * File: apps/web/src/core/compass/resultsText.ts
 * Purpose: Compass results and setup as plain text (ADR-0168): the paragraphs of the notes PDF (and so of the
 *          Google Drive document), the lines an Ask AI chat reads when a session is attached, and (ADR-0172) the
 *          actions and the follow-up draft. Pure.
 * Used by: src/core/drive/callFiles.ts, src/core/askKite/chat.ts, src/features/review/CompassResultsSection.tsx
 * Depends on: @kite/shared (types), src/core/storage/types.ts
 * Architecture: docs/decisions/ADR-0168-compass-after-call-results.md
 *
 * All of it is the user's own content; nothing here is logged or sent.
 */
import {
  cleanGoals,
  MEETING_TYPE_LABELS,
  normaliseSetup,
  type CompassAction,
  type CompassFollowUp,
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
  return cleanGoals(goals).find((goal) => goal.id === goalId)?.title ?? goalId;
}

/**
 * An action in words, with what it lacks.
 *
 * @param action The action.
 * @returns For example "Send the offer, Sam, Friday" or "Check the logs, no owner, no date".
 * Called from: compassParagraphs(), compassResultsText(), CompassResultsSection.tsx; tests
 */
export function actionText(action: Pick<CompassAction, 'text' | 'owner' | 'due'>): string {
  return [action.text, action.owner || 'no owner', action.due || 'no date'].join(', ');
}

/**
 * The follow-up's heading.
 *
 * @param followUp The follow-up, if any.
 * @returns The heading.
 * Called from: compassParagraphs(), CompassResultsSection.tsx
 */
export function followUpHeading(followUp: CompassFollowUp | undefined): string {
  return followUp?.kind === 'message' ? 'Team message (draft)' : 'Follow-up email (draft)';
}

/**
 * The follow-up as text to copy.
 *
 * @param followUp The follow-up.
 * @returns The text, with its subject first.
 * Called from: compassParagraphs(), CompassResultsSection.tsx; tests
 */
export function followUpText(followUp: CompassFollowUp): string {
  return followUp.subject ? `Subject: ${followUp.subject}\n\n${followUp.body}` : followUp.body;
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
        text: `- ${GOAL_STATUS_LABELS[score.status]}: ${goalLabel(goals, score.goalId)}${score.answer ? `: ${score.answer}` : ''}${score.note ? ` (${score.note})` : ''}`,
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
    'Actions',
    (results.actions ?? []).flatMap((action) => [
      { text: `- ${actionText(action)}` },
      ...quote(action.evidence.quote),
    ]),
  );
  section(
    followUpHeading(results.followUp),
    results.followUp
      ? followUpText(results.followUp)
          .split('\n')
          .map((text) => ({ text }))
      : [],
  );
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
          `${GOAL_STATUS_LABELS[score.status]}: ${goalLabel(goals, score.goalId)}${score.answer ? `: ${score.answer}` : ''}${score.note ? ` (${score.note})` : ''}`,
      ),
    ),
    ...list(
      'Facts',
      results.facts.map((fact) => `${fact.key}: ${fact.value}`),
    ),
    ...list('Still missing', results.missing),
    ...list('Follow up on', results.followUps),
    ...list('Next steps', results.nextSteps),
    ...list('Actions', (results.actions ?? []).map(actionText)),
  ];
}

/**
 * A session's Compass setup as plain text for an Ask AI chat.
 *
 * @param stored The setup (any version).
 * @returns The lines.
 * Called from: core/askKite/chat.ts (sessionAttachment); tests
 */
export function compassSetupText(stored: CompassSetup): string[] {
  const setup = normaliseSetup(stored);
  const list = (heading: string, kind: CompassGoal['kind']) => {
    const goals = setup.goals.filter((goal) => goal.kind === kind);
    return goals.length > 0
      ? [`${heading}:`, ...goals.map((goal) => `- ${goal.title}: ${goal.doneWhen}`)]
      : [];
  };
  return [
    `Meeting goals (${MEETING_TYPE_LABELS[setup.meetingType]}):`,
    ...(setup.goal ? [`Meeting goal: ${setup.goal}`] : []),
    ...(setup.ask ? [`Wanted from the call: ${setup.ask}`] : []),
    ...list('Information needed from them', 'learn'),
    ...list('Points to make', 'say'),
    ...list('To agree', 'agree'),
    ...(setup.instructions ? [`How Compass should help: ${setup.instructions}`] : []),
    ...(setup.plannedMinutes ? [`Planned length: ${setup.plannedMinutes} min`] : []),
  ];
}
