/**
 * File: apps/web/src/core/compass/goalsField.ts
 * Purpose: The "Goals" field of the session setup (ADR-0199): one goal per line, read from and written to the goals
 *          the session already stores (Session.compass, the ADR-0169 format). No new storage format.
 * Used by: src/features/session-setup/draft.ts, src/features/session-setup/PreferencesStep.tsx
 * Depends on: @kite/shared (limits, the goal format), ./chatRequest.ts (what the side chat gets)
 * Architecture: docs/decisions/ADR-0199-compass-panel-layout-and-quick-questions.md
 *
 * Goals are the user's content: never logged.
 */
import {
  COMPASS_LIMITS,
  defaultCompletedBy,
  normaliseSetup,
  type CompassGoal,
  type CompassSetup,
} from '@kite/shared';
import { chatPlan } from './chatRequest';

/** The most characters of one line that are kept: with COVERED before it, it fits a goal's "done when". */
export const GOAL_LINE_CHARS = 160;

/**
 * What a typed goal's "done when" starts with, followed by the whole line. A goal's title holds 50 characters only,
 * so the line is read back from here.
 */
const COVERED = 'Clearly covered in the call: ';

/**
 * One line without doubled spaces, or a leading list mark ("- ", "• ", "1. ").
 *
 * @param text The line.
 * @returns The clean line ('' for a blank one).
 * Called from: the functions here
 */
function tidy(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:[-*•]|\d{1,2}[.)])\s+/, '');
}

/**
 * The field's lines, clean, each once.
 *
 * @param text The field's text.
 * @returns The lines that are not blank.
 * Called from: withGoalsText(), goalsFieldProblem()
 */
function linesOf(text: string): string[] {
  return [...new Set(text.split('\n').map(tidy))].filter((line) => line !== '');
}

/**
 * A title that fits a goal: the line, or its first words.
 *
 * @param line The line.
 * @returns At most COMPASS_LIMITS.title characters, never half a word when there is a space to cut at.
 * Called from: withGoalsText()
 */
function titleOf(line: string): string {
  if (line.length <= COMPASS_LIMITS.title) return line;
  const start = line.slice(0, COMPASS_LIMITS.title);
  const space = start.lastIndexOf(' ');
  return (space > 0 ? start.slice(0, space) : start).trim();
}

/**
 * The line that stands for a saved goal.
 *
 * @param goal The goal (typed here, or from an older session's plan).
 * @returns The typed line, or the plan goal's title.
 * Called from: goalsToText(), withGoalsText()
 */
function lineOf(goal: CompassGoal): string {
  return tidy(goal.doneWhen.startsWith(COVERED) ? goal.doneWhen.slice(COVERED.length) : goal.title);
}

/**
 * The field's text for a saved setup: everything the side chat would get as goals (an older plan's objective and
 * "what do you want from this call" first), one per line.
 *
 * @param setup The session's Compass setup, if any.
 * @returns The text ('' for none).
 * Called from: draftFromSession() in features/session-setup/draft.ts; withGoalsText(); tests
 */
export function goalsToText(setup: CompassSetup | undefined): string {
  if (!setup) return '';
  const shown = chatPlan({ compass: setup });
  return [shown?.goal ?? '', shown?.ask ?? '', ...normaliseSetup(setup).goals.map(lineOf)]
    .map(tidy)
    .filter((line, index, all) => line !== '' && all.indexOf(line) === index)
    .join('\n');
}

/**
 * The setup with the field's goals. A line that was not changed keeps its saved goal as it is (an older plan's "done
 * when", questions and "Nice to have" included); a line taken out takes its goal, objective or aim with it.
 *
 * @param setup The session's setup.
 * @param text  The field's text.
 * @returns The setup to save; the same one when the text was not changed.
 * Called from: draftToInput() in features/session-setup/draft.ts; tests
 */
export function withGoalsText(setup: CompassSetup, text: string): CompassSetup {
  if (text === goalsToText(setup)) return setup;
  const shown = chatPlan({ compass: setup });
  const lines = linesOf(text);
  const objective = tidy(shown?.goal ?? '');
  const aim = tidy(shown?.ask ?? '');
  const saved = normaliseSetup(setup).goals;
  const { ask, ...rest } = setup;
  return {
    ...rest,
    ...(ask && aim && lines.includes(aim) ? { ask } : {}),
    goal: objective && !lines.includes(objective) ? '' : setup.goal,
    goals: lines
      .filter((line) => line !== objective && line !== aim)
      .slice(0, COMPASS_LIMITS.goals)
      .map((line, priority): CompassGoal => {
        const same = saved.find((goal) => lineOf(goal) === line);
        if (same) return { ...same, priority };
        const kept = line.slice(0, GOAL_LINE_CHARS).trim();
        return {
          id: crypto.randomUUID(),
          title: titleOf(kept),
          // Nobody said whose goal it is to complete: 'agree' is the kind either side can complete.
          kind: 'agree',
          completedBy: defaultCompletedBy('agree'),
          doneWhen: `${COVERED}${kept}`,
          source: { kind: 'user' },
          priority,
        };
      }),
  };
}

/**
 * What will not be saved of the field's text, in words for the person typing it.
 *
 * @param setup The session's setup.
 * @param text  The field's text.
 * @returns One sentence, or undefined when everything is saved.
 * Called from: PreferencesStep.tsx; tests
 */
export function goalsFieldProblem(
  setup: CompassSetup | undefined,
  text: string,
): string | undefined {
  const before = new Set(linesOf(goalsToText(setup)));
  const lines = linesOf(text);
  if (lines.some((line) => line.length > GOAL_LINE_CHARS && !before.has(line))) {
    return `Keep each goal under ${GOAL_LINE_CHARS} characters; the rest of the line is not saved.`;
  }
  return lines.length > COMPASS_LIMITS.goals
    ? `At most ${COMPASS_LIMITS.goals} goals; the rest are not saved.`
    : undefined;
}
