/**
 * File: apps/web/src/core/compass/plan.ts
 * Purpose: The plan of a session (ADR-0170): what the planner is asked, and the plan made from its reply after code has
 *          checked every line of it. The playbook's goals always come first-hand from the playbook, open items only
 *          from earlier calls' checked results, and a document item only with its exact words and with numbers and
 *          names that are in them; what fails is dropped. Without the model the plan is the playbook and the open items.
 * Used by: ./planSession.ts, src/features/compass/setup/*; tests
 * Depends on: ./similar.ts, @kite/shared
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md
 *
 * Pure. Text is never logged.
 */
import {
  capGoals,
  cleanGoal,
  COMPASS_LIMITS,
  type CompassDocumentText,
  type CompassGoal,
  type CompassHabits,
  type CompassMemory,
  type CompassOpenItem,
  type CompassPlan,
  type CompassPlanGoalReply,
  type CompassPlanReply,
  type CompassPlanRequest,
  type CompassSetup,
  type CompassTalkingPoint,
  type CompassTemplate,
} from '@kite/shared';
import { comparable, namesFrom, numbersFrom, similarQuestions } from './similar';

/** A playbook goal removed this often by the user starts in "Nice to have". */
export const REMOVED_OFTEN = 2;

/** What a plan is made from. */
export interface PlanInput {
  /** The kind of meeting's playbook, or the template chosen. */
  template: CompassTemplate;
  /** "What do you want from this call?". */
  ask: string;
  /** Company. */
  company: string;
  /** Role or topic. */
  role: string;
  /** The session's description. */
  description: string;
  /** The session's AI instructions. */
  instructions: string;
  /** The session's documents and the extra Compass ones. */
  documents: readonly CompassDocumentText[];
  /** Earlier calls. */
  memory: CompassMemory;
  /** The user's own edits and skips. */
  habits: CompassHabits;
}

/** An empty memory. */
export const NO_MEMORY: CompassMemory = { open: [], facts: [] };

/** No habits yet. */
export const NO_HABITS: CompassHabits = { removed: {}, added: {}, skipped: {} };

/**
 * The documents as the planner gets them: the CV first, each and all together within the limits.
 *
 * @param documents The documents.
 * @returns The documents to send.
 * Called from: planRequest(); tests
 */
export function planDocuments(documents: readonly CompassDocumentText[]): CompassDocumentText[] {
  const ordered = [...documents].sort(
    (a, b) => Number(b.kind === 'resume') - Number(a.kind === 'resume'),
  );
  let room: number = COMPASS_LIMITS.planChars;
  return ordered.slice(0, COMPASS_LIMITS.planDocuments).flatMap((document) => {
    const text = document.text.slice(0, Math.min(COMPASS_LIMITS.planDocumentChars, room));
    room -= text.length;
    if (text.trim() === '') return [];
    return [
      {
        name: document.name.slice(0, 300) || 'document',
        text,
        ...(document.kind ? { kind: document.kind } : {}),
      },
    ];
  });
}

/**
 * The user's habits in words, for the planner.
 *
 * @param habits   The habits.
 * @param template The playbook (for the titles of its goals).
 * @returns Lines, or ''.
 * Called from: planRequest(); tests
 */
export function habitsText(habits: CompassHabits, template: CompassTemplate): string {
  const title = (id: string) => template.goals.find((goal) => goal.id === id)?.title;
  const often = (counts: Record<string, number>) =>
    Object.entries(counts)
      .filter(([, count]) => count >= REMOVED_OFTEN)
      .map(([key]) => key);
  const list = (heading: string, items: (string | undefined)[]) => {
    const known = items.filter((item): item is string => Boolean(item));
    return known.length > 0 ? [`${heading}: ${known.slice(0, 8).join('; ')}`] : [];
  };
  return [
    ...list('The user usually removes', often(habits.removed).map(title)),
    ...list('The user usually adds', often(habits.added)),
    ...list('The user often skips questions about', often(habits.skipped).map(title)),
  ]
    .join('\n')
    .slice(0, 1_000);
}

/**
 * The planner's request.
 *
 * @param input See PlanInput.
 * @returns The body of POST /api/compass/plan.
 * Called from: ./planSession.ts; tests
 */
