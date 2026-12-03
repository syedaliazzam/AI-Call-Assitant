/**
 * File: apps/web/src/core/compass/state.ts
 * Purpose: The rules of Compass's running state (ADR-0165, ADR-0171): goals move forward, and back only on an explicit
 *          correction; a manual tick or untick locks a goal for two minutes; an asked question is marked used; Skip
 *          hides it for the rest of the call; a newer fact replaces the one of the same name; a goal found in the
 *          call joins the active ten; a person's news is added to the list (tracker mode).
 * Used by: ./loop.ts, ./panel.ts, ./ask.ts, ./afterCall.ts
 * Depends on: @kite/shared
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md, ADR-0171
 *
 * Pure: each function returns a new state (or the same one when nothing changed). Text is never logged.
 */
import {
  activeGoals,
  COMPASS_LIMITS,
  defaultDoneWhen,
  type CompassAskNextReply,
  type CompassDiscovery,
  type CompassFactChange,
  type CompassGoal,
  type CompassGoalChange,
  type CompassGoalStatus,
  type CompassLogStatus,
  type CompassPerson,
  type CompassPersonChange,
  type CompassSayReply,
  type CompassState,
} from '@kite/shared';

/** How long a manual tick or untick locks a goal, ms. */
export const UNDO_LOCK_MS = 2 * 60_000;

/** How long a suggestion stays at least, unless it is acted on, ms. */
export const ASK_MIN_SHOWN_MS = 10_000;

/** The statuses in order. */
const RANK: Readonly<Record<CompassGoalStatus, number>> = { missing: 0, partial: 1, achieved: 2 };

/**
 * The state at the start of a call.
 *
 * @param callId The call.
 * @param goals  The setup's goals.
 * @returns The state.
 * Called from: features/live/useCompass.ts; tests
 */
export function emptyCompassState(callId: string, goals: readonly CompassGoal[]): CompassState {
  return {
    callId,
    run: 0,
    lastLineId: '',
    minutesUsed: 0,
    goals: goals.map((goal) => ({ id: goal.id, status: 'missing', evidence: [] })),
    facts: [],
    pointsNotMade: [...goals]
      .filter((goal) => goal.kind === 'say')
      .sort((a, b) => a.priority - b.priority)
      .map((goal) => goal.id),
    askNext: null,
    warning: null,
    summary: '',
    log: [],
    added: [],
    demoted: [],
    say: null,
    people: [],
  };
}

/**
 * Every goal of the call now: the plan's and those found in the call, with the ones moved to "Nice to have".
 *
 * @param goals The plan's goals.
 * @param state The state.
 * @returns The goals, in order.
 * Called from: ./loop.ts, ./panel.ts, ./snapshot.ts, ./afterCall.ts; tests
 */
export function callGoals(
  goals: readonly CompassGoal[],
  state: Pick<CompassState, 'added' | 'demoted'>,
): CompassGoal[] {
  const demoted = new Set(state.demoted ?? []);
  return [...goals, ...(state.added ?? [])]
    .map((goal) => (demoted.has(goal.id) ? { ...goal, nice: true } : goal))
    .sort((a, b) => Number(a.nice ?? false) - Number(b.nice ?? false) || a.priority - b.priority);
}

/**
 * The state after the plan changed during the call: goals that are gone lose their progress, new ones start at
 * missing, the rest keep theirs.
 *
 * @param state The state.
 * @param goals The plan's goals now.
 * @returns The new state.
 * Called from: ./loop.ts (setPlan); tests
 */
export function withPlanGoals(state: CompassState, goals: readonly CompassGoal[]): CompassState {
  const known = new Set([...goals, ...state.added].map((goal) => goal.id));
  const before = new Map(state.goals.map((goal) => [goal.id, goal]));
  return {
    ...state,
    goals: [...goals, ...state.added].map(
      (goal) => before.get(goal.id) ?? { id: goal.id, status: 'missing', evidence: [] },
    ),
    pointsNotMade: [
      ...state.pointsNotMade.filter((id) => known.has(id)),
      ...goals
        .filter(
          (goal) =>
            goal.kind === 'say' &&
            !state.pointsNotMade.includes(goal.id) &&
            before.get(goal.id)?.status !== 'achieved',
        )
        .map((goal) => goal.id),
    ],
    demoted: state.demoted.filter((id) => known.has(id)),
    askNext: state.askNext && known.has(state.askNext.goalId) ? state.askNext : null,
  };
}

