/**
 * File: apps/web/src/core/compass/brief.ts
 * Purpose: Builds what Compass sends about a session (the brief, the same for a whole call) and about the moment
 *          (the running state), within COMPASS_LIMITS (ADR-0164).
 * Used by: src/features/live/useCompass.ts, src/core/compass/afterCall.ts
 * Depends on: @kite/shared, src/core/storage/compass.ts (personal templates), src/core/storage/types.ts
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md
 *
 * Reads the session record; never the answers' request code. Text is never logged.
 */
import {
  capGoals,
  COMPASS_LIMITS,
  normaliseSetup,
  type CompassBrief,
  type CompassPastQuestion,
  type CompassSetup,
  type CompassState,
  type CompassStateBrief,
} from '@kite/shared';
import { listCompassTemplates } from '../storage/compass';
import type { Session } from '../storage/types';

/** Options of compassBrief(). */
export interface CompassBriefOptions {
  /** The other person's name in this call ('' when not known). */
  themName: string;
  /** The plan in force in the call (default: the session's setup). */
  setup?: CompassSetup;
  /** What is known from earlier calls ('' for nothing). Never logged. */
  known?: string;
}

/**
 * The session's part of every Compass request.
 *
 * @param session The session (with a Compass setup).
 * @param options See CompassBriefOptions.
 * @returns The brief.
 * Called from: features/live/useCompass.ts (at Connect), core/compass/afterCall.ts; tests
 */
export async function compassBrief(
  session: Session,
  options: CompassBriefOptions,
): Promise<CompassBrief> {
  const stored = options.setup ?? session.compass;
  const setup = stored ? normaliseSetup(stored) : undefined;
  const templateId = setup?.templateId;
  // A personal template's playbook lives on this device; company and built-in ones are the server's.
  const personal = templateId?.startsWith('personal:')
    ? (await listCompassTemplates().catch(() => [])).find((one) => one.id === templateId)
    : undefined;
  const planned = setup?.plannedMinutes;
  return {
    meetingType: setup?.meetingType ?? 'general',
    ...(templateId ? { templateId } : {}),
    ...(setup?.templateVersion ? { templateVersion: setup.templateVersion } : {}),
    ...(personal ? { playbook: personal.playbook.slice(0, COMPASS_LIMITS.playbook) } : {}),
    mode: setup?.playbook?.mode ?? 'lead',
    goal: (setup?.goal ?? '').slice(0, COMPASS_LIMITS.goal),
    ask: (setup?.ask ?? '').slice(0, COMPASS_LIMITS.ask),
    goals: capGoals(setup?.goals ?? []),
    talkingPoints: (setup?.plan?.talkingPoints ?? []).slice(0, COMPASS_LIMITS.talkingPoints),
    instructions: (setup?.instructions ?? '').slice(0, COMPASS_LIMITS.instructions),
    ...(planned && planned >= COMPASS_LIMITS.minMinutes && planned <= COMPASS_LIMITS.maxMinutes
      ? { plannedMinutes: planned }
      : {}),
    company: session.company.slice(0, 200),
    role: session.role.slice(0, 200),
    description: session.description.slice(0, 1_000),
    themName: options.themName.slice(0, 60),
    digest: [options.known ?? '', session.compassDigest?.text ?? '']
      .filter((part) => part !== '')
      .join('\n')
      .slice(0, COMPASS_LIMITS.digest),
    sessionSummary: (session.documentsSummary?.text ?? '').slice(0, COMPASS_LIMITS.sessionSummary),
  };
}

/**
 * The running state as a request carries it.
 *
 * @param state The state.
 * @returns The state, cut to the limits.
 * Called from: features/live/useCompass.ts, core/compass/afterCall.ts; tests
 */
export function stateBrief(state: CompassState): CompassStateBrief {
  const past = (status: 'used' | 'shown' | 'skipped', most: number): CompassPastQuestion[] =>
    state.log
      .filter((entry) => entry.status === status && entry.text !== state.askNext?.text)
      .slice(-most)
      .map((entry) => ({
        text: entry.text.slice(0, COMPASS_LIMITS.question),
        goalId: entry.goalId.slice(0, 200),
      }));
  return {
    goals: state.goals.slice(0, COMPASS_LIMITS.goals + COMPASS_LIMITS.discovered).map((goal) => ({
      id: goal.id,
      status: goal.status,
      ...(goal.note ? { note: goal.note.slice(0, COMPASS_LIMITS.note) } : {}),
      ...(goal.answer ? { answer: goal.answer.slice(0, COMPASS_LIMITS.answer) } : {}),
    })),
    added: (state.added ?? []).map(({ id, title, doneWhen }) => ({ id, title, doneWhen })),
    demoted: state.demoted ?? [],
    facts: state.facts.slice(-COMPASS_LIMITS.facts).map((fact) => ({
      key: fact.key.slice(0, COMPASS_LIMITS.factKey),
      value: fact.value.slice(0, COMPASS_LIMITS.factValue),
    })),
    askNext: (state.askNext?.text ?? '').slice(0, COMPASS_LIMITS.question),
    // ADR-0176: every question shown lately (the device checks them all, so the model sees them all).
    shown: past('shown', 20),
    asked: past('used', 12),
    skipped: past('skipped', 20),
    people: (state.people ?? []).slice(0, COMPASS_LIMITS.people).map((person) => ({
      name: person.name,
      update: person.update,
      blocker: person.blocker.slice(0, COMPASS_LIMITS.note),
      actions: person.actions
        .slice(0, COMPASS_LIMITS.actions)
        .map((action) =>
          [action.text, action.owner || 'no owner', action.due || 'no date'].join(', '),
        ),
    })),
    summary: state.summary.slice(0, COMPASS_LIMITS.summary),
  };
}
