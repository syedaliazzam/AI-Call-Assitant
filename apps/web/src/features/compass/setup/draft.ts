/**
 * File: apps/web/src/features/compass/setup/draft.ts
 * Purpose: The working copy behind the session wizard's "Meeting goals" step (ADR-0167): what it starts from, how
 *          a template, a drafted goal list or a drag changes it, and what is saved. Pure functions, no React.
 * Used by: ./MeetingGoalsStep.tsx, ./GoalsEditor.tsx, src/features/session-setup/SessionWizard.tsx,
 *          src/features/session-setup/draft.ts, src/features/compass/templates/*, src/features/admin/compass/*
 * Depends on: @kite/shared (Compass types, limits, built-in templates), src/core/storage (types only)
 * Architecture: docs/decisions/ADR-0167-compass-setup-templates-and-admin.md
 *
 * Goals, instructions and document text are the user's content: never logged.
 */
import {
  builtInTemplate,
  COMPASS_LIMITS,
  type CompassDraftResponse,
  type CompassGoal,
  type CompassGoalKind,
  type CompassSetup,
  type CompassTemplate,
  type MeetingType,
} from '@kite/shared';
import type { CompassDocumentInput } from '@/core/storage/compass';
import type { SessionType, StoredCompassDocument } from '@/core/storage/types';

/** One Compass document in the wizard: already stored, or just read from a file. */
export interface CompassDraftDocument {
  /** Key for React lists. */
  key: string;
  /** The stored document's id, or undefined for one added in this wizard. */
  storedId?: string;
  /** Its name. */
  name: string;
  /** Its text (the user's content; never logged). */
  text: string;
  /** Its length, characters. */
  chars: number;
}

/** Everything the step edits. */
export interface CompassDraft {
  /** "Use Compass for this call". */
  enabled: boolean;
  /** True once the user has moved the switch themselves (Settings' automatic choice then stays out). */
  switchedByUser: boolean;
  /** True when the session already has a Compass setup (Edit): turning it off is then saved too. */
  stored: boolean;
  /** The kind of meeting. */
  meetingType: MeetingType;
  /** The template the goals came from. */
  templateId?: string;
  /** Its version. */
  templateVersion?: number;
  /** The meeting goal. */
  goal: string;
  /** The goals, both kinds. */
  goals: CompassGoal[];
  /** "How should Compass help?" */
  instructions: string;
  /** The planned length as typed ('' for none). */
  plannedMinutes: string;
  /** The Compass documents. */
  documents: CompassDraftDocument[];
}

/**
 * The kind of meeting a new session of a type usually is.
 *
 * @param type The session's type.
 * @returns 'interview-candidate' for interviews and mocks, 'general' for regular calls.
 * Called from: emptyCompassDraft(); tests
 */
export function defaultMeetingType(type: SessionType): MeetingType {
  return type === 'regular' ? 'general' : 'interview-candidate';
}

/**
 * A draft holding a template's contents, switched off.
 *
 * @param meetingType The kind of meeting (its built-in template is used).
 * @returns The draft.
 * Called from: src/features/session-setup/draft.ts; tests
 */
export function emptyCompassDraft(meetingType: MeetingType): CompassDraft {
  return withTemplate(
    {
      enabled: false,
      switchedByUser: false,
      stored: false,
      meetingType,
      goal: '',
      goals: [],
      instructions: '',
      plannedMinutes: '',
      documents: [],
    },
    builtInTemplate(meetingType),
  );
}

/**
 * A draft holding a stored setup and its documents.
 *
 * @param setup     The session's setup.
 * @param documents Its Compass documents.
 * @returns The draft.
 * Called from: src/features/session-setup/SessionWizard.tsx; tests
 */
export function compassDraftFromSetup(
  setup: CompassSetup,
  documents: readonly StoredCompassDocument[],
): CompassDraft {
  return {
    enabled: setup.enabled,
    switchedByUser: true,
    stored: true,
    meetingType: setup.meetingType,
    ...(setup.templateId ? { templateId: setup.templateId } : {}),
    ...(setup.templateVersion !== undefined ? { templateVersion: setup.templateVersion } : {}),
    goal: setup.goal,
    goals: setup.goals.map((goal) => ({ ...goal })),
    instructions: setup.instructions ?? '',
    plannedMinutes: setup.plannedMinutes === undefined ? '' : String(setup.plannedMinutes),
    documents: documents.map((document) => ({
      key: document.id,
      storedId: document.id,
      name: document.name,
      text: document.text,
      chars: document.chars,
    })),
  };
}