/**
 * "Continue": an earlier call's state, moved to a new call (goals that no longer exist are dropped, new ones added).
 *
 * @param previous The earlier state.
 * @param callId   The new call.
 * @param goals    The setup's goals now.
 * @returns The state.
 * Called from: features/live/useCompass.ts; tests
 */
export function continueCompassState(
  previous: CompassState,
  callId: string,
  goals: readonly CompassGoal[],
): CompassState {
  const added = (previous.added ?? []).filter(
    (goal) => !goals.some((other) => other.id === goal.id),
  );
  const empty = emptyCompassState(callId, [...goals, ...added]);
  return {
    ...empty,
    run: previous.run,
    added,
    demoted: previous.demoted ?? [],
    people: previous.people ?? [],
    // Line ids start again in a new call, so the earlier quotes keep their words but no line.
    goals: empty.goals.map((goal) => {
      const before = previous.goals.find((one) => one.id === goal.id);
      return before
        ? {
            id: goal.id,
            status: before.status,
            evidence: before.evidence.map((one) => ({ ...one, lineId: '' })),
            ...(before.note ? { note: before.note } : {}),
            ...(before.answer ? { answer: before.answer } : {}),
          }
        : goal;
    }),
    facts: previous.facts.map((fact) => ({
      ...fact,
      evidence: { ...fact.evidence, lineId: '' },
    })),
    pointsNotMade: empty.pointsNotMade.filter(
      (id) => previous.goals.find((goal) => goal.id === id)?.status !== 'achieved',
    ),
    summary: previous.summary,
    log: previous.log,
  };
}

/**
 * Applies goal changes. Forward freely; back only with a correction; a locked goal does not move.
 *
 * @param state   The state.
 * @param changes The checked changes.
 * @param now     The clock (Unix ms).
 * @returns The new state, and how many goals changed.
 * Called from: features/live/useCompass.ts; tests
 */
export function applyGoalChanges(
  state: CompassState,
  changes: readonly CompassGoalChange[],
  now: number,
): { state: CompassState; changed: number } {
  let changed = 0;
  const goals = state.goals.map((goal) => {
    const change = changes.find((one) => one.id === goal.id);
    if (!change) return goal;
    if (goal.lockedUntil !== undefined && goal.lockedUntil > now) return goal;
    const forward = RANK[change.status] > RANK[goal.status];
    const back = RANK[change.status] < RANK[goal.status];
    if (back && !change.correction) return goal;
    if (!forward && !back) {
      // The same status: newer evidence, note or answer only.
      const note = change.note || goal.note;
      const answer = change.answer || goal.answer;
      if (note === goal.note && answer === goal.answer) return goal;
      return {
        ...goal,
        ...(note ? { note } : {}),
        ...(answer ? { answer } : {}),
        evidence: change.evidence,
      };
    }
    changed += 1;
    return {
      id: goal.id,
      status: change.status,
      evidence: change.evidence,
      ...(change.note ? { note: change.note } : {}),
      ...(change.answer ? { answer: change.answer } : {}),
    };
  });
  const same = goals.every((goal, index) => goal === state.goals[index]);
  if (same) return { state, changed: 0 };
  const achieved = new Set(
    goals.filter((goal) => goal.status === 'achieved').map((goal) => goal.id),
  );
  return {
    state: {
      ...state,
      goals,
      pointsNotMade: state.pointsNotMade.filter((id) => !achieved.has(id)),
    },
    changed,
  };
}

/**
 * Adds facts: a newer one replaces the one of the same name, and the oldest go over the cap.
 *
 * @param state The state.
 * @param facts The checked facts.
 * @param now   The clock (Unix ms).
 * @returns The new state.
 * Called from: features/live/useCompass.ts; tests
 */
