/**
 * File: apps/web/src/core/compass/snapshot.ts
 * Purpose: A short plain-text picture of Compass's state (goals, facts, what is missing, time left; at most about
 *          600 tokens), so the voice assistant and Ask AI can answer "What haven't I asked yet?" (ADR-0166).
 * Used by: src/features/live/useCompass.ts
 * Depends on: @kite/shared
 * Architecture: docs/decisions/ADR-0166-compass-overlay-panel.md (the assistant's context)
 *
 * The answer code gets it as plain text (AnswerRequest.extraContext) and knows nothing of Compass. Never logged.
 */
import { COMPASS_LIMITS, type CompassSetup, type CompassState } from '@kite/shared';

/** The words for a status. */
const STATUS = { achieved: 'done', partial: 'partly', missing: 'missing' } as const;

/**
 * The snapshot.
 *
 * @param setup       The session's setup.
 * @param state       The state.
 * @param minutesUsed Whole minutes used.
 * @returns The text, at most COMPASS_LIMITS.snapshot characters.
 * Called from: features/live/useCompass.ts; tests
 */
export function compassSnapshot(
  setup: CompassSetup,
  state: CompassState,
  minutesUsed: number,
): string {
  const status = new Map(state.goals.map((goal) => [goal.id, goal]));
  const goals = [...setup.goals].sort((a, b) => a.priority - b.priority);
  const line = (id: string, label: string) => {
    const goal = status.get(id);
    return `- ${label}: ${STATUS[goal?.status ?? 'missing']}${goal?.note ? ` (${goal.note})` : ''}`;
  };
  const head = [
    'The user tracks the goals of this meeting. Their progress so far:',
    ...(setup.goal ? [`Meeting goal: ${setup.goal.slice(0, 200)}`] : []),
    setup.plannedMinutes
      ? `Time: ${minutesUsed} of ${setup.plannedMinutes} minutes used, ${Math.max(0, setup.plannedMinutes - minutesUsed)} left.`
      : `Time: ${minutesUsed} minutes used.`,
    'To learn from them:',
    ...goals.filter((goal) => goal.kind === 'learn').map((goal) => line(goal.id, goal.label)),
    'Points to make:',
    ...goals.filter((goal) => goal.kind === 'say').map((goal) => line(goal.id, goal.label)),
  ].join('\n');
  // Newest facts first while there is room.
  const facts: string[] = [];
  let left = COMPASS_LIMITS.snapshot - Math.min(head.length, COMPASS_LIMITS.snapshot) - 20;
  for (const fact of [...state.facts].reverse()) {
    const text = `- ${fact.key}: ${fact.value.slice(0, 140)}`;
    if (text.length + 1 > left) break;
    facts.unshift(text);
    left -= text.length + 1;
  }
  const full = facts.length > 0 ? `${head}\nLearned:\n${facts.join('\n')}` : head;
  return full.slice(0, COMPASS_LIMITS.snapshot);
}