/**
 * Copies a template's goal, goals and length into a draft (the user chose it). What "How should Compass help?"
 * and the documents hold stays.
 *
 * @param draft    The draft.
 * @param template The template.
 * @returns The new draft.
 * Called from: emptyCompassDraft(), withMeetingType(), MeetingGoalsStep.tsx; tests
 */
export function withTemplate(draft: CompassDraft, template: CompassTemplate): CompassDraft {
  return {
    ...draft,
    meetingType: template.meetingType,
    templateId: template.id,
    templateVersion: template.version,
    goal: template.goal,
    goals: template.goals.map((goal) => ({ ...goal })),
    plannedMinutes:
      template.plannedMinutes === undefined
        ? draft.plannedMinutes
        : String(template.plannedMinutes),
  };
}

/**
 * Whether the draft's goals are still the ones its template gave (nothing would be lost by replacing them).
 *
 * @param draft    The draft.
 * @param template The template it names, if it is known.
 * @returns True when they are the template's, or there are none.
 * Called from: withMeetingType(), withDraftedGoals(); tests
 */
export function goalsUntouched(
  draft: Pick<CompassDraft, 'goals'>,
  template: CompassTemplate | undefined,
): boolean {
  if (draft.goals.length === 0) return true;
  return template !== undefined && JSON.stringify(draft.goals) === JSON.stringify(template.goals);
}

/**
 * Changes the kind of meeting. Its built-in template is taken over only when the goals are untouched, so
 * typed goals are never lost by it. Settings' automatic switch applies while the user has not moved it.
 *
 * @param draft     The draft.
 * @param type      The new kind.
 * @param templates Every known template (to tell whether the goals are untouched).
 * @param autoOn    True when Settings turns Compass on for this kind.
 * @returns The new draft.
 * Called from: MeetingGoalsStep.tsx; tests
 */
export function withMeetingType(
  draft: CompassDraft,
  type: MeetingType,
  templates: readonly CompassTemplate[],
  autoOn: boolean,
): CompassDraft {
  const current = templates.find((template) => template.id === draft.templateId);
  const next = goalsUntouched(draft, current)
    ? withTemplate(draft, builtInTemplate(type))
    : { ...draft, meetingType: type };
  return next.switchedByUser || next.stored ? next : { ...next, enabled: autoOn };
}

/**
 * One kind's goals, in their order.
 *
 * @param goals The goals.
 * @param kind  The kind.
 * @returns That kind's goals, the most important first.
 * Called from: GoalsEditor.tsx, orderedGoals(), moveGoal(); tests
 */
export function goalsOfKind(goals: readonly CompassGoal[], kind: CompassGoalKind): CompassGoal[] {
  return goals.filter((goal) => goal.kind === kind).sort((a, b) => a.priority - b.priority);
}

/**
 * The goals with their priorities set from their place in each list ('learn' first).
 *
 * @param learn The goals to learn, in order.
 * @param say   The points to make, in order.
 * @returns All goals.
 * Called from: the goal functions here
 */
function orderedGoals(learn: readonly CompassGoal[], say: readonly CompassGoal[]): CompassGoal[] {
  return [learn, say].flatMap((list) => list.map((goal, priority) => ({ ...goal, priority })));
}

/**
 * Replaces one kind's list.
 *
 * @param goals All goals.
 * @param kind  The kind.
 * @param list  Its new list, in order.
 * @returns All goals.
 * Called from: the goal functions here
 */
function withList(
  goals: readonly CompassGoal[],
  kind: CompassGoalKind,
  list: readonly CompassGoal[],
): CompassGoal[] {
  return kind === 'learn'
    ? orderedGoals(list, goalsOfKind(goals, 'say'))
    : orderedGoals(goalsOfKind(goals, 'learn'), list);
}

/**
 * Adds an empty goal at the end of a list (nothing once the setup is full).
 *
 * @param goals All goals.
 * @param kind  Which list.
 * @param id    The new goal's id (tests pass one).
 * @returns All goals.
 * Called from: GoalsEditor.tsx; tests
 */
export function addGoal(
  goals: readonly CompassGoal[],
  kind: CompassGoalKind,
  id: string = `g-${crypto.randomUUID().slice(0, 8)}`,
): CompassGoal[] {
  if (goals.length >= COMPASS_LIMITS.goals) return [...goals];
  const list = goalsOfKind(goals, kind);
  return withList(goals, kind, [...list, { id, label: '', kind, priority: list.length }]);
}

/**
 * Changes a goal's words.
 *
 * @param goals   All goals.
 * @param id      The goal.
 * @param changes Its new label or description (an empty description removes it).
 * @returns All goals.
 * Called from: GoalsEditor.tsx; tests
 */