export function applyFacts(
  state: CompassState,
  facts: readonly CompassFactChange[],
  now: number,
): CompassState {
  if (facts.length === 0) return state;
  const key = (text: string) => text.trim().toLowerCase();
  const list = [...state.facts];
  for (const fact of facts) {
    const at = list.findIndex((one) => key(one.key) === key(fact.key));
    if (at >= 0) list.splice(at, 1);
    list.push({ ...fact, updatedAt: now });
  }
  return { ...state, facts: list.slice(-COMPASS_LIMITS.facts) };
}

/**
 * Adds a line to the suggestion log (the newest kept). A question has one line: its status is raised.
 *
 * @param state  The state.
 * @param text   The question.
 * @param goalId Its goal.
 * @param status What happened to it.
 * @param now    The clock (Unix ms).
 * @returns The log.
 * Called from: showAsk(), markAsk()
 */
function logged(
  state: CompassState,
  text: string,
  goalId: string,
  status: CompassLogStatus,
  now: number,
): CompassState['log'] {
  const others = state.log.filter((entry) => entry.text !== text);
  return [...others, { text, goalId, status, at: now }].slice(-COMPASS_LIMITS.log);
}

/** What happened to a question that may be shown (ADR-0176: 'reworded', the same goal in other words). */
export type ShowAskOutcome = 'shown' | 'same' | 'early' | 'reworded';

/**
 * Shows a question, unless the one on screen has been there less than ASK_MIN_SHOWN_MS (then it waits: 'early').
 *
 * @param state The state.
 * @param ask   The checked question.
 * @param now   The clock (Unix ms).
 * @returns The new state and what happened.
 * Called from: features/live/useCompass.ts; tests
 */
export function showAsk(
  state: CompassState,
  ask: CompassAskNextReply,
  now: number,
): { state: CompassState; outcome: ShowAskOutcome } {
  const current = state.askNext;
  if (current && current.text === ask.text) return { state, outcome: 'same' };
  if (current && now - current.shownAt < ASK_MIN_SHOWN_MS) return { state, outcome: 'early' };
  // ADR-0176: the same goal in other words: the text changes in place; it is not a new question in the log.
  if (current && current.goalId === ask.goalId) {
    return {
      state: {
        ...state,
        askNext: {
          ...current,
          text: ask.text,
          why: ask.why || current.why,
          alternatives: ask.alternatives,
        },
      },
      outcome: 'reworded',
    };
  }
  return {
    state: {
      ...state,
      askNext: {
        text: ask.text,
        goalId: ask.goalId,
        why: ask.why,
        alternatives: ask.alternatives,
        shownAt: now,
      },
      log: logged(state, ask.text, ask.goalId, 'shown', now),
    },
    outcome: 'shown',
  };
}

/**
 * Takes the question off the screen once its goal is achieved (after it was shown long enough to be read).
 *
 * @param state The state.
 * @param now   The clock (Unix ms).
 * @returns The new state.
 * Called from: features/live/useCompass.ts; tests
 */
export function clearAnsweredAsk(state: CompassState, now: number): CompassState {
  const ask = state.askNext;
  if (!ask || now - ask.shownAt < ASK_MIN_SHOWN_MS) return state;
  const goal = state.goals.find((one) => one.id === ask.goalId);
  return goal?.status === 'achieved' ? { ...state, askNext: null } : state;
}

/**
 * Asked or skipped: the question leaves the screen and its line in the log says which.
 *
 * @param state  The state.
 * @param status 'used' or 'skipped'.
 * @param now    The clock (Unix ms).
 * @param text   The question asked, when it was one of the alternatives.
 * @returns The new state (the same when there is no question).
 * Called from: ./loop.ts; tests
 */