export function planRequest(input: PlanInput): CompassPlanRequest {
  const { template } = input;
  return {
    meetingType: template.meetingType,
    templateId: template.id,
    templateVersion: template.version,
    ...(template.scope === 'personal'
      ? { playbook: template.playbook.slice(0, COMPASS_LIMITS.playbook) }
      : {}),
    goals: template.goals,
    ask: input.ask.trim().slice(0, COMPASS_LIMITS.ask),
    company: input.company.slice(0, 200),
    role: input.role.slice(0, 200),
    about: [
      input.description.trim() && `Description: ${input.description.trim().slice(0, 1_500)}`,
      input.instructions.trim() && `AI instructions: ${input.instructions.trim().slice(0, 1_500)}`,
    ]
      .filter(Boolean)
      .join('\n'),
    documents: planDocuments(input.documents),
    memory: input.memory,
    habits: habitsText(input.habits, template),
  };
}

/**
 * A quote's words in the document it names, when they really are there.
 *
 * @param file      The document's name.
 * @param quote     The quote.
 * @param documents The documents sent.
 * @returns The document's name and the quote, or null.
 * Called from: assemblePlan(); tests
 */
export function quoteIn(
  file: string,
  quote: string,
  documents: readonly CompassDocumentText[],
): { file: string; quote: string } | null {
  const words = comparable(quote);
  if (words.length < 3 || words.length > COMPASS_LIMITS.quote) return null;
  const named = documents.filter((document) => comparable(document.name) === comparable(file));
  // A wrong name is no reason to lose real words: the document that holds them is named instead.
  const found = [...named, ...documents].find((document) =>
    comparable(document.text).includes(words),
  );
  return found ? { file: found.name, quote: words } : null;
}

/**
 * Whether everything specific in some texts is in their source: numbers and names.
 *
 * @param texts  The texts.
 * @param source Where they must be.
 * @returns True when they are.
 * Called from: assemblePlan()
 */
function specificsFrom(texts: readonly string[], source: string): boolean {
  return texts.every((text) => numbersFrom(text, source) && namesFrom(text, source));
}

/**
 * An open item of an earlier call as a goal.
 *
 * @param item The item.
 * @returns The goal.
 * Called from: carryOverGoals(); tests
 */
export function openItemGoal(item: CompassOpenItem): CompassGoal {
  const action = item.kind === 'action';
  const title = (action ? `Done? ${item.text}` : item.text).slice(0, COMPASS_LIMITS.title).trim();
  const goal = cleanGoal(
    {
      id: item.id.replace(/[^A-Za-z0-9_-]/g, '-'),
      title,
      kind: action ? 'learn' : item.goalKind,
      doneWhen: action
        ? `They say where this action stands: ${item.text}${item.detail ? ` (${item.detail})` : ''}`.slice(
            0,
            COMPASS_LIMITS.doneWhen,
          )
        : item.detail,
      completedBy: action ? 'either' : undefined,
      questions: action
        ? [`Where does this stand: ${item.text}?`.slice(0, COMPASS_LIMITS.readyQuestion)]
        : [],
    },
    0,
    { kind: 'last-call' },
  );
  // The item has an id and words, so the goal is always one.
  return goal!;
}

/**
 * Adds the open items of earlier calls that a plan does not have yet, after its first three goals.
 *
 * @param goals  The plan's goals.
 * @param memory The memory.
 * @returns The goals, capped.
 * Called from: assemblePlan(), planSession.ts (a confirmed plan's next call); tests
 */
export function carryOverGoals(
  goals: readonly CompassGoal[],
  memory: CompassMemory,
): CompassGoal[] {
  const fresh = memory.open
    .slice(0, COMPASS_LIMITS.carryOver)
    .map(openItemGoal)
    .filter(
      (goal) => !goals.some((one) => one.id === goal.id || similarQuestions(one.title, goal.title)),
    );
  if (fresh.length === 0) return [...goals];
  const ordered = [...goals].sort((a, b) => a.priority - b.priority);
  const list = [...ordered.slice(0, 3), ...fresh, ...ordered.slice(3)];
  return capGoals(list.map((goal, priority) => ({ ...goal, priority })));
}

/**
 * ADR-0175: adds the open items of earlier calls to a plan the user saved, as "Nice to have" only (tracked, never
 * asked about), after the plan's own goals and within the plan's limit. The user's goals stay exactly as they are:
 * before, the items went in after the first three goals and pushed the user's own past ten into "Nice to have".
 *
 * @param goals  The saved plan's goals.
 * @param memory The memory.
 * @returns The goals.
 * Called from: planSession.ts planForCall(); tests
 */
