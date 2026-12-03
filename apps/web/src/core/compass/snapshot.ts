/**
 * File: apps/web/src/core/compass/snapshot.ts
 * Purpose: A short plain-text picture of Compass's state (stage, goals with what counts as done and the captured
 *          answers, what is open, the next question, people's actions, facts, time left; at most about 600 tokens), so
 *          the voice assistant and Ask AI can answer "What's left?" or "How do I close?" (ADR-0166, ADR-0171).
 * Used by: src/core/compass/loop.ts
 * Depends on: @kite/shared, ./state.ts
 * Architecture: docs/decisions/ADR-0171-compass-v2-live-automation.md
 *
 * The answer code gets it as plain text (AnswerRequest.extraContext) and knows nothing of Compass. Never logged.
 */
import { COMPASS_LIMITS, type CompassSetup, type CompassState } from '@kite/shared';
import { callGoals } from './state';

/** The words for a status. */
const STATUS = { achieved: 'done', partial: 'partly', missing: 'open' } as const;

/**
 * The snapshot.
 *
 * @param setup       The plan in force.
 * @param state       The state.
 * @param minutesUsed Whole minutes used.
 * @param stage       The stage's name ('' for none).
 * @returns The text, at most COMPASS_LIMITS.snapshot characters.
 * Called from: src/core/compass/loop.ts; tests
 */
export function compassSnapshot(
  setup: CompassSetup,
  state: CompassState,
  minutesUsed: number,
  stage = '',
): string {
  const status = new Map(state.goals.map((goal) => [goal.id, goal]));
  const goals = callGoals(setup.goals, state).filter((goal) => !goal.nice);
  const line = (goal: (typeof goals)[number]) => {
    const now = status.get(goal.id);
    const word = STATUS[now?.status ?? 'missing'];
    const answer = now?.answer ? `: ${now.answer}` : '';
    const note = now?.note ? ` (${now.note.slice(0, 80)})` : '';
    const until = now?.status === 'achieved' ? '' : ` [done when: ${goal.doneWhen.slice(0, 100)}]`;
    return `- ${goal.title}: ${word}${answer}${note}${until}`;
  };
  const head = [
    'The user tracks the goals of this meeting. Their progress so far:',
    ...(setup.goal ? [`Meeting goal: ${setup.goal.slice(0, 200)}`] : []),
    `${setup.plannedMinutes ? `Time: ${minutesUsed} of ${setup.plannedMinutes} minutes used, ${Math.max(0, setup.plannedMinutes - minutesUsed)} left.` : `Time: ${minutesUsed} minutes used.`}${stage ? ` Stage: ${stage}.` : ''}`,
    'To learn:',
    ...goals.filter((goal) => goal.kind === 'learn').map(line),
    'Points to make:',
    ...goals.filter((goal) => goal.kind === 'say').map(line),
    // ADR-0176: before it these were goals to learn that either side could complete.
    'To agree:',
    ...goals.filter((goal) => goal.kind === 'agree').map(line),
    ...(state.askNext ? [`Suggested next question: ${state.askNext.text}`] : []),
  ].join('\n');
  // People's actions and the newest facts, while there is room.
  const extra: string[] = [];
  let left = COMPASS_LIMITS.snapshot - Math.min(head.length, COMPASS_LIMITS.snapshot) - 20;
  const add = (text: string): boolean => {
    if (text.length + 1 > left) return false;
    extra.push(text);
    left -= text.length + 1;
    return true;
  };
  for (const person of state.people) {
    for (const action of person.actions) {
      add(
        `- Action: ${action.text.slice(0, 100)}, ${action.owner || 'no owner'}, ${action.due || 'no date'}`,
      );
    }
  }
  for (const fact of [...state.facts].reverse()) {
    if (!add(`- ${fact.key}: ${fact.value.slice(0, 140)}`)) break;
  }
  const full = extra.length > 0 ? `${head}\nLearned:\n${extra.join('\n')}` : head;
  return full.slice(0, COMPASS_LIMITS.snapshot);
}
