/**
 * File: apps/web/src/core/compass/planSession.ts
 * Purpose: Makes a session's plan (ADR-0170): reads its documents, earlier calls and the user's habits on this device,
 *          asks the planner, and returns a checked setup. Also what a call starts with: the session's own plan as it is
 *          (ADR-0175: confirmed, edited or only drafted; open items of earlier calls only as "Nice to have"), or, when
 *          the session has no plan at all, the playbook at once while a plan is drafted.
 *          ADR-0176: also "Fix it for me" (editPlan): a change in the user's words, checked like a new plan.
 * Used by: src/features/live/useCompass.ts, src/features/compass/setup/PlanStep.tsx
 * Depends on: ./plan.ts, ./planEdit.ts, ./memory.ts, ./client.ts, src/core/storage (compass, compassHabits, documents), @kite/shared
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md, ADR-0175
 *
 * Logs counts and outcomes only; never text.
 */
import {
  COMPASS_LIMITS,
  normaliseSetup,
  playbookFor,
  type CompassDocumentText,
  type CompassErrorCode,
  type CompassGoal,
  type CompassMemory,
  type CompassSetup,
  type CompassTemplate,
} from '@kite/shared';
import { listCompassDocuments, listCompassTemplates } from '../storage/compass';
import { getCompassHabits } from '../storage/compassHabits';
import { listDocuments } from '../storage/documents';
import type { Session } from '../storage/types';
import { fetchCompanyTemplates, requestPlan } from './client';
import { knownText, loadCompassMemory } from './memory';
import { assemblePlan, carryOverAsNice, planRequest, setupWithPlan, type PlanInput } from './plan';
import { checkedEdit, type CheckedEdit } from './planEdit';

/** What a plan is made for: a stored session, or one still in the wizard. */
export interface PlanSubject {
  /** The session's id ('' for one not saved yet). */
  sessionId: string;
  /** Its setup: kind of meeting, template, the typed line, what stays. */
  setup: Pick<
    CompassSetup,
    | 'enabled'
    | 'meetingType'
    | 'templateId'
    | 'ask'
    | 'instructions'
    | 'docIds'
    | 'plannedMinutes'
    | 'goal'
  >;
  /** Company. */
  company: string;
  /** Role or topic. */
  role: string;
  /** Description. */
  description: string;
  /** AI instructions. */
  instructions: string;
  /** The documents (the session's and the extra Compass ones). */
  documents: readonly CompassDocumentText[];
}

/** What makePlan() uses (tests replace parts). */
export interface PlanDeps {
  /** Asks the planner. */
  request: typeof requestPlan;
  /** The company's playbooks and templates. */
  company: typeof fetchCompanyTemplates;
  /** The personal templates. */
  personal: typeof listCompassTemplates;
  /** Earlier calls. */
  memory: typeof loadCompassMemory;
  /** The clock (Unix ms). */
  now: () => number;
}

/** The real ones. */
const DEPS: PlanDeps = {
  request: requestPlan,
  company: fetchCompanyTemplates,
  personal: listCompassTemplates,
  memory: loadCompassMemory,
  now: () => Date.now(),
};

/** A plan made, or the playbook's when the planner could not be asked. */
export interface MadePlan {
  /** The setup with the plan. */
  setup: CompassSetup;
  /** Why the planner gave nothing, or null when it did. */
  failed: CompassErrorCode | null;
  /** Earlier calls. */
  memory: CompassMemory;
}

/**
 * The template a setup starts from: the one it names, else its meeting type's playbook.
 *
 * @param setup The setup.
 * @param deps  What it uses.
 * @returns The template.
 * Called from: makePlan()
 */
async function templateOf(
  setup: Pick<CompassSetup, 'templateId' | 'meetingType'>,
  deps: PlanDeps,
): Promise<CompassTemplate> {
  const id = setup.templateId ?? '';
  const [company, personal] = await Promise.all([
    deps.company(),
    id.startsWith('personal:') ? deps.personal().catch(() => []) : Promise.resolve([]),
  ]);
  return (
    [...personal, ...company].find(
      (one) => one.id === id && one.meetingType === setup.meetingType,
    ) ?? playbookFor(setup.meetingType, company)
  );
}

/**
 * What the planner reads for a subject: its playbook, earlier calls and the user's habits.
 *
 * @param subject What it is for.
 * @param used    What it uses.
 * @returns The input, with the template and memory.
 * Called from: makePlan(), editPlan()
 */
async function inputOf(
  subject: PlanSubject,
  used: PlanDeps,
): Promise<{ input: PlanInput; template: CompassTemplate; memory: CompassMemory }> {
  const [template, memory] = await Promise.all([
    templateOf(subject.setup, used),
    used.memory({ id: subject.sessionId, company: subject.company }),
  ]);
  const input: PlanInput = {
    template,
    ask: subject.setup.ask ?? '',
    company: subject.company,
    role: subject.role,
    description: subject.description,
    instructions: subject.instructions,
    documents: subject.documents,
    memory,
    habits: getCompassHabits(template.meetingType),
  };
  return { input, template, memory };
}

/** "Fix it for me": the checked change, or why there is none. */
export interface EditedPlan {
  /** The change, ready for the preview; null when it failed. */
  edit: CheckedEdit | null;
  /** Why the planner gave nothing usable, or null. */
  failed: CompassErrorCode | null;
}

