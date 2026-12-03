/**
 * File: apps/web/src/features/compass/setup/draft.ts
 * Purpose: The working copy behind the session wizard's "Call plan" step (ADR-0170): what it starts from, how a made
 *          plan, an edit or a drag changes it, what counts as an edit, and what is saved. Pure functions, no React.
 * Used by: ./PlanStep.tsx, ./PlanEditor.tsx, ./GoalsEditor.tsx, ./LivePlanEditor.tsx,
 *          src/features/session-setup/SessionWizard.tsx, src/features/compass/templates/*,
 *          src/features/admin/compass/*, src/features/review/CompassResultsSection.tsx
 * Depends on: @kite/shared (Compass types, limits, built-in playbooks), src/core/storage (types only)
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md
 *
 * Goals, instructions and document text are the user's content: never logged.
 */
import {
  builtInTemplate,
  capGoals,
  cleanGoals,
  COMPASS_LIMITS,
  defaultCompletedBy,
  defaultDoneWhen,
  normaliseSetup,
  planStateOf,
  type CompassGoal,
  type CompassGoalKind,
  type CompassPlan,
  type CompassPlanEdits,
  type CompassPlanState,
  type CompassPlaybookPart,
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
  /** The playbook or template the plan starts from. */
  templateId: string;
  /** Its version. */
  templateVersion: number;
  /** "What do you want from this call?". */
  ask: string;
  /** The meeting goal. */
  goal: string;
  /** The goals, active and "Nice to have", in order. */
  goals: CompassGoal[];
  /** The goals as the plan was made (what counts as an edit). */
  base: CompassGoal[];
  /** The plan's other parts; undefined until one was made. */
  plan: CompassPlan | undefined;
  /** The playbook's live parts. */
  playbook: CompassPlaybookPart;
  /** The instructions of a setup from before version 2 ('' for none). */
  instructions: string;
  /** The planned length as typed ('' for none). */
  plannedMinutes: string;
  /** The extra Compass documents. */
  documents: CompassDraftDocument[];
}

/**
 * The kind of meeting a new session of a type usually is.
 *
 * @param type The session's type.
 * @returns 'interview-candidate' for interviews and mocks, 'general' for regular calls.
 * Called from: src/features/session-setup/SessionWizard.tsx; tests
 */
export function defaultMeetingType(type: SessionType): MeetingType {
  return type === 'regular' ? 'general' : 'interview-candidate';
}

/**
 * The parts of a template a draft takes over.
 *
 * @param template The playbook or template.
 * @returns The parts.
 * Called from: emptyCompassDraft(), withTemplate()
 */
function templateParts(template: CompassTemplate) {
  return {
    meetingType: template.meetingType,
    templateId: template.id,
    templateVersion: template.version,
    goal: template.goal,
    goals: template.goals.map((goal) => ({ ...goal })),
    base: template.goals.map((goal) => ({ ...goal })),
    plan: undefined,
    playbook: {
      mode: template.mode,
      stages: template.stages,
      wrapUpCues: template.wrapUpCues,
      closingGoalIds: template.closingGoalIds,
    },
    plannedMinutes: template.plannedMinutes === undefined ? '' : String(template.plannedMinutes),
  };
}

/**
 * A draft holding a playbook, switched off.
 *
 * @param meetingType The kind of meeting (its built-in playbook is used until the company's is known).
 * @returns The draft.
 * Called from: src/features/session-setup/SessionWizard.tsx; tests
 */
export function emptyCompassDraft(meetingType: MeetingType): CompassDraft {
  return {
    enabled: false,
    switchedByUser: false,
    stored: false,
    ask: '',
    instructions: '',
    documents: [],
    ...templateParts(builtInTemplate(meetingType)),
  };
}

/**
 * A draft holding a stored setup and its documents.
 *
 * @param stored    The session's setup (any version).
 * @param documents Its Compass documents.
 * @returns The draft.
 * Called from: src/features/session-setup/SessionWizard.tsx; tests
 */