export function editGoal(
  goals: readonly CompassGoal[],
  id: string,
  changes: Pick<Partial<CompassGoal>, 'label' | 'description'>,
): CompassGoal[] {
  return goals.map((goal) => {
    if (goal.id !== id) return goal;
    const next = { ...goal, ...changes };
    if (next.description === '') delete next.description;
    return next;
  });
}

/**
 * Removes a goal.
 *
 * @param goals All goals.
 * @param id    The goal.
 * @returns The others, with their places closed up.
 * Called from: GoalsEditor.tsx; tests
 */
export function removeGoal(goals: readonly CompassGoal[], id: string): CompassGoal[] {
  const rest = goals.filter((goal) => goal.id !== id);
  return orderedGoals(goalsOfKind(rest, 'learn'), goalsOfKind(rest, 'say'));
}

/**
 * Moves a goal to another place in its list (a drag, or the up and down buttons).
 *
 * @param goals All goals.
 * @param id    The goal.
 * @param to    Its new place, from 0 (kept inside the list).
 * @returns All goals.
 * Called from: GoalsEditor.tsx; tests
 */
export function moveGoal(goals: readonly CompassGoal[], id: string, to: number): CompassGoal[] {
  const goal = goals.find((candidate) => candidate.id === id);
  if (!goal) return [...goals];
  const list = goalsOfKind(goals, goal.kind).filter((candidate) => candidate.id !== id);
  list.splice(Math.max(0, Math.min(to, list.length)), 0, goal);
  return withList(goals, goal.kind, list);
}

/**
 * Takes over "Draft goals for me": the goal sentence when none was typed, and the goals: in place of untouched
 * ones, otherwise added after the user's own (those with a label already there are left out).
 *
 * @param draft     The draft.
 * @param reply     The reply.
 * @param templates Every known template.
 * @returns The new draft.
 * Called from: MeetingGoalsStep.tsx; tests
 */
export function withDraftedGoals(
  draft: CompassDraft,
  reply: Pick<CompassDraftResponse, 'goal' | 'goals'>,
  templates: readonly CompassTemplate[],
): CompassDraft {
  const template = templates.find((candidate) => candidate.id === draft.templateId);
  const untouched = goalsUntouched(draft, template);
  const own = untouched ? [] : draft.goals;
  const known = new Set(own.map((goal) => goal.label.trim().toLowerCase()));
  const ids = new Set(own.map((goal) => goal.id));
  const fresh = reply.goals.flatMap((goal) => {
    const label = goal.label.trim().slice(0, COMPASS_LIMITS.label);
    if (label === '' || known.has(label.toLowerCase())) return [];
    known.add(label.toLowerCase());
    // The model's ids may repeat the user's own.
    const id =
      ids.has(goal.id) || goal.id === '' ? `g-${crypto.randomUUID().slice(0, 8)}` : goal.id;
    ids.add(id);
    return [{ ...goal, id, label }];
  });
  const all = [...own, ...fresh].slice(0, COMPASS_LIMITS.goals);
  const goalTyped = draft.goal.trim() !== '' && draft.goal !== template?.goal;
  return {
    ...draft,
    goal:
      goalTyped || reply.goal.trim() === ''
        ? draft.goal
        : reply.goal.trim().slice(0, COMPASS_LIMITS.goal),
    goals: orderedGoals(
      all.filter((goal) => goal.kind === 'learn'),
      all.filter((goal) => goal.kind === 'say'),
    ),
  };
}

/**
 * The planned length as a number, when what was typed is one within the limits.
 *
 * @param typed What was typed.
 * @returns Whole minutes, or undefined.
 * Called from: compassToSave(), MeetingGoalsStep.tsx; tests
 */
export function plannedMinutesOf(typed: string): number | undefined {
  if (!/^\d{1,3}$/.test(typed.trim())) return undefined;
  const minutes = Number(typed.trim());
  return minutes >= COMPASS_LIMITS.minMinutes && minutes <= COMPASS_LIMITS.maxMinutes
    ? minutes
    : undefined;
}

/**
 * The goals worth saving: those with words, cut to the limits, in order.
 *
 * @param goals The goals.
 * @returns The cleaned goals.
 * Called from: compassToSave(), templateFromDraft(), the template editors; tests
 */
export function cleanGoals(goals: readonly CompassGoal[]): CompassGoal[] {
  const kept = goals
    .map((goal) => ({
      ...goal,
      label: goal.label.trim().slice(0, COMPASS_LIMITS.label),
      ...(goal.description
        ? { description: goal.description.trim().slice(0, COMPASS_LIMITS.description) }
        : {}),
    }))
    .filter((goal) => goal.label !== '')
    .slice(0, COMPASS_LIMITS.goals);
  return orderedGoals(goalsOfKind(kept, 'learn'), goalsOfKind(kept, 'say'));
}