/**
 * ADR-0176 "Fix it for me": asks the planner to change the plan the way the user typed, and checks the reply like a new
 * plan. Never rejects. Counted as one planner run (about $0.001 to $0.002).
 *
 * @param subject     What the plan is for.
 * @param goals       The plan's goals now.
 * @param instruction What the user typed.
 * @param deps        What it uses (tests replace parts).
 * @returns The checked change, or why there is none.
 * Called from: features/compass/setup/PlanStep.tsx; tests
 */
export async function editPlan(
  subject: PlanSubject,
  goals: readonly CompassGoal[],
  instruction: string,
  deps: Partial<PlanDeps> = {},
): Promise<EditedPlan> {
  const used = { ...DEPS, ...deps };
  const clean = instruction.replace(/\s+/g, ' ').trim().slice(0, COMPASS_LIMITS.instruction);
  if (clean === '') return { edit: null, failed: null };
  const { input } = await inputOf(subject, used);
  const reply = await used.request({
    ...planRequest(input),
    edit: { instruction: clean, goals: [...goals] },
  });
  if (!reply.ok) return { edit: null, failed: reply.code };
  const edit = checkedEdit(reply.data.plan, input, goals, clean);
  // Counts only, never words.
  console.info('compass: plan edit', {
    changes: edit?.changes.length ?? 0,
    dropped: edit?.dropped ?? 0,
    merged: edit?.merged ?? 0,
  });
  return edit ? { edit, failed: null } : { edit: null, failed: 'retry_later' };
}

/**
 * Makes a plan. Never rejects: without the planner the plan is the playbook and the open items.
 *
 * @param subject What it is for.
 * @param options `ask`: false to leave the planner out (the plan a call starts with).
 * @param deps    What it uses (tests replace parts).
 * @returns The plan.
 * Called from: planForSession(), features/compass/setup/PlanStep.tsx; tests
 */
export async function makePlan(
  subject: PlanSubject,
  options: {
    /** False: the playbook and the open items only. */
    ask?: boolean;
  } = {},
  deps: Partial<PlanDeps> = {},
): Promise<MadePlan> {
  const used = { ...DEPS, ...deps };
  const { input, template, memory } = await inputOf(subject, used);
  const reply = options.ask === false ? null : await used.request(planRequest(input));
  const plan = assemblePlan(reply?.ok ? reply.data.plan : null, input);
  if (reply?.ok) {
    console.info('compass: plan', {
      goals: plan.goals.length,
      points: plan.talkingPoints.length,
      terms: plan.keyTerms.length,
      dropped: plan.dropped,
      merged: plan.merged,
      fixed: plan.fixed,
    });
  }
  return {
    setup: setupWithPlan(subject.setup, template, plan, reply?.ok ? used.now() : undefined),
    failed: reply && !reply.ok ? reply.code : null,
    memory,
  };
}

/**
 * What a stored session's plan is made for.
 *
 * @param session The session (with a setup).
 * @param setup   Its setup.
 * @returns The subject, with the documents read.
 * Called from: planForCall()
 */
async function subjectOf(session: Session, setup: CompassSetup): Promise<PlanSubject> {
  const [documents, own] = await Promise.all([
    listDocuments(session.id).catch(() => []),
    listCompassDocuments(session.id).catch(() => []),
  ]);
  return {
    sessionId: session.id,
    setup,
    company: session.company,
    role: session.role,
    description: session.description,
    instructions: session.instructions,
    documents: [
      ...documents.map(({ name, text, kind }) => ({
        name,
        text,
        ...(kind === 'resume' ? { kind: 'resume' as const } : {}),
      })),
      ...own.map(({ name, text }) => ({ name, text })),
    ],
  };
}

/** What a call starts with. */
export interface CallPlan {
  /** The setup at once. */
  setup: CompassSetup;
  /** The drafted one, a few seconds later; absent when the session has a plan of its own. */
  drafting?: Promise<MadePlan>;
  /** What is known from earlier calls, for the brief ('' for nothing). */
  known: string;
}

/**
 * Whether a stored setup holds a plan of the user's: any plan with goals (confirmed, edited or drafted and saved), or a
 * setup from before version 2 with goals (they are the user's own).
 *
 * @param setup The normalised setup.
 * @returns True when Connect must use it as it is.
 * Called from: planForCall(); tests
 */
export function hasOwnPlan(setup: Pick<CompassSetup, 'plan' | 'goals'>): boolean {
  return setup.goals.length > 0;
}

/**
 * The plan a call starts with. ADR-0175: a session with a plan of its own uses it as it is, never a new draft (in the
 * developer's test a confirmed plan was replaced by a 16-goal draft at Connect); the open items of earlier calls come
 * only as "Nice to have". A plan is drafted at Connect only when the session has none at all: then the playbook at once
 * and the drafted plan when it is ready.
 *
 * @param session The session (its Compass setup is on).
 * @param deps    What it uses (tests replace parts).
 * @returns See CallPlan.
 * Called from: features/live/useCompass.ts; tests
 */
export async function planForCall(
  session: Session,
  deps: Partial<PlanDeps> = {},
): Promise<CallPlan> {
  const setup = normaliseSetup(session.compass!);
  // ADR-0175: the user's plan, as it is (a setup from before version 2 holds the user's own goals too).
  if (hasOwnPlan(setup)) {
    const memory = await (deps.memory ?? DEPS.memory)(session);
    return {
      setup: { ...setup, goals: carryOverAsNice(setup.goals, memory) },
      known: knownText(memory),
    };
  }
  const subject = await subjectOf(session, setup);
  const first = await makePlan(subject, { ask: false }, deps);
  return {
    setup: first.setup,
    known: knownText(first.memory),
    drafting: makePlan(subject, {}, deps),
  };
}