export function markAsk(
  state: CompassState,
  status: 'used' | 'skipped',
  now: number,
  text?: string,
): CompassState {
  const ask = state.askNext;
  if (!ask) return state;
  const other = ask.alternatives.find((one) => one.text === text?.trim());
  if (other && status === 'used') {
    return {
      ...state,
      log: logged(state, other.text, other.goalId, 'used', now),
      askNext: { ...ask, alternatives: ask.alternatives.filter((one) => one !== other) },
    };
  }
  return { ...state, log: logged(state, ask.text, ask.goalId, status, now), askNext: null };
}

/**
 * Takes the question off the screen without judging it: the talk moved on (ADR-0171). Its log line stays 'shown', so
 * it may come back later.
 *
 * @param state The state.
 * @param now   The clock (Unix ms).
 * @returns The new state.
 * Called from: ./loop.ts; tests
 */
export function rotateAsk(state: CompassState, now: number): CompassState {
  const ask = state.askNext;
  if (!ask) return state;
  return { ...state, log: logged(state, ask.text, ask.goalId, 'shown', now), askNext: null };
}

/**
 * Untick: the goal starts again and nothing automatic changes it for UNDO_LOCK_MS.
 *
 * @param state The state.
 * @param id    The goal.
 * @param kind  The goal's kind ('say' goals come back as points not made).
 * @param now   The clock (Unix ms).
 * @returns The new state (the same for an unknown goal).
 * Called from: ./loop.ts; tests
 */
export function untickGoal(
  state: CompassState,
  id: string,
  kind: CompassGoal['kind'],
  now: number,
): CompassState {
  if (!state.goals.some((goal) => goal.id === id)) return state;
  return {
    ...state,
    goals: state.goals.map((goal) =>
      goal.id === id
        ? {
            id,
            status: 'missing',
            evidence: [],
            manual: true,
            lockedUntil: now + UNDO_LOCK_MS,
          }
        : goal,
    ),
    pointsNotMade:
      kind === 'say' && !state.pointsNotMade.includes(id)
        ? [...state.pointsNotMade, id]
        : state.pointsNotMade,
  };
}

/**
 * Tick by hand: the goal is done, and nothing automatic changes it for UNDO_LOCK_MS.
 *
 * @param state The state.
 * @param id    The goal.
 * @param now   The clock (Unix ms).
 * @returns The new state (the same for an unknown goal).
 * Called from: ./loop.ts; tests
 */
export function tickGoal(state: CompassState, id: string, now: number): CompassState {
  if (!state.goals.some((goal) => goal.id === id)) return state;
  return {
    ...state,
    goals: state.goals.map((goal) =>
      goal.id === id
        ? { ...goal, status: 'achieved', manual: true, lockedUntil: now + UNDO_LOCK_MS }
        : goal,
    ),
    pointsNotMade: state.pointsNotMade.filter((one) => one !== id),
  };
}

/**
 * Adds a goal found in the call, marked new, near the top. Over the active ten, the least important open goal moves to
 * "Nice to have".
 *
 * @param state     The state.
 * @param goals     The plan's goals.
 * @param discovery The checked discovery.
 * @param now       The clock (Unix ms; part of the new id).
 * @returns The new state (the same once the call's limit is reached).
 * Called from: ./loop.ts; tests
 */
export function addDiscovery(
  state: CompassState,
  goals: readonly CompassGoal[],
  discovery: CompassDiscovery,
  now: number,
): CompassState {
  if (state.added.length >= COMPASS_LIMITS.discovered) return state;
  const all = callGoals(goals, state);
  const active = activeGoals(all);
  // After the first three: important, but the plan's most important goals stay first.
  const after = active[Math.min(2, active.length - 1)];
  const id = `new-${now.toString(36)}-${state.added.length}`;
  const goal: CompassGoal = {
    id,
    title: discovery.title,
    kind: 'learn',
    doneWhen:
      discovery.doneWhen.length >= COMPASS_LIMITS.doneWhenMin
        ? discovery.doneWhen
        : defaultDoneWhen('learn', discovery.title),
    completedBy: 'them',
    ...(discovery.question ? { questions: [discovery.question] } : {}),
    source: { kind: 'suggested' },
    priority: (after?.priority ?? 0) + 0.5,
    isNew: true,
  };
  const status = new Map(state.goals.map((one) => [one.id, one.status]));
  const lowest =
    active.length >= COMPASS_LIMITS.activeGoals
      ? [...active].reverse().find((one) => status.get(one.id) !== 'achieved')
      : undefined;
  return {
    ...state,
    added: [...state.added, goal],
    demoted: lowest ? [...state.demoted, lowest.id] : state.demoted,
    goals: [...state.goals, { id, status: 'missing', evidence: [] }],
    askNext: lowest && state.askNext?.goalId === lowest.id ? null : state.askNext,
  };
}