export function carryOverAsNice(
  goals: readonly CompassGoal[],
  memory: CompassMemory,
): CompassGoal[] {
  const room = COMPASS_LIMITS.goals - goals.length;
  const fresh = memory.open
    .slice(0, COMPASS_LIMITS.carryOver)
    .map(openItemGoal)
    .filter(
      (goal) => !goals.some((one) => one.id === goal.id || similarQuestions(one.title, goal.title)),
    )
    .slice(0, Math.max(0, room));
  if (fresh.length === 0) return [...goals];
  const last = goals.reduce((most, goal) => Math.max(most, goal.priority), -1);
  return [
    ...goals,
    ...fresh.map((goal, index) => ({ ...goal, nice: true, priority: last + 1 + index })),
  ];
}

/** A plan, ready to be shown on the card. */
export interface AssembledPlan {
  /** The meeting's goal in one sentence. */
  goal: string;
  /** The goals. */
  goals: CompassGoal[];
  /** Talking points. */
  talkingPoints: CompassTalkingPoint[];
  /** Key terms. */
  keyTerms: string[];
  /** How many items failed a check (counts only, for the log). */
  dropped: number;
}

/**
 * The plan made from the planner's reply (or from the playbook alone), with every line checked.
 *
 * @param reply The reply, or null without the model.
 * @param input What the plan is made from.
 * @returns The plan.
 * Called from: ./planSession.ts; tests
 */
export function assemblePlan(reply: CompassPlanReply | null, input: PlanInput): AssembledPlan {
  const { template, memory, habits } = input;
  const documents = planDocuments(input.documents);
  const everything = documents.map((document) => document.text).join('\n');
  // What the user typed may be used anywhere.
  const typed = [
    input.ask,
    input.company,
    input.role,
    input.description,
    input.instructions,
    ...memory.facts.map((fact) => `${fact.key} ${fact.value}`),
  ].join('\n');
  const playbookText = `${template.goal}\n${template.goals
    .flatMap((goal) => [goal.title, goal.doneWhen, ...(goal.questions ?? [])])
    .join('\n')}`;
  const anySource = `${everything}\n${typed}\n${playbookText}`;
  let dropped = 0;
  const goals: CompassGoal[] = [];
  const used = new Set<string>();
  /**
   * Adds a goal once.
   *
   * @param goal The goal.
   */
  const add = (goal: CompassGoal) => {
    if (used.has(goal.id)) return;
    used.add(goal.id);
    goals.push({ ...goal, priority: goals.length });
  };
  /**
   * The planner's wording of a goal's ready questions, where nothing specific in it is unknown.
   *
   * @param questions The questions.
   * @returns Those that may be used.
   */
  const askable = (questions: readonly string[]) =>
    questions
      .map((question) => question.replace(/\s+/g, ' ').trim())
      .filter(
        (question) =>
          question !== '' &&
          question.length <= COMPASS_LIMITS.readyQuestion &&
          specificsFrom([question], anySource),
      )
      .slice(0, COMPASS_LIMITS.questions);
  const fromReply = (item: CompassPlanGoalReply) => {
    const known = template.goals.find((goal) => goal.id === item.fromId);
    if (known) {
      // The playbook's own words; only its questions may be worded for this meeting.
      const questions = known.kind === 'learn' ? askable(item.questions) : [];
      add({ ...known, ...(questions.length > 0 ? { questions } : {}) });
      return;
    }
    const open = memory.open.find((one) => one.id === item.fromId);
    if (open) {
      add(openItemGoal(open));
      return;
    }
    const base = {
      ...item,
      questions: item.kind === 'learn' ? askable(item.questions) : [],
      nice: false,
    };
    const texts = [item.title, item.doneWhen, ...item.notCount];
    const id = `${item.source === 'document' ? 'doc' : 'own'}-${slug(item.title)}`;
    if (item.source === 'document') {
      const found = quoteIn(item.file, item.quote, documents);
      const ok =
        found !== null &&
        texts.every((text) => numbersFrom(text, `${found.quote}\n${typed}`)) &&
        texts.every((text) => namesFrom(text, anySource));
      const goal = ok
        ? cleanGoal({ ...base, id, source: { kind: 'document', ...found } }, goals.length)
        : null;
      if (goal) add(goal);
      else dropped += 1;
      return;
    }
    // The model's own judgment: nothing specific that nobody gave it.
    const goal = specificsFrom(texts, anySource)
      ? cleanGoal({ ...base, id, source: { kind: 'suggested' } }, goals.length)
      : null;
    if (goal) add(goal);
    else dropped += 1;
  };
  for (const item of reply?.goals ?? []) fromReply(item);
  // The playbook's goals the planner left out are still there, after its own order; the user's habit decides "nice".
  for (const goal of template.goals) add(goal);
  const habitual = goals.map((goal) =>
    goal.source.kind === 'playbook' && (habits.removed[goal.id] ?? 0) >= REMOVED_OFTEN
      ? { ...goal, nice: true }
      : goal,
  );
  const talkingPoints: CompassTalkingPoint[] = [];
  for (const point of reply?.talkingPoints ?? []) {
    const found = quoteIn(point.file, point.quote, documents);
    const text = point.text.replace(/\s+/g, ' ').trim().slice(0, COMPASS_LIMITS.pointText);
    const when = point.when.replace(/\s+/g, ' ').trim().slice(0, COMPASS_LIMITS.pointWhen);
    if (
      !found ||
      text === '' ||
      when === '' ||
      !numbersFrom(text, found.quote) ||
      !namesFrom(text, anySource)
    ) {
      dropped += 1;
      continue;
    }
    if (talkingPoints.length < COMPASS_LIMITS.talkingPoints) {
      talkingPoints.push({
        id: `p${talkingPoints.length + 1}`,
        kind: point.kind,
        text,
        when,
        ...found,
      });
    }
  }
  const goal = (reply?.goal ?? '').replace(/\s+/g, ' ').trim().slice(0, COMPASS_LIMITS.goal);
  return {
    goal: goal !== '' && specificsFrom([goal], anySource) ? goal : template.goal,
    goals: carryOverGoals(capGoals(habitual), memory),
    talkingPoints,
    keyTerms: checkedKeyTerms(reply?.keyTerms ?? [], everything),
    dropped,
  };
}

