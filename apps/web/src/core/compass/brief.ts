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
  COMPASS_LIMITS,
  type CompassBrief,
  type CompassState,
  type CompassStateBrief,
} from '@kite/shared';
import { listCompassTemplates } from '../storage/compass';
import type { Session } from '../storage/types';

/** Options of compassBrief(). */
export interface CompassBriefOptions {
  /** The other person's name in this call ('' when not known). */
  themName: string;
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
  const setup = session.compass;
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
    goal: (setup?.goal ?? '').slice(0, COMPASS_LIMITS.goal),
    goals: (setup?.goals ?? [])
      .filter((goal) => goal.label.trim() !== '')
      .slice(0, COMPASS_LIMITS.goals)
      .map((goal) => ({
        id: goal.id,
        label: goal.label.slice(0, COMPASS_LIMITS.label),
        kind: goal.kind,
        ...(goal.description
          ? { description: goal.description.slice(0, COMPASS_LIMITS.description) }
          : {}),
        ...(goal.signals?.length
          ? {
              signals: goal.signals
                .slice(0, COMPASS_LIMITS.signals)
                .map((signal) => signal.slice(0, COMPASS_LIMITS.signal)),
            }
          : {}),
        priority: goal.priority,
      })),
    instructions: (setup?.instructions ?? '').slice(0, COMPASS_LIMITS.instructions),
    ...(planned && planned >= COMPASS_LIMITS.minMinutes && planned <= COMPASS_LIMITS.maxMinutes
      ? { plannedMinutes: planned }
      : {}),
    company: session.company.slice(0, 200),
    role: session.role.slice(0, 200),
    description: session.description.slice(0, 1_000),
    themName: options.themName.slice(0, 60),
    digest: (session.compassDigest?.text ?? '').slice(0, COMPASS_LIMITS.digest),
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
  const texts = (status: 'used' | 'shown' | 'skipped') =>
    state.log.filter((entry) => entry.status === status).map((entry) => entry.text);
  return {
    goals: state.goals.slice(0, COMPASS_LIMITS.goals).map((goal) => ({
      id: goal.id,
      status: goal.status,
      ...(goal.note ? { note: goal.note.slice(0, COMPASS_LIMITS.note) } : {}),
    })),
    facts: state.facts.slice(-COMPASS_LIMITS.facts).map((fact) => ({
      key: fact.key.slice(0, COMPASS_LIMITS.factKey),
      value: fact.value.slice(0, COMPASS_LIMITS.factValue),
    })),
    askNext: (state.askNext?.text ?? '').slice(0, COMPASS_LIMITS.question),
    asked: [...new Set([...texts('used'), ...texts('shown')])]
      .slice(-12)
      .map((text) => text.slice(0, COMPASS_LIMITS.question)),
    skipped: texts('skipped')
      .slice(-20)
      .map((text) => text.slice(0, COMPASS_LIMITS.question)),
    summary: state.summary.slice(0, COMPASS_LIMITS.summary),
  };
}