/**
 * Shows a talking point (one at a time).
 *
 * @param state The state.
 * @param say   The checked talking point.
 * @param now   The clock (Unix ms).
 * @returns The new state.
 * Called from: ./loop.ts; tests
 */
export function showSay(state: CompassState, say: CompassSayReply, now: number): CompassState {
  if (state.say?.pointId === say.pointId) return state;
  return { ...state, say: { pointId: say.pointId, evidence: say.evidence, shownAt: now } };
}

/**
 * Adds people's news (tracker mode): an update stays given, a newer blocker replaces the older one, and an action
 * like a known one fills in its owner or date.
 *
 * @param state   The state.
 * @param changes The checked news.
 * @returns The new state.
 * Called from: ./loop.ts; tests
 */
export function applyPeople(
  state: CompassState,
  changes: readonly CompassPersonChange[],
): CompassState {
  if (changes.length === 0) return state;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const people = state.people.map((person) => ({ ...person, actions: [...person.actions] }));
  for (const change of changes) {
    let person: CompassPerson | undefined = people.find((one) => same(one.name, change.name));
    if (!person) {
      if (people.length >= COMPASS_LIMITS.people) continue;
      person = { name: change.name, update: false, blocker: '', actions: [] };
      people.push(person);
    }
    person.update ||= change.update;
    if (change.blocker) person.blocker = change.blocker;
    for (const action of change.actions) {
      const at = person.actions.findIndex((one) => same(one.text, action.text));
      const before = person.actions[at];
      if (before) {
        person.actions[at] = {
          ...action,
          owner: action.owner || before.owner,
          due: action.due || before.due,
        };
      } else if (person.actions.length < COMPASS_LIMITS.actions) person.actions.push(action);
    }
  }
  return { ...state, people };
}

/**
 * The state as it may be saved: without the spoken words when the session does not save its transcript.
 *
 * @param state          The state.
 * @param saveTranscript Whether the session saves its transcript.
 * @returns The state to save.
 * Called from: features/live/useCompass.ts; tests
 */
export function savableState(state: CompassState, saveTranscript: boolean): CompassState {
  if (saveTranscript) return state;
  const bare = { quote: '' };
  return {
    ...state,
    goals: state.goals.map((goal) => ({
      ...goal,
      evidence: goal.evidence.map((one) => ({ ...one, ...bare })),
    })),
    facts: state.facts.map((fact) => ({ ...fact, evidence: { ...fact.evidence, ...bare } })),
    say: state.say ? { ...state.say, evidence: { ...state.say.evidence, ...bare } } : null,
    people: state.people.map((person) => ({
      ...person,
      actions: person.actions.map((action) => ({
        ...action,
        evidence: { ...action.evidence, ...bare },
      })),
    })),
  };
}

/**
 * How many active goals are achieved, of how many.
 *
 * @param state The state.
 * @param goals Every goal of the call (callGoals()).
 * @returns The counts.
 * Called from: ./panel.ts; tests
 */
export function goalProgress(
  state: Pick<CompassState, 'goals'>,
  goals: readonly CompassGoal[],
): { done: number; total: number } {
  const active = new Set(activeGoals(goals).map((goal) => goal.id));
  const counted = state.goals.filter((goal) => active.has(goal.id));
  return {
    done: counted.filter((goal) => goal.status === 'achieved').length,
    total: counted.length,
  };
}