/**
 * Key terms that really are in the documents, as written there.
 *
 * @param terms The planner's terms.
 * @param text  The documents' text.
 * @returns The terms, each once.
 * Called from: assemblePlan(); tests
 */
export function checkedKeyTerms(terms: readonly string[], text: string): string[] {
  const source = comparable(text);
  const seen = new Set<string>();
  return terms
    .map((term) => comparable(term))
    .filter((term) => {
      const key = term.toLowerCase();
      if (term.length < 2 || term.length > COMPASS_LIMITS.keyTerm || seen.has(key)) return false;
      if (/[,;]/.test(term) || !source.includes(term)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, COMPASS_LIMITS.keyTerms);
}

/**
 * An id made from a title.
 *
 * @param title The title.
 * @returns For example 'data-migration'.
 * Called from: assemblePlan()
 */
function slug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'goal'
  );
}

/**
 * A session's setup with a plan in it.
 *
 * @param base      What stays (on or off, documents, instructions, the typed line).
 * @param template  The playbook or template.
 * @param plan      The plan.
 * @param draftedAt When the model drafted it, or undefined for the playbook alone.
 * @returns The setup, not confirmed.
 * Called from: ./planSession.ts, features/compass/setup/draft.ts; tests
 */
export function setupWithPlan(
  base: Pick<
    CompassSetup,
    'enabled' | 'docIds' | 'instructions' | 'ask' | 'plannedMinutes' | 'goal'
  >,
  template: CompassTemplate,
  plan: AssembledPlan,
  draftedAt?: number,
): CompassSetup {
  const minutes = base.plannedMinutes ?? template.plannedMinutes;
  const extra: CompassPlan = {
    talkingPoints: plan.talkingPoints,
    keyTerms: plan.keyTerms,
    confirmed: false,
    edits: { added: 0, removed: [], changed: [] },
    ...(draftedAt === undefined ? {} : { draftedAt }),
  };
  return {
    enabled: base.enabled,
    meetingType: template.meetingType,
    templateId: template.id,
    templateVersion: template.version,
    goal: plan.goal,
    goals: plan.goals,
    ...(base.ask ? { ask: base.ask } : {}),
    ...(base.instructions ? { instructions: base.instructions } : {}),
    docIds: base.docIds,
    ...(minutes === undefined ? {} : { plannedMinutes: minutes }),
    plan: extra,
    playbook: {
      mode: template.mode,
      stages: template.stages,
      wrapUpCues: template.wrapUpCues,
      closingGoalIds: template.closingGoalIds,
    },
  };
}
