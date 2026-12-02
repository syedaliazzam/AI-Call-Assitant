/**
 * File: apps/web/src/core/compass/memory.ts
 * Purpose: What earlier calls leave for the next one (ADR-0172): the open goals and agreed actions of the newest call in
 *          the same session (or with the same company), and the facts known. Only from checked results; a practice
 *          call's results never reach another session.
 * Used by: ./planSession.ts; tests
 * Depends on: src/core/storage (compass, sessions), @kite/shared
 * Architecture: docs/decisions/ADR-0172-compass-v2-follow-up-and-carry-over.md
 *
 * Text is never logged.
 */
import { cleanGoals, COMPASS_LIMITS, type CompassMemory, type CompassOpenItem } from '@kite/shared';
import { listAllCompassResults } from '../storage/compass';
import { listSessions } from '../storage/sessions';
import type { Session, StoredCompassResults } from '../storage/types';

/** How many earlier calls give known facts. */
const FACT_CALLS = 3;

/** How many known facts a plan gets. */
const MEMORY_FACTS = 20;

/**
 * A short, stable id for an item, so the same item is the same goal in every plan.
 *
 * @param text The item.
 * @returns For example 'last:1x9k2a'.
 * Called from: compassMemory()
 */
function itemId(text: string): string {
  let hash = 5381;
  for (const character of text.toLowerCase()) {
    hash = (hash * 33 + character.codePointAt(0)!) >>> 0;
  }
  return `last:${hash.toString(36)}`;
}

/**
 * The memory made from results.
 *
 * @param session  The session being planned.
 * @param sessions Every session (for their companies).
 * @param results  Every call's results.
 * @returns The memory.
 * Called from: loadCompassMemory(); tests
 */
export function compassMemory(
  session: Pick<Session, 'id' | 'company'>,
  sessions: readonly Pick<Session, 'id' | 'company'>[],
  results: readonly StoredCompassResults[],
): CompassMemory {
  const company = session.company.trim().toLowerCase();
  const companyOf = new Map(sessions.map((one) => [one.id, one.company.trim().toLowerCase()]));
  const rows = results
    .filter(
      (row) =>
        row.sessionId === session.id ||
        (company !== '' && !row.results.practice && companyOf.get(row.sessionId) === company),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
  const newest = rows.find((row) => row.sessionId === session.id) ?? rows[0];
  const open: CompassOpenItem[] = [];
  if (newest) {
    for (const action of newest.results.actions ?? []) {
      open.push({
        id: itemId(action.text),
        kind: 'action',
        text: action.text.slice(0, COMPASS_LIMITS.action),
        detail: [action.owner, action.due].filter(Boolean).join(', '),
        goalKind: 'learn',
      });
    }
    const status = new Map(newest.results.scorecard.map((score) => [score.goalId, score.status]));
    for (const goal of cleanGoals(newest.goals)) {
      if (goal.nice || status.get(goal.id) === 'achieved') continue;
      open.push({
        id: itemId(goal.title),
        kind: 'goal',
        text: goal.title,
        detail: goal.doneWhen,
        goalKind: goal.kind,
      });
    }
  }
  const facts: CompassMemory['facts'] = [];
  const known = new Set<string>();
  for (const row of rows.slice(0, FACT_CALLS)) {
    for (const fact of row.results.facts) {
      const key = fact.key.trim().toLowerCase();
      if (known.has(key) || facts.length >= MEMORY_FACTS) continue;
      known.add(key);
      facts.push({
        key: fact.key.slice(0, COMPASS_LIMITS.factKey),
        value: fact.value.slice(0, COMPASS_LIMITS.factValue),
      });
    }
  }
  return { open: open.slice(0, COMPASS_LIMITS.carryOver), facts };
}

/**
 * The memory for a session, read on this device.
 *
 * @param session The session.
 * @returns The memory (empty when it cannot be read).
 * Called from: ./planSession.ts
 */
export async function loadCompassMemory(
  session: Pick<Session, 'id' | 'company'>,
): Promise<CompassMemory> {
  try {
    const [sessions, results] = await Promise.all([listSessions(), listAllCompassResults()]);
    return compassMemory(session, sessions, results);
  } catch {
    return { open: [], facts: [] };
  }
}

/**
 * Known facts as a line of the brief, so nothing known is asked again.
 *
 * @param memory The memory.
 * @returns The text ('' for none).
 * Called from: ./planSession.ts; tests
 */
export function knownText(memory: CompassMemory): string {
  return memory.facts.length === 0
    ? ''
    : `Known from earlier calls: ${memory.facts
        .map((fact) => `${fact.key}: ${fact.value}`)
        .join('; ')
        .slice(0, 1_000)}`;
}
