/**
 * File: apps/web/src/core/compass/plan.ts
 * Purpose: The plan of a session (ADR-0170, ADR-0176): what the planner is asked, and the plan made from its reply after
 *          code has checked every line of it. Every playbook goal is in the plan once, in the planner's specific words
 *          when they pass the checks; a new goal that means the same as a playbook goal goes into it; kinds and sides
 *          follow fixed rules; numbers, names, currencies and units must be in the documents or what the user typed;
 *          must-haves always stay active and at most two goals are the model's own. Without the model the plan is the
 *          playbook and the open items.
 * Used by: ./planSession.ts, ./planEdit.ts, src/features/compass/setup/*; tests
 * Depends on: ./similar.ts, @kite/shared
 * Architecture: docs/decisions/ADR-0170-compass-v2-planner-and-plan-card.md, ADR-0176
 *
 * Pure. Text is never logged.
 */
import {
  cleanGoal,
  COMPASS_LIMITS,
  defaultCompletedBy,
  defaultDoneWhen,
  doneWhenFitsKind,
  goalKindOf,
  sameGoalId,
  type CompassDocumentText,
  type CompassGoal,
  type CompassGoalKind,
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
import {
  comparable,
  keyWords,
  namesFrom,
  numbersFrom,
  similarQuestions,
  unitsFrom,
} from './similar';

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
 * Whether everything specific in some texts is in their source: numbers, names, and (ADR-0176) currencies and units.
 *
 * @param texts  The texts.
 * @param source Where they must be.
 * @returns True when they are.
 * Called from: assemblePlan(), checkedEdit()
 */
function specificsFrom(texts: readonly string[], source: string): boolean {
  return texts.every(
    (text) => numbersFrom(text, source) && namesFrom(text, source) && unitsFrom(text, source),
  );
}

/**
 * An open item of an earlier call as a goal.
 *
 * @param item The item.
 * @returns The goal.
 * Called from: assemblePlan(), carryOverAsNice(); tests
 */
export function openItemGoal(item: CompassOpenItem): CompassGoal {
  const action = item.kind === 'action';
  const title = (action ? `Done? ${item.text}` : item.text).slice(0, COMPASS_LIMITS.title).trim();
  const goal = cleanGoal(
    {
      id: item.id.replace(/[^A-Za-z0-9_-]/g, '-'),
      title,
      // ADR-0176: where an agreed action stands is settled by either side.
      kind: action ? 'agree' : item.goalKind,
      doneWhen: action
        ? `They say where this action stands: ${item.text}${item.detail ? ` (${item.detail})` : ''}`.slice(
            0,
            COMPASS_LIMITS.doneWhen,
          )
        : item.detail,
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
 * ADR-0175: adds the open items of earlier calls to a plan the user saved, as "Nice to have" only (tracked, never
 * asked about), after the plan's own goals and within the plan's limit. The user's goals stay exactly as they are:
 * before, the items went in after the first three goals and pushed the user's own past ten into "Nice to have".
 *
 * @param goals  The saved plan's goals.
 * @param memory The memory.
 * @returns The goals.
 * Called from: assemblePlan(), planSession.ts planForCall(); tests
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

/** ADR-0176: the most goals of the model's own judgment ("Suggested") a plan keeps. */
export const MAX_SUGGESTED = 2;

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
  /** ADR-0176: how many new goals were merged into a goal that means the same (counts only, for the log). */
  merged: number;
  /** ADR-0176: how many kinds or "done when" sentences were put right (counts only, for the log). */
  fixed: number;
}

/** Titles that start with something both sides settle (ADR-0176: such a goal is "agree", whatever the model said). */
const AGREE_TITLE = /^(agree|decide|settle|approve|sign off|book)\b/i;

/** Titles that start with something the user tells them (such a goal is "say", never "learn"). */
const TELL_TITLE =
  /^(state|explain|mention|present|propose|offer|reassure|tell|pitch|share|highlight)\b/i;

/** A "done when" in which only they tell something ("They confirm whether…"): information to learn. */
const THEY_TELL =
  /^(they|the (customer|client|candidate|vendor|team|group))\s+(confirm|state|say|give|name|describe|explain|tell|share)\b/i;

/** Words of something both sides settle. */
const SETTLED = /\b(agree|approv|decid|book|accept|refus|sign|commit)/i;

/**
 * The kind a new goal must have (ADR-0176): what its title says it is ("Agree the move weekend" is never a point to
 * make, "State the price" is never something to learn); something "to agree" that only they tell ("They confirm whether
 * budget can be used this quarter") is information to learn. Otherwise the model's.
 *
 * @param kind     The model's kind.
 * @param title    The title.
 * @param doneWhen Its "done when" ('' when not known).
 * @returns The kind.
 * Called from: checkedNewGoal(); tests
 */
export function kindForTitle(kind: CompassGoalKind, title: string, doneWhen = ''): CompassGoalKind {
  if (AGREE_TITLE.test(title)) return 'agree';
  if (kind === 'learn' && TELL_TITLE.test(title)) return 'say';
  if (kind === 'agree' && THEY_TELL.test(doneWhen) && !SETTLED.test(doneWhen)) return 'learn';
  return kind;
}

/**
 * How much two goals mean the same (ADR-0176): the share of the shorter title's key words the other title has. Goals
 * of different kinds never mean the same.
 *
 * @param a A goal.
 * @param b Another.
 * @returns 0 to 1.
 * Called from: sameMeaningAs()
 */
function overlap(
  a: Pick<CompassGoal, 'title' | 'kind'>,
  b: Pick<CompassGoal, 'title' | 'kind'>,
): number {
  if (a.kind !== b.kind) return 0;
  const first = keyWords(a.title);
  const second = keyWords(b.title);
  if (first.size === 0 || second.size === 0) return 0;
  const common = [...first].filter((word) => second.has(word)).length;
  return common / Math.min(first.size, second.size);
}

/**
 * The goal among some that means the same as a goal, when one does (the closest; ties go to the earlier).
 *
 * @param goal   The goal.
 * @param others The goals to compare with.
 * @returns The one it means the same as, or undefined.
 * Called from: assemblePlan(), checkedEdit(); tests
 */
export function sameMeaningAs<T extends Pick<CompassGoal, 'title' | 'kind'>>(
  goal: Pick<CompassGoal, 'title' | 'kind'>,
  others: readonly T[],
): T | undefined {
  let best: T | undefined;
  let score = 0;
  for (const other of others) {
    const value = overlap(goal, other);
    if (value >= 0.6 && value > score) {
      best = other;
      score = value;
    }
  }
  return best;
}

/**
 * ADR-0176: whether a goal's words already say what another goal's title says (at least half of its key words are there).
 *
 * @param by   The goal whose title and "done when" are read.
 * @param goal The goal whose title must be covered.
 * @returns True when covered.
 * Called from: assemblePlan(); tests
 */
export function wordsCover(
  by: Pick<CompassGoal, 'title' | 'doneWhen'>,
  goal: Pick<CompassGoal, 'title'>,
): boolean {
  // Five-letter stems: "approve", "approves" and "approval" are one word here.
  const stems = (text: string) => new Set([...keyWords(text)].map((word) => word.slice(0, 5)));
  const wanted = stems(goal.title);
  if (wanted.size === 0) return true;
  const there = stems(`${by.title} ${by.doneWhen}`);
  // Half is enough: "Approve the $30k budget move" is said by "…approves or refuses the $30,000 move".
  return [...wanted].filter((word) => there.has(word)).length / wanted.size >= 0.5;
}

/**
 * Text on one line.
 *
 * @param text The text.
 * @returns It, with spacing made single.
 * Called from: the planner's checks
 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** What the planner's checks read their sources from. */
export interface PlanSources {
  /** The documents sent. */
  documents: readonly CompassDocumentText[];
  /** What the user typed (anything specific in it may be used anywhere). */
  typed: string;
  /** Everything a specific word may come from: documents, what was typed and the playbook. */
  anySource: string;
}

/**
 * The sources of a plan's checks.
 *
 * @param input What the plan is made from.
 * @returns The sources.
 * Called from: assemblePlan(), checkedEdit()
 */
export function planSources(input: PlanInput): PlanSources {
  const documents = planDocuments(input.documents);
  const typed = [
    input.ask,
    input.company,
    input.role,
    input.description,
    input.instructions,
    ...input.memory.facts.map((fact) => `${fact.key} ${fact.value}`),
  ].join('\n');
  const playbookWords = `${input.template.goal}\n${input.template.goals
    .flatMap((goal) => [goal.title, goal.doneWhen, ...(goal.questions ?? [])])
    .join('\n')}`;
  return {
    documents,
    typed,
    anySource: `${documents.map((document) => document.text).join('\n')}\n${typed}\n${playbookWords}`,
  };
}

/**
 * A goal's ready questions as the model worded them, where nothing specific in them is unknown.
 *
 * @param questions The questions.
 * @param sources   The sources.
 * @returns Those that may be used.
 * Called from: assemblePlan(), checkedEdit()
 */
function askable(questions: readonly string[], sources: PlanSources): string[] {
  return questions
    .map(oneLine)
    .filter(
      (question) =>
        question !== '' &&
        question.length <= COMPASS_LIMITS.readyQuestion &&
        specificsFrom([question], sources.anySource),
    )
    .slice(0, COMPASS_LIMITS.questions);
}

/**
 * ADR-0176: a playbook goal in the planner's specific words. The id, kind, side, examples and place stay the
 * playbook's; the title, "done when" and questions are the planner's when they pass every check (a "done when" for the
 * wrong side keeps the playbook's own). A document's quote that really is there is kept with it.
 *
 * @param known   The playbook goal.
 * @param item    The planner's version.
 * @param sources The sources.
 * @returns The goal, and whether its "done when" had to be put right.
 * Called from: assemblePlan()
 */
function specificPlaybookGoal(
  known: CompassGoal,
  item: Pick<
    CompassPlanGoalReply,
    'title' | 'doneWhen' | 'questions' | 'source' | 'file' | 'quote'
  >,
  sources: PlanSources,
): { goal: CompassGoal; fixed: boolean } {
  const title = oneLine(item.title);
  const doneWhen = oneLine(item.doneWhen);
  const titleOk =
    title !== '' &&
    title.length <= COMPASS_LIMITS.title &&
    specificsFrom([title], sources.anySource);
  const fits = doneWhenFitsKind(known.kind, doneWhen);
  const doneOk =
    doneWhen.length >= COMPASS_LIMITS.doneWhenMin &&
    doneWhen.length <= COMPASS_LIMITS.doneWhen &&
    fits &&
    specificsFrom([doneWhen], sources.anySource);
  const questions = known.kind === 'say' ? [] : askable(item.questions, sources);
  const quoted =
    item.source === 'document' ? quoteIn(item.file, item.quote, sources.documents) : null;
  return {
    goal: {
      ...known,
      ...(titleOk ? { title } : {}),
      ...(doneOk ? { doneWhen } : {}),
      ...(questions.length > 0 ? { questions } : {}),
      // Still a playbook goal (its id counts in the habits and signals); the document's words go with it.
      source:
        quoted && (titleOk || doneOk) ? { kind: 'playbook', ...quoted } : { kind: 'playbook' },
    },
    fixed: doneWhen !== '' && !fits,
  };
}

/**
 * ADR-0176: a new goal the planner wrote (from the user's aim, a document, or its own judgment), checked: a document's
 * quote must be in it, nothing specific may be unknown, the kind follows the title, the side follows the kind, and a
 * "done when" for the wrong side is replaced by a plain one.
 *
 * @param item    The planner's goal.
 * @param sources The sources.
 * @returns The goal (id not yet unique), whether something was put right, or null when it fails.
 * Called from: assemblePlan(), checkedEdit()
 */
export function checkedNewGoal(
  item: Pick<
    CompassPlanGoalReply,
    'title' | 'doneWhen' | 'kind' | 'questions' | 'notCount' | 'source' | 'file' | 'quote'
  >,
  sources: PlanSources,
): { goal: CompassGoal; fixed: boolean } | null {
  const title = oneLine(item.title).slice(0, COMPASS_LIMITS.title).trim();
  if (title === '') return null;
  const asked = goalKindOf(item.kind);
  let doneWhen = oneLine(item.doneWhen);
  const kind = kindForTitle(asked, title, doneWhen);
  let fixed = kind !== asked;
  if (
    doneWhen.length < COMPASS_LIMITS.doneWhenMin ||
    doneWhen.length > COMPASS_LIMITS.doneWhen ||
    !doneWhenFitsKind(kind, doneWhen)
  ) {
    fixed ||= doneWhen !== '';
    doneWhen = defaultDoneWhen(kind, title);
  }
  const notCount = item.notCount.map(oneLine).filter((one) => one !== '');
  if (!specificsFrom([title, doneWhen, ...notCount], sources.anySource)) return null;
  let source: CompassGoal['source'];
  if (item.source === 'document') {
    const found = quoteIn(item.file, item.quote, sources.documents);
    // A document goal's numbers must be in its own quote (or in what the user typed).
    if (
      !found ||
      ![title, doneWhen].every((text) => numbersFrom(text, `${found.quote}\n${sources.typed}`))
    ) {
      return null;
    }
    source = { kind: 'document', ...found };
  } else {
    source = { kind: item.source === 'aim' ? 'aim' : 'suggested' };
  }
  const goal = cleanGoal(
    {
      id: `${source.kind === 'document' ? 'doc' : source.kind === 'aim' ? 'aim' : 'own'}-${slug(title)}`,
      title,
      kind,
      doneWhen,
      completedBy: defaultCompletedBy(kind),
      notCount,
      questions: kind === 'say' ? [] : askable(item.questions, sources),
      source,
    },
    0,
    source,
  );
  return goal ? { goal, fixed } : null;
}

/**
 * An id not used yet: the id itself, else with -2, -3… (ADR-0176: a goal is never dropped because its id is taken).
 *
 * @param id   The wanted id.
 * @param used The ids in use.
 * @returns The id.
 * Called from: assemblePlan(), checkedEdit()
 */
export function freeId(id: string, used: ReadonlySet<string>): string {
  if (!used.has(id)) return id;
  let number = 2;
  while (used.has(`${id}-${number}`)) number += 1;
  return `${id}-${number}`;
}

/**
 * ADR-0176: the order and the cap. Must-haves (the playbook's active goals) come first and always stay active; then the
 * goals of the user's aim, the documents' and the model's own (at most MAX_SUGGESTED, all of them kept); past ten
 * active goals the model's own go to "Nice to have" first, then the documents', then the aim's. Then "Nice to have":
 * the playbook's, earlier calls' open items, and what was moved. At most COMPASS_LIMITS.goals in all.
 *
 * @param must  The playbook's must-haves, in order.
 * @param extra The new goals, in the planner's order.
 * @param nice  The goals that start in "Nice to have", in order.
 * @returns The goals, numbered.
 * Called from: assemblePlan(); tests
 */
export function orderPlan(
  must: readonly CompassGoal[],
  extra: readonly CompassGoal[],
  nice: readonly CompassGoal[],
): CompassGoal[] {
  const rank = (goal: CompassGoal) =>
    goal.source.kind === 'aim' ? 0 : goal.source.kind === 'document' ? 1 : 2;
  const ordered = extra
    .map((goal, index) => ({ goal, index }))
    .sort((a, b) => rank(a.goal) - rank(b.goal) || a.index - b.index)
    .map((one) => one.goal);
  const room = Math.max(0, COMPASS_LIMITS.activeGoals - must.length);
  // What fits stays active in this order; the cap trims the model's own first, because they come last.
  const active = ordered.slice(0, room);
  const moved = ordered.slice(room);
  const list = [
    ...must.map((goal) => ({ ...goal, nice: false })),
    ...active.map((goal) => ({ ...goal, nice: false })),
    ...[...nice, ...moved].map((goal) => ({ ...goal, nice: true })),
  ].slice(0, COMPASS_LIMITS.goals);
  return list.map((goal, priority) => {
    const { nice: isNice, ...rest } = goal;
    return { ...rest, priority, ...(isNice ? { nice: true } : {}) };
  });
}

/**
 * The plan made from the planner's reply (or from the playbook alone), with every line checked (ADR-0170, ADR-0176):
 * - ids are read with or without brackets and quotes, every playbook goal is in the plan exactly once, and a goal whose
 *   id was already used gets a new one instead of being dropped (the 16-goal plans of 3 Dec 2026);
 * - a playbook goal keeps the planner's specific words (checked), with the playbook's id, kind, side and place;
 * - a new goal that means the same as a playbook goal (its `sameAs`, or the same key words) goes into it, and one that
 *   repeats another new goal is left out;
 * - kinds and sides follow the rules of doneWhenFitsKind() and kindForTitle(); nothing specific may be unknown, currencies
 *   and units included;
 * - must-haves always stay active; at most MAX_SUGGESTED goals of the model's own.
 *
 * @param reply The reply, or null without the model.
 * @param input What the plan is made from.
 * @returns The plan.
 * Called from: ./planSession.ts; tests
 */
export function assemblePlan(reply: CompassPlanReply | null, input: PlanInput): AssembledPlan {
  const { template, memory, habits } = input;
  const sources = planSources(input);
  let dropped = 0;
  let merged = 0;
  let fixed = 0;
  // The playbook's goals, in the playbook's words until the planner's pass the checks.
  const playbook = new Map<string, CompassGoal>(
    template.goals.map((goal) => [goal.id, { ...goal }]),
  );
  const matched = new Set<string>();
  const extra: CompassGoal[] = [];
  const openUsed = new Set<string>();
  const ids = new Set<string>(template.goals.map((goal) => goal.id));
  const playbookOf = (written: string) =>
    template.goals.find((goal) => sameGoalId(written, goal.id));

  for (const item of reply?.goals ?? []) {
    const known = playbookOf(item.fromId);
    if (known && !matched.has(known.id)) {
      matched.add(known.id);
      const result = specificPlaybookGoal(known, item, sources);
      playbook.set(known.id, result.goal);
      if (result.fixed) fixed += 1;
      continue;
    }
    const open = memory.open.find((one) => sameGoalId(item.fromId, one.id));
    if (open && !openUsed.has(open.id)) {
      openUsed.add(open.id);
      const goal = openItemGoal(open);
      extra.push({ ...goal, id: freeId(goal.id, ids) });
      ids.add(extra.at(-1)!.id);
      continue;
    }
    // A new goal, or a second goal under an id already used (it is kept as a goal of its own).
    const checked = checkedNewGoal(
      {
        ...item,
        source:
          item.source === 'playbook' || item.source === 'last-call' ? 'suggested' : item.source,
      },
      sources,
    );
    if (!checked) {
      dropped += 1;
      continue;
    }
    if (checked.fixed) fixed += 1;
    const { goal } = checked;
    const named = template.goals.find(
      // A reply from before ADR-0176 has no sameAs.
      (one) => sameGoalId(item.sameAs ?? '', one.id) && one.kind === goal.kind,
    );
    // Compared with the playbook's own titles and with the planner's specific ones ("Confirm this-quarter budget").
    const twin =
      named ??
      sameMeaningAs(
        goal,
        [...template.goals, ...playbook.values()].filter((one) => one.kind === goal.kind),
      );
    // ADR-0176: the user's own aim is never lost in a goal in general words: it merges only into a playbook goal that
    // still takes its words, or whose words already say it ("Move planning decisions" does not say "the move weekend").
    const keepAim =
      twin !== undefined &&
      goal.source.kind === 'aim' &&
      matched.has(twin.id) &&
      !wordsCover(playbook.get(twin.id)!, goal);
    if (twin && !keepAim) {
      // The playbook goal wins; when the planner left it in general words, it takes these specific ones.
      // A "Nice to have" playbook goal the user's own aim names becomes a must-have.
      if (goal.source.kind === 'aim' && playbook.get(twin.id)!.nice) {
        const { nice: _was, ...active } = playbook.get(twin.id)!;
        playbook.set(twin.id, active);
      }
      if (!matched.has(twin.id)) {
        matched.add(twin.id);
        playbook.set(
          twin.id,
          specificPlaybookGoal(
            playbook.get(twin.id)!,
            {
              ...goal,
              questions: goal.questions ?? [],
              source: goal.source.kind === 'document' ? 'document' : 'playbook',
              file: goal.source.file ?? '',
              quote: goal.source.quote ?? '',
            },
            sources,
          ).goal,
        );
      }
      merged += 1;
      continue;
    }
    if (sameMeaningAs(goal, extra)) {
      merged += 1;
      continue;
    }
    if (
      goal.source.kind === 'suggested' &&
      extra.filter((one) => one.source.kind === 'suggested').length >= MAX_SUGGESTED
    ) {
      dropped += 1;
      continue;
    }
    const id = freeId(goal.id, ids);
    ids.add(id);
    extra.push({ ...goal, id });
  }

  // Must-haves: the playbook's active goals, unless the user keeps removing one (then it starts in "Nice to have").
  const removedOften = (goal: CompassGoal) => (habits.removed[goal.id] ?? 0) >= REMOVED_OFTEN;
  const all = template.goals.map((goal) => playbook.get(goal.id)!);
  const must = all.filter((goal) => !goal.nice && !removedOften(goal));
  const lastCall = extra.filter((goal) => goal.source.kind === 'last-call');
  const newGoals = extra.filter((goal) => goal.source.kind !== 'last-call');
  const nice = [...all.filter((goal) => goal.nice || removedOften(goal)), ...lastCall];
  const ordered = orderPlan(must, newGoals, nice);

  const talkingPoints: CompassTalkingPoint[] = [];
  for (const point of reply?.talkingPoints ?? []) {
    const found = quoteIn(point.file, point.quote, sources.documents);
    const text = oneLine(point.text).slice(0, COMPASS_LIMITS.pointText);
    const when = oneLine(point.when).slice(0, COMPASS_LIMITS.pointWhen);
    if (
      !found ||
      text === '' ||
      when === '' ||
      !numbersFrom(text, found.quote) ||
      !namesFrom(text, sources.anySource) ||
      !unitsFrom(text, `${found.quote}\n${sources.typed}`)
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
  const goal = oneLine(reply?.goal ?? '').slice(0, COMPASS_LIMITS.goal);
  const everything = sources.documents.map((document) => document.text).join('\n');
  return {
    goal: goal !== '' && specificsFrom([goal], sources.anySource) ? goal : template.goal,
    // Earlier calls' open items the planner did not name join as "Nice to have" (ADR-0175).
    goals: carryOverAsNice(ordered, memory),
    talkingPoints,
    keyTerms: checkedKeyTerms(reply?.keyTerms ?? [], everything),
    dropped,
    merged,
    fixed,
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
    // ADR-0176: a new plan is a draft until the user edits it or presses "Looks good".
    state: 'draft',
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