export function compassDraftFromSetup(
  stored: CompassSetup,
  documents: readonly StoredCompassDocument[],
): CompassDraft {
  const setup = normaliseSetup(stored);
  const template = builtInTemplate(setup.meetingType);
  return {
    enabled: setup.enabled,
    switchedByUser: true,
    stored: true,
    meetingType: setup.meetingType,
    templateId: setup.templateId ?? template.id,
    templateVersion: setup.templateVersion ?? template.version,
    ask: setup.ask ?? '',
    goal: setup.goal,
    goals: setup.goals.length > 0 ? setup.goals : template.goals,
    base: setup.goals,
    plan:
      setup.plan ??
      // A setup from before version 2 holds the user's own goals: they are the plan.
      (setup.goals.length > 0
        ? {
            talkingPoints: [],
            keyTerms: [],
            confirmed: true,
            state: 'locked' as const,
            edits: { added: 0, removed: [], changed: [] },
          }
        : undefined),
    playbook: setup.playbook!,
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
 * ADR-0175: the goals in order, active ones first, numbered, at most COMPASS_LIMITS.goals in all. Unlike capGoals() it
 * never moves an active goal to "Nice to have": when more than ten are active, the plan card and the editors ask which
 * to keep (goalsOverCap()).
 *
 * @param goals The goals.
 * @returns The goals.
 * Called from: withTemplate(), withMadePlan(), editGoal(); tests
 */
export function orderedGoals(goals: readonly CompassGoal[]): CompassGoal[] {
  const sorted = [...goals].sort((a, b) => a.priority - b.priority);
  const active = sorted.filter((goal) => !goal.nice);
  const nice = sorted.filter((goal) => goal.nice);
  return [...active, ...nice].slice(0, COMPASS_LIMITS.goals).map((goal, priority) => ({
    ...goal,
    priority,
  }));
}

/**
 * ADR-0175: how many active goals are over the cap of ten (0 when within it). The plan cannot be confirmed or saved
 * while any are: the user chooses which go to "Nice to have".
 *
 * @param goals The goals.
 * @returns The number to move.
 * Called from: PlanCard.tsx, PlanGoals.tsx, GoalsEditor.tsx, LivePlanEditor.tsx, SessionWizard.tsx; tests
 */
export function goalsOverCap(goals: readonly CompassGoal[]): number {
  return Math.max(0, goals.filter((goal) => !goal.nice).length - COMPASS_LIMITS.activeGoals);
}

/**
 * Starts from another playbook or template. Goals the user wrote stay (ADR-0175: active, never moved by themselves).
 *
 * @param draft    The draft.
 * @param template The template.
 * @returns The new draft, without a plan.
 * Called from: ./PlanStep.tsx; tests
 */
export function withTemplate(draft: CompassDraft, template: CompassTemplate): CompassDraft {
  const parts = templateParts(template);
  const own = draft.goals.filter(
    (goal) => goal.source.kind === 'user' && !template.goals.some((one) => one.id === goal.id),
  );
  return {
    ...draft,
    ...parts,
    goals: orderedGoals([...parts.goals, ...own].map((goal, priority) => ({ ...goal, priority }))),
  };
}

/**
 * Changes the kind of meeting. Settings' automatic switch applies while the user has not moved it.
 *
 * @param draft    The draft.
 * @param template The kind's playbook.
 * @param autoOn   True when Settings turns Compass on for this kind.
 * @returns The new draft.
 * Called from: ./PlanStep.tsx; tests
 */
export function withMeetingType(
  draft: CompassDraft,
  template: CompassTemplate,
  autoOn: boolean,
): CompassDraft {
  const next = withTemplate(draft, template);
  return next.switchedByUser || next.stored ? next : { ...next, enabled: autoOn };
}

/**
 * Takes over a plan that was made. Goals the user wrote stay, after the plan's active ones (ADR-0175: active, never moved
 * to "Nice to have" by themselves).
 *
 * @param draft The draft.
 * @param setup The made plan.
 * @returns The new draft, not confirmed.
 * Called from: ./PlanStep.tsx; tests
 */
export function withMadePlan(draft: CompassDraft, setup: CompassSetup): CompassDraft {
  const own = draft.goals.filter(
    (goal) => goal.source.kind === 'user' && !setup.goals.some((one) => one.id === goal.id),
  );
  return {
    ...draft,
    meetingType: setup.meetingType,
    templateId: setup.templateId ?? draft.templateId,
    templateVersion: setup.templateVersion ?? draft.templateVersion,
    goal: setup.goal,
    goals: orderedGoals(
      [
        ...setup.goals.filter((goal) => !goal.nice),
        ...own.map((goal) => ({ ...goal, nice: false })),
        ...setup.goals.filter((goal) => goal.nice),
      ].map((goal, priority) => ({ ...goal, priority })),
    ),
    base: setup.goals,
    plan: setup.plan,
    playbook: setup.playbook ?? draft.playbook,
    plannedMinutes: draft.plannedMinutes || String(setup.plannedMinutes ?? ''),
  };
}

/**
 * ADR-0176: where the draft's plan stands.
 *
 * @param draft The draft.
 * @returns 'draft', 'edited', 'locked', or null without a plan.
 * Called from: PlanStep.tsx, PlanCard.tsx, needsReplaceConfirm(); tests
 */
export function draftPlanState(draft: Pick<CompassDraft, 'plan'>): CompassPlanState | null {
  return planStateOf(draft.plan);
}

/**
 * ADR-0176: whether replacing the plan (another meeting type or playbook, "Make the plan again", a draft that arrives
 * late) must first ask "Replace my plan?": an edited or locked plan is never replaced without it.
 *
 * @param draft The draft.
 * @returns True when the user must confirm.
 * Called from: PlanStep.tsx; tests
 */
export function needsReplaceConfirm(draft: Pick<CompassDraft, 'plan'>): boolean {
  const state = draftPlanState(draft);
  return state === 'edited' || state === 'locked';
}

/**
 * ADR-0176: a change of the user's to the plan (goals, its goal line, its length): the plan is "edited" from then on.
 *
 * @param draft   The draft.
 * @param changes What changed.
 * @returns The new draft.
 * Called from: PlanStep.tsx; tests
 */
export function editedDraft(draft: CompassDraft, changes: Partial<CompassDraft>): CompassDraft {
  const next = { ...draft, ...changes };
  return next.plan ? { ...next, plan: { ...next.plan, state: 'edited', confirmed: false } } : next;
}

/**
 * ADR-0176: "Looks good": the plan is locked; Compass uses it exactly as it is.
 *
 * @param draft The draft.
 * @returns The new draft.
 * Called from: PlanStep.tsx; tests
 */
export function lockedDraft(draft: CompassDraft): CompassDraft {
  return draft.plan
    ? { ...draft, plan: { ...draft.plan, state: 'locked', confirmed: true } }
    : draft;
}

/**
 * The goals with their places numbered from their order.
 *
 * @param goals The goals, in order.
 * @returns The goals.
 * Called from: the goal functions here
 */
function numbered(goals: readonly CompassGoal[]): CompassGoal[] {
  return goals.map((goal, priority) => ({ ...goal, priority }));
}

/**
 * Adds an empty goal of the user's at the end of the active list (nothing once the plan is full). ADR-0175: also past ten
 * active goals; the editor then asks which go to "Nice to have" (before, the new one went there by itself).
 *
 * @param goals All goals.
 * @param kind  Its kind.
 * @param id    The new goal's id (tests pass one).
 * @returns All goals.
 * Called from: GoalsEditor.tsx, PlanGoals.tsx; tests
 */
export function addGoal(
  goals: readonly CompassGoal[],
  kind: CompassGoalKind = 'learn',
  id: string = `g-${crypto.randomUUID().slice(0, 8)}`,
): CompassGoal[] {
  if (goals.length >= COMPASS_LIMITS.goals) return [...goals];
  const active = goals.filter((goal) => !goal.nice);
  const nice = goals.filter((goal) => goal.nice);
  const goal: CompassGoal = {
    id,
    title: '',
    kind,
    doneWhen: '',
    completedBy: defaultCompletedBy(kind),
    source: { kind: 'user' },
    priority: 0,
  };
  return numbered([...active, goal, ...nice]);
}

/** What an edit may change. */
export type GoalChange = Partial<
  Pick<
    CompassGoal,
    'title' | 'doneWhen' | 'kind' | 'completedBy' | 'questions' | 'notCount' | 'nice'
  >
>;

/**
 * Changes a goal. It is the user's from then on; a changed kind takes its usual side, and a point to make has no
 * questions.
 *
 * @param goals   All goals.
 * @param id      The goal.
 * @param changes What changed.
 * @returns All goals.
 * Called from: GoalsEditor.tsx, PlanGoals.tsx; tests
 */
export function editGoal(
  goals: readonly CompassGoal[],
  id: string,
  changes: GoalChange,
): CompassGoal[] {
  const list = goals.map((goal) => {
    if (goal.id !== id) return goal;
    const next: CompassGoal = { ...goal, ...changes };
    if (changes.kind && changes.kind !== goal.kind) {
      // ADR-0176: the side always follows the kind, and a "done when" that was the old kind's plain one follows too.
      next.completedBy = defaultCompletedBy(changes.kind);
      if (goal.doneWhen === '' || goal.doneWhen === defaultDoneWhen(goal.kind, goal.title)) {
        next.doneWhen = defaultDoneWhen(changes.kind, next.title);
      }
      if (changes.kind === 'say') delete next.questions;
    }
    if (next.nice === false) delete next.nice;
    const moved = Object.keys(changes).every((key) => key === 'nice');
    // Moving it to another list is not a change of its words.
    return moved ? next : { ...next, source: { kind: 'user' as const } };
  });
  // ADR-0175: making one active never moves another to "Nice to have" (capGoals() did); the editor asks instead.
  return 'nice' in changes ? orderedGoals(list) : list;
}

/**
 * Removes a goal.
 *
 * @param goals All goals.
 * @param id    The goal.
 * @returns The others, with their places closed up.
 * Called from: GoalsEditor.tsx, PlanGoals.tsx; tests
 */
export function removeGoal(goals: readonly CompassGoal[], id: string): CompassGoal[] {
  return numbered(goals.filter((goal) => goal.id !== id));
}

/**
 * Moves a goal to another place in its list (a drag, or the up and down buttons).
 *
 * @param goals All goals.
 * @param id    The goal.
 * @param to    Its new place in its list, from 0 (kept inside the list).
 * @returns All goals.
 * Called from: GoalsEditor.tsx, PlanGoals.tsx, placeGoal(); tests
 */
export function moveGoal(goals: readonly CompassGoal[], id: string, to: number): CompassGoal[] {
  const goal = goals.find((candidate) => candidate.id === id);
  if (!goal) return [...goals];
  const nice = goal.nice === true;
  const list = goals.filter((one) => (one.nice === true) === nice && one.id !== id);
  list.splice(Math.max(0, Math.min(to, list.length)), 0, goal);
  const others = goals.filter((one) => (one.nice === true) !== nice);
  return numbered(nice ? [...others, ...list] : [...list, ...others]);
}

/**
 * The sections of the plan card (3 Dec 2026 redesign): the must-haves by kind ("What we need to learn / say / agree"),
 * and "Nice to have" (any kind).
 */
export type GoalSection = CompassGoalKind | 'nice';

/**
 * The section a goal shows in on the plan card.
 *
 * @param goal The goal.
 * @returns 'nice' for a nice-to-have goal, else its kind.
 * Called from: PlanGoals.tsx; tests
 */
export function sectionOf(goal: Pick<CompassGoal, 'kind' | 'nice'>): GoalSection {
  return goal.nice === true ? 'nice' : goal.kind;
}

/**
 * Puts a goal in a section of the plan card (a drag, or "Move to" in an open row). Into Learn, Say or Agree it becomes
 * a must-have of that kind (through editGoal(), so the side and a plain "done when" follow the kind); into Nice to have
 * it keeps its kind. Like the "Nice to have" button before it, nothing else moves by itself (ADR-0175): past ten
 * must-haves the card asks which to move.
 *
 * @param goals   All goals.
 * @param id      The goal moved.
 * @param section Where it goes.
 * @param before  The goal it is dropped on (it goes just above it); without one it goes to the end of the section.
 * @returns All goals, numbered again.
 * Called from: PlanGoals.tsx; tests
 */
export function placeGoal(
  goals: readonly CompassGoal[],
  id: string,
  section: GoalSection,
  before?: string,
): CompassGoal[] {
  const goal = goals.find((candidate) => candidate.id === id);
  if (!goal || before === id) return [...goals];
  const changes: GoalChange = {};
  if (section === 'nice') {
    if (goal.nice !== true) changes.nice = true;
  } else {
    if (goal.nice === true) changes.nice = false;
    if (goal.kind !== section) changes.kind = section;
  }
  const changed = Object.keys(changes).length > 0 ? editGoal(goals, id, changes) : [...goals];
  const nice = section === 'nice';
  // Its new list without it: moveGoal() takes the place in that list.
  const others = changed.filter((one) => (one.nice === true) === nice && one.id !== id);
  const target = before === undefined ? -1 : others.findIndex((one) => one.id === before);
  let to = others.length;
  if (target !== -1) {
    to = target;
  } else if (!nice) {
    // The must-haves are one ordered list shown by kind: the end of a section is just after its last goal.
    const last = others.findLastIndex((one) => one.kind === section);
    if (last !== -1) to = last + 1;
  }
  return moveGoal(changed, id, to);
}

/**
 * What the user changed in a plan: goals added, removed and changed (a new order is no edit).
 *
 * @param base  The goals as the plan was made.
 * @param goals The goals now.
 * @returns The edits (ids only).
 * Called from: compassToSave(), ./LivePlanEditor.tsx; tests
 */
export function planEdits(
  base: readonly CompassGoal[],
  goals: readonly CompassGoal[],
): CompassPlanEdits {
  const before = new Map(base.map((goal) => [goal.id, goal]));
  const now = new Map(goals.map((goal) => [goal.id, goal]));
  const words = (goal: CompassGoal) =>
    JSON.stringify([goal.title, goal.doneWhen, goal.kind, goal.completedBy, goal.questions ?? []]);
  return {
    added: goals.filter((goal) => !before.has(goal.id)).length,
    removed: base.filter((goal) => !now.has(goal.id)).map((goal) => goal.id),
    changed: goals
      .filter((goal) => {
        const old = before.get(goal.id);
        return old !== undefined && words(old) !== words(goal);
      })
      .map((goal) => goal.id),
  };
}

/**
 * The planned length as a number, when what was typed is one within the limits.
 *
 * @param typed What was typed.
 * @returns Whole minutes, or undefined.
 * Called from: compassToSave(), the editors; tests
 */
export function plannedMinutesOf(typed: string): number | undefined {
  if (!/^\d{1,3}$/.test(typed.trim())) return undefined;
  const minutes = Number(typed.trim());
  return minutes >= COMPASS_LIMITS.minMinutes && minutes <= COMPASS_LIMITS.maxMinutes
    ? minutes
    : undefined;
}

/**
 * The goals worth saving: those with words, within the limits, in order.
 *
 * @param goals The goals.
 * @returns The cleaned goals.
 * Called from: compassToSave(), the editors; tests
 */
export function goalsToSave(goals: readonly CompassGoal[]): CompassGoal[] {
  return cleanGoals(goals);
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
 * one: the session then stays exactly as it was before Compass existed). ADR-0176: the plan keeps its state; a plan the
 * user changed is at least "edited", and only "Looks good" locks it.
 *
 * @param draft The draft.
 * @returns See CompassSave.
 * Called from: src/features/session-setup/SessionWizard.tsx; tests
 */
export function compassToSave(draft: CompassDraft): CompassSave | null {
  if (!draft.enabled && !draft.stored) return null;
  const minutes = plannedMinutesOf(draft.plannedMinutes);
  const goals = goalsToSave(draft.goals);
  const edits = planEdits(draft.base, goals);
  const changed = edits.added + edits.removed.length + edits.changed.length > 0;
  const instructions = draft.instructions.trim().slice(0, COMPASS_LIMITS.instructions);
  const ask = draft.ask.trim().slice(0, COMPASS_LIMITS.ask);
  const before = planStateOf(draft.plan);
  const state: CompassPlanState =
    before === 'locked' ? 'locked' : before === 'edited' || changed ? 'edited' : 'draft';
  const plan: CompassPlan | undefined =
    draft.plan || changed
      ? {
          talkingPoints: draft.plan?.talkingPoints ?? [],
          keyTerms: draft.plan?.keyTerms ?? [],
          confirmed: state === 'locked',
          state,
          edits,
          ...(draft.plan?.draftedAt === undefined ? {} : { draftedAt: draft.plan.draftedAt }),
        }
      : undefined;
  return {
    setup: {
      enabled: draft.enabled,
      meetingType: draft.meetingType,
      templateId: draft.templateId,
      templateVersion: draft.templateVersion,
      goal: draft.goal.trim().slice(0, COMPASS_LIMITS.goal),
      // Without a plan the goals are only the playbook's: the plan is made at Connect.
      goals: plan ? goals : [],
      ...(ask ? { ask } : {}),
      ...(plan ? { plan } : {}),
      playbook: draft.playbook,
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
 * Called from: ./PlanStep.tsx; tests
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
    return { ok: false, message: `At most ${COMPASS_LIMITS.documents} extra documents.` };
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

/** A template's contents, as "Save as my template" and the playbook editor store them. */
export type TemplateContents = Omit<CompassTemplate, 'id' | 'scope' | 'version'>;

/**
 * A used plan as a personal template: its goals become the template's own (without what came from one call's documents
 * or an earlier call).
 *
 * @param stored   The plan.
 * @param name     The template's name.
 * @param template The playbook the plan came from, if known (its text is kept).
 * @returns The contents, or null without a name.
 * Called from: src/features/review/CompassResultsSection.tsx; tests
 */
export function templateFromSetup(
  stored: CompassSetup,
  name: string,
  template?: CompassTemplate,
): TemplateContents | null {
  const clean = name.trim().slice(0, COMPASS_LIMITS.templateName);
  if (clean === '') return null;
  const setup = normaliseSetup(stored);
  const base = template ?? builtInTemplate(setup.meetingType);
  const goals = setup.goals.filter(
    (goal) => goal.source.kind === 'playbook' || goal.source.kind === 'user',
  );
  return {
    name: clean,
    meetingType: setup.meetingType,
    ...(setup.playbook ?? {
      mode: base.mode,
      stages: base.stages,
      wrapUpCues: base.wrapUpCues,
      closingGoalIds: base.closingGoalIds,
    }),
    goal: base.goal,
    goals: capGoals(goals),
    playbook: base.playbook,
    questionStyle: base.questionStyle,
    triggers: base.triggers,
    ...(setup.plannedMinutes === undefined ? {} : { plannedMinutes: setup.plannedMinutes }),
  };
}