/** What the wizard saves for Compass, after the session itself. */
export interface CompassSave {
  /** The setup (docIds are filled in by saveCompassSetup()). */
  setup: CompassSetup;
  /** Stored documents to keep. */
  keepIds: string[];
  /** Documents to add. */
  add: CompassDocumentInput[];
}

/**
 * What to save, or null to leave the session without a Compass setup (Compass off on a session that never had
 * one: the session then stays exactly as it was before Compass existed).
 *
 * @param draft The draft.
 * @returns See CompassSave.
 * Called from: src/features/session-setup/SessionWizard.tsx; tests
 */
export function compassToSave(draft: CompassDraft): CompassSave | null {
  if (!draft.enabled && !draft.stored) return null;
  const minutes = plannedMinutesOf(draft.plannedMinutes);
  const instructions = draft.instructions.trim().slice(0, COMPASS_LIMITS.instructions);
  return {
    setup: {
      enabled: draft.enabled,
      meetingType: draft.meetingType,
      ...(draft.templateId ? { templateId: draft.templateId } : {}),
      ...(draft.templateVersion !== undefined ? { templateVersion: draft.templateVersion } : {}),
      goal: draft.goal.trim().slice(0, COMPASS_LIMITS.goal),
      goals: cleanGoals(draft.goals),
      ...(instructions ? { instructions } : {}),
      docIds: [],
      ...(minutes !== undefined ? { plannedMinutes: minutes } : {}),
    },
    keepIds: draft.documents.flatMap((document) => document.storedId ?? []),
    add: draft.documents
      .filter((document) => document.storedId === undefined)
      .map(({ name, text }) => ({ name, text })),
  };
}

/**
 * Adds a file's text to the draft's Compass documents.
 *
 * @param draft    The draft.
 * @param document Its name and text.
 * @param key      Its list key.
 * @returns The new draft, or why it was not added.
 * Called from: MeetingGoalsStep.tsx; tests
 */
export function withCompassDocument(
  draft: CompassDraft,
  document: CompassDocumentInput,
  key: string,
):
  | {
      /** Added. */
      ok: true;
      /** The new draft. */
      draft: CompassDraft;
    }
  | {
      /** Not added. */
      ok: false;
      /** Why, for the user. */
      message: string;
    } {
  if (draft.documents.length >= COMPASS_LIMITS.documents) {
    return { ok: false, message: `At most ${COMPASS_LIMITS.documents} Compass documents.` };
  }
  if (document.text.length > COMPASS_LIMITS.documentChars) {
    return {
      ok: false,
      message: `${document.name} is too long for Compass (at most ${COMPASS_LIMITS.documentChars.toLocaleString('en-US')} characters).`,
    };
  }
  return {
    ok: true,
    draft: {
      ...draft,
      documents: [
        ...draft.documents,
        { key, name: document.name, text: document.text, chars: document.text.length },
      ],
    },
  };
}

/**
 * The start of each Compass document, for "Draft goals for me" (nothing of the session's own documents is sent).
 *
 * @param documents The draft's Compass documents.
 * @returns At most COMPASS_LIMITS.digest characters.
 * Called from: MeetingGoalsStep.tsx; tests
 */
export function documentsForDrafting(documents: readonly CompassDraftDocument[]): string {
  const each = Math.floor(COMPASS_LIMITS.digest / Math.max(1, documents.length)) - 100;
  return documents
    .map((document) => `${document.name.slice(0, 80)}:\n${document.text.slice(0, each)}`)
    .join('\n\n')
    .slice(0, COMPASS_LIMITS.digest);
}

/** A personal template's contents, as "Save as my template" stores them. */
export type TemplateContents = Omit<CompassTemplate, 'id' | 'scope' | 'version'>;

/**
 * The draft as a template.
 *
 * @param draft    The draft.
 * @param name     The template's name.
 * @param template The template the draft came from, if known (its playbook is kept).
 * @returns The contents, or null without a name.
 * Called from: MeetingGoalsStep.tsx; tests
 */
export function templateFromDraft(
  draft: CompassDraft,
  name: string,
  template: CompassTemplate | undefined,
): TemplateContents | null {
  const clean = name.trim().slice(0, COMPASS_LIMITS.templateName);
  if (clean === '') return null;
  const minutes = plannedMinutesOf(draft.plannedMinutes);
  return {
    name: clean,
    meetingType: draft.meetingType,
    goal: draft.goal.trim().slice(0, COMPASS_LIMITS.goal),
    goals: cleanGoals(draft.goals),
    playbook: (template ?? builtInTemplate(draft.meetingType)).playbook,
    ...(minutes !== undefined ? { plannedMinutes: minutes } : {}),
  };
}
