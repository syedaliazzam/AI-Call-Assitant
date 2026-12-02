/**
 * File: apps/web/tests/unit/core/compass/helpers.ts
 * Purpose: Shared by the Compass tests: invented goals, setups, briefs and lines in the version 2 format (ADR-0169). No
 *          tests of its own.
 * Used by: the Compass tests in this folder, tests/unit/server/compass, tests/unit/features/compass, tests/unit/core/storage
 * Depends on: @kite/shared, src/core/compass/lines.ts (types)
 * Architecture: docs/decisions/ADR-0169-compass-v2-goals-and-playbooks.md
 */
import {
  builtInTemplate,
  type CompassBrief,
  type CompassGoal,
  type CompassSetup,
} from '@kite/shared';
import type { SettledLine } from '@/core/compass/lines';

/**
 * An invented goal.
 *
 * @param id    Its id.
 * @param title Its title.
 * @param over  Other fields.
 * @returns The goal.
 * Called from: the Compass tests
 */
export function goal(id: string, title: string, over: Partial<CompassGoal> = {}): CompassGoal {
  const kind = over.kind ?? 'learn';
  return {
    id,
    title,
    kind,
    doneWhen: `Somebody clearly says this: ${title}.`,
    completedBy: kind === 'say' ? 'you' : 'them',
    source: { kind: 'playbook' },
    priority: 0,
    ...over,
  };
}

/**
 * An invented setup.
 *
 * @param goals The goals.
 * @param over  Other fields.
 * @returns The setup.
 * Called from: the Compass tests
 */
export function setup(goals: CompassGoal[], over: Partial<CompassSetup> = {}): CompassSetup {
  const template = builtInTemplate(over.meetingType ?? 'sales');
  return {
    enabled: true,
    meetingType: 'sales',
    templateId: template.id,
    templateVersion: template.version,
    goal: 'Agree on a pilot',
    goals,
    docIds: [],
    playbook: {
      mode: template.mode,
      stages: template.stages,
      wrapUpCues: template.wrapUpCues,
      closingGoalIds: [],
    },
    ...over,
  };
}

/**
 * An invented brief.
 *
 * @param goals The goals.
 * @param over  Other fields.
 * @returns The brief.
 * Called from: the Compass tests
 */
export function brief(goals: CompassGoal[], over: Partial<CompassBrief> = {}): CompassBrief {
  return {
    meetingType: 'sales',
    mode: 'lead',
    goal: 'Agree on a pilot',
    ask: '',
    goals,
    talkingPoints: [],
    instructions: '',
    company: '',
    role: '',
    description: '',
    themName: '',
    digest: '',
    sessionSummary: '',
    ...over,
  };
}

/**
 * A settled line.
 *
 * @param id      Its id.
 * @param speaker Who spoke.
 * @param text    The words.
 * @param at      When (Unix ms).
 * @returns The line.
 * Called from: the Compass tests
 */
export function settled(
  id: string,
  speaker: 'you' | 'them',
  text: string,
  at: number,
): SettledLine {
  return { id, speaker, text, at: 0, tStart: at, tEnd: at };
}
