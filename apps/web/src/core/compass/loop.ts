/**
 * File: apps/web/src/core/compass/loop.ts
 * Purpose: Compass's live loop for one call (ADR-0165, ADR-0171), without React: watches the transcript (read only),
 *          asks the trigger engine when to run, streams a run, applies each part as soon as it has arrived and passed
 *          its checks, keeps a next question on screen, notices when the user asked it or the talk moved on, keeps
 *          the card still while the user speaks, carries out the user's actions, and saves the state. It never touches
 *          the answers: it does not run while one is waiting for its first word, and nothing it does can stop the call.
 * Used by: src/features/live/useCompass.ts
 * Depends on: ./{lines,trigger,calm,validate,state,ask,stages,similar,panel,brief,snapshot,signals,client}.ts,
 *             src/core/transcript/transcript.ts
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md, ADR-0171, ADR-0175
 *
 * ADR-0175: every run stays small and a failure never makes the next one bigger: the newest few lines only, older
 * ones folded into the summary, a failed run's lines folded too; a run is given up after RUN_LIMIT_MS and the next one
 * is smaller.
 *
 * The call log gets triggers, times, token counts, tokens per second and outcomes, never text.
 */
import {
  activeGoals,
  COMPASS_LIMITS,
  CHARS_PER_TOKEN,
  type CompassAskNextReply,
  type CompassAskOption,
  type CompassBrief,
  type CompassGoal,
  type CompassLiveRequest,
  type CompassSetup,
  type CompassSignal,
  type CompassState,
  type CompassTrigger,
} from '@kite/shared';
import type { StoredCompassState } from '../storage/types';
import type { Transcript } from '../transcript/transcript';
import {
  nextQuestion,
  OFF_TOPIC_TURNS,
  offTopicTurns,
  pickTargets,
  shortOfTime,
  whyLine,
} from './ask';
import { stateBrief } from './brief';
import { calmState, isUserSpeaking, type CalmState } from './calm';
import type { streamCompassLive } from './client';
import {
  foldLines,
  isPractice,
  lastTurns,
  LIVE_SEND_LINES,
  newLines,
  RECENT_SEND_LINES,
  recheckWindow,
  SETTLE_ON_DEVICE_MS,
  settledLines,
  SMALL_SEND_LINES,
  summaryWithFold,
  wireLine,
  type AssistantAnswer,
  type SettledLine,
} from './lines';
import {
  compassPanel,
  type CompassPanel,
  type CompassPlanNotice,
  type CompassStatus,
} from './panel';
import { callSignals, type SignalCounts } from './signals';
import { asksAboutGoal, asksSame } from './similar';
import { compassSnapshot } from './snapshot';
import { isWrapUp, nearEnd, stageNow, WRAP_UP_MS } from './stages';
import {
  addDiscovery,
  applyFacts,
  applyGoalChanges,
  applyPeople,
  ASK_MIN_SHOWN_MS,
  callGoals,
  clearAnsweredAsk,
  continueCompassState,
  emptyCompassState,
  markAsk,
  rotateAsk,
  savableState,
  showAsk,
  showSay,
  tickGoal,
  untickGoal,
  withPlanGoals,
} from './state';
import {
  emptyTrigger,
  ended,
  nextRun,
  RUN_LIMIT_MS,
  started,
  userActed,
  type TriggerState,
} from './trigger';
import {
  askDropReason,
  checkAskNext,
  checkAskUsed,
  checkDiscovery,
  checkPeople,
  checkPoints,
  checkSay,
  checkWarning,
  readLiveReply,
  sentLines,
  type AskContext,
  type DropCounts,
} from './validate';

/** How often the loop looks at the call, ms. */
export const TICK_MS = 500;

/** The brief waits for the documents' digest at most this long, ms. */
export const BRIEF_WAIT_MS = 20_000;

/** A talking point stays on screen this long, ms. */
export const SAY_SHOWN_MS = 90_000;

/** The same talking point may come back after this long, ms. */
export const SAY_AGAIN_MS = 4 * 60_000;

/** "Plan ready" goes by itself after this long, ms. */
export const PLAN_NOTICE_MS = 2 * 60_000;

/** Wrap-up cues do not count in the first minutes ("thanks for your time today" opens calls too). */
const CUES_FROM_MINUTE = 3;

/** ADR-0175: a run that took longer than this (or failed) makes the next one smaller, ms. */
export const SHRINK_AFTER_MS = 5_000;

/** ADR-0176: a question about the goal on screen counts as asking it within this long after it was shown, ms. */
export const ASKED_WITHIN_MS = 60_000;

/** What the loop needs. */
export interface CompassLoopDeps {
  /** The call. */
  callId: string;
  /** The session. */
  sessionId: string;
  /** The plan the call starts with. */
  setup: CompassSetup;
  /** When the call connected (Unix ms). */
  startedAt: number;
  /** The transcript (read only). */
  transcript: Pick<Transcript, 'lines' | 'subscribe'>;
  /** True while the on-device engine writes the transcript. */
  onDevice: () => boolean;
  /** The names given to the other side's voices. */
  voiceNames: () => Readonly<Record<string, string>>;
  /** The assistant's finished answers (used in practice only). */
  answers: () => readonly AssistantAnswer[];
  /** True while an answer request waits for its first word. */
  answerWaiting: () => boolean;
  /**
   * Builds the brief (may wait for the digest); asked once per plan.
   * @param setup The plan in force.
   */
  brief: (setup: CompassSetup) => Promise<CompassBrief>;
  /** Whether the session saves its transcript (quotes are kept only then). */
  saveTranscript: boolean;
  /** Streams a run. */
  stream: typeof streamCompassLive;
  /** Saves the state. */
  save: (row: StoredCompassState) => Promise<void>;
  /**
   * Writes one line to the call log (no text).
   * @param fields Codes and numbers.
   */
  note: (fields: Record<string, string | number | boolean | null>) => void;
  /** Told after every change to show. */
  onChange: () => void;
  /** The clock (Unix ms). */
  now?: () => number;
}

/** A running loop. */
export interface CompassLoop {
  /** Starts watching. */
  start(): void;
  /** Stops for good (the call ended). */
  stop(): void;
  /** What the card shows now (kept still while the user speaks). */
  panel(): CompassPanel;
  /** The plain-text snapshot for a question to the assistant ('' while off). */
  snapshot(): string;
  /** The state (tests). */
  state(): CompassState;
  /** The plan in force. */
  setup(): CompassSetup;
  /**
   * What happened to the goals and suggestions, for the learning signals.
   * @param edited Whether the plan's edits count.
   */
  signals(edited?: boolean): CompassSignal[];
  /** The question on screen is skipped for the rest of the call. */
  skip(): void;
  /**
   * Shows another of the question's alternatives.
   * @param text The alternative.
   */
  choose(text: string): void;
  /**
   * Ticks a goal by hand.
   * @param id The goal.
   */
  tick(id: string): void;
  /**
   * Unticks a goal by hand (and locks it for two minutes).
   * @param id The goal.
   */
  untick(id: string): void;
  /**
   * Turns Compass on or off for this call.
   * @param on True to turn it on.
   */
  setOn(on: boolean): void;
  /**
   * Puts another plan in force (drafted in the first seconds, or edited).
   * @param setup  The plan.
   * @param notice What to say about it.
   */
  setPlan(setup: CompassSetup, notice: CompassPlanNotice): void;
  /**
   * Says where the plan stands ("drafting", nothing).
   * @param notice What to say.
   */
  planNotice(notice: CompassPlanNotice): void;
  /**
   * Offers to carry on from the session's last call.
   * @param previous That call's state.
   */
  offer(previous: CompassState): void;
  /**
   * Answers the offer.
   * @param accept True to carry on.
   */
  answerOffer(accept: boolean): void;
  /** The transcript hotkey was pressed (the overlay shows or hides its left side). */
  switchTab(): void;
}

/**
 * Creates the loop of one call.
 *
 * @param deps See CompassLoopDeps.
 * @returns The loop (not started).
 * Called from: features/live/useCompass.ts; tests
 */
export function createCompassLoop(deps: CompassLoopDeps): CompassLoop {
  const now = deps.now ?? (() => Date.now());
  let setup = deps.setup;
  let state = emptyCompassState(deps.callId, setup.goals);
  let trigger: TriggerState = emptyTrigger();
  let on = true;
  let disabled = false;
  let stopped = false;
  let brief: CompassBrief | null = null;
  let briefFor: CompassSetup | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let abort: AbortController | null = null;
  /** The transcript changed since the last look. */
  let dirty = true;
  /** What was sent, by line id. */
  const sent = new Map<string, string>();
  /** The user's lines already compared with the question on screen. */
  const compared = new Set<string>();
  /** Lines already looked at for a wrap-up cue. */
  const cued = new Set<string>();
  /** When each talking point was last shown. */
  const said = new Map<string, number>();
  /** A question waiting for the one on screen to have been shown long enough. */
  let waitingAsk: CompassAskNextReply | null = null;
  let offered: CompassState | null = null;
  let switchCount = 0;
  let answersSeen = 0;
  let wrapUpAt: number | null = null;
  let notice: CompassPlanNotice = null;
  let noticeAt = 0;
  let calm: CalmState = { calm: false, answering: false, hold: false, closing: false };
  let practice = true;
  /** The card as last built, and whether a user action since then must show at once. */
  let shown: CompassPanel | null = null;
  let mustShow = true;
  let wasSpeaking = false;
  const counts: SignalCounts = new Map();
  /** ADR-0175: lines not sent one by one (older new lines, a failed run's lines), as a short note for the summary. */
  let fold = '';
  /** ADR-0175: the last run was slow or failed: the next one sends fewer lines. */
  let shrink = false;
  /**
   * ADR-0175: the question on screen (its shownAt) already looked at once it had been shown long enough to move on
   * from. Before, that look only happened while some lines were unsent, which a failed run no longer leaves.
   */
  let dueLooked = -1;

  const minutesUsed = () => Math.max(0, Math.floor((now() - deps.startedAt) / 60_000));
  const goals = (): CompassGoal[] => callGoals(setup.goals, state);
  const goalOf = (id: string) => goals().find((goal) => goal.id === id);
  const wrappingUp = () => wrapUpAt !== null && now() - wrapUpAt < WRAP_UP_MS;
  const stage = () =>
    stageNow(setup.playbook?.stages ?? [], minutesUsed(), setup.plannedMinutes, wrappingUp());
  // ADR-0176: also closing when the open must-haves need more time than is left.
  const closing = () =>
    wrappingUp() ||
    calm.closing ||
    stage()?.id === 'closing' ||
    nearEnd(minutesUsed(), setup.plannedMinutes) ||
    shortOfTime(
      activeGoals(goals()).filter(
        (goal) => state.goals.find((one) => one.id === goal.id)?.status !== 'achieved',
      ).length,
      minutesUsed(),
      setup.plannedMinutes,
    );
  const speaking = () => isUserSpeaking(deps.transcript.lines(), now());

  /**
   * Counts something for the learning signals.
   *
   * @param goalId The goal.
   * @param kind   What happened.
   */
  const count = (goalId: string, kind: CompassSignal['kind']) => {
    const key = `${goalId}|${kind}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };

  /** Looks at calm mode again. */
  const lookCalm = () => {
    calm = calmState({
      mode: setup.playbook?.mode ?? 'lead',
      lines: deps.transcript.lines(),
      now: now(),
      startedAt: deps.startedAt,
      plannedMinutes: setup.plannedMinutes,
    });
  };

  /**
   * Keeps the state on this device (never blocks, never throws).
   */
  const save = (): void => {
    void deps
      .save({
        callId: deps.callId,
        sessionId: deps.sessionId,
        state: savableState(state, deps.saveTranscript),
        setup,
        practice,
        updatedAt: now(),
      })
      .catch(() => undefined);
  };

  /**
   * The call's settled lines.
   *
   * @returns The lines, oldest first.
   */
  const settled = (): SettledLine[] => {
    const lines = deps.transcript.lines();
    practice = isPractice(lines);
    return settledLines(lines, {
      now: now(),
      startedAt: deps.startedAt,
      onDevice: deps.onDevice(),
      voiceNames: deps.voiceNames(),
      // In practice the assistant's answers stand in for the other side.
      ...(practice ? { answers: deps.answers() } : {}),
    });
  };

  /**
   * The newest ended turn's key: its last settled line, unless that speaker is still speaking.
   *
   * @param lines The settled lines.
   * @returns The key, or ''.
   */
  const endedTurn = (lines: readonly SettledLine[]): string => {
    const last = lines.at(-1);
    if (!last) return '';
    const still = deps.transcript
      .lines()
      .some((line) => !line.final && line.speaker === last.speaker && line.text.trim() !== '');
    return still ? '' : `${last.id}:${last.text.length}`;
  };

  /**
   * Whether calm mode keeps a new question back: while the user answers, and (in an interview) until the end.
   *
   * @returns True to keep it back.
   */
  const holdAsk = () => calm.calm && (calm.hold || !(calm.closing || wrappingUp()));

  /**
   * What a question is checked against now.
   *
   * @param hold True to keep new questions back.
   * @returns See AskContext.
   */
  const askContext = (hold: boolean): AskContext => ({
    goals: goals(),
    state,
    hold,
    onDevice: deps.onDevice(),
    now: now(),
  });

  /**
   * The question with its why line (the model's, else the code's).
   *
   * @param ask The question.
   * @returns The same question, with a why line.
   */
  const withWhy = <T extends CompassAskOption>(ask: T): T => {
    if (ask.why) return ask;
    const goal = goalOf(ask.goalId);
    const at = state.goals.find((one) => one.id === ask.goalId);
    return goal ? { ...ask, why: whyLine(goal, at, stage()) } : ask;
  };

  /**
   * Shows a checked question, or keeps it until the one on screen has been there long enough.
   *
   * @param ask The question.
   * @returns What happened, for the log.
   */
  const show = (ask: CompassAskNextReply): string => {
    const result = showAsk(
      state,
      { ...withWhy(ask), alternatives: ask.alternatives.map(withWhy) },
      now(),
    );
    state = result.state;
    waitingAsk = result.outcome === 'early' ? ask : null;
    return result.outcome;
  };

  /** The question that waited is shown, if it still may be. */
  const showWaiting = () => {
    const ask = waitingAsk;
    if (!ask || (state.askNext && now() - state.askNext.shownAt < ASK_MIN_SHOWN_MS)) return;
    waitingAsk = null;
    lookCalm();
    const checked = checkAskNext(ask, askContext(holdAsk()));
    if (checked) show(checked);
  };

  /**
   * The next best question from the goals themselves.
   *
   * @param not  Not this one.
   * @param rest The goal that just left the screen unasked (it rests).
   * @returns The question, or null.
   */
  const ownQuestion = (not?: string, rest?: string): CompassAskOption | null =>
    targets(not, rest)[0] ?? null;

  /**
   * ADR-0176: the goals to ask about now, best first, one question each (code chooses; the model only words them);
   * when none is open, the neutral last question of nextQuestion().
   *
   * @param not  Not this one.
   * @param rest The goal that just left the screen unasked (it rests).
   * @returns The questions.
   */
  const targets = (not?: string, rest?: string): CompassAskOption[] => {
    const input = {
      goals: goals(),
      state,
      stage: stage(),
      closing: closing(),
      closingGoalIds: setup.playbook?.closingGoalIds ?? [],
      questionsOnly: calm.calm,
      tracker: setup.playbook?.mode === 'tracker',
      not,
    };
    const picked = pickTargets({
      ...input,
      lines: deps.transcript.lines().length > 0 ? settled() : [],
      now: now(),
      ...(rest ? { rest } : {}),
    });
    if (picked.length > 0) return picked;
    const last = nextQuestion(input);
    return last ? [last] : [];
  };

  /** Never an empty card: while goals are open and calm mode does not hold, there is a next question. */
  const ensureAsk = () => {
    if (!on || disabled || stopped || state.askNext || holdAsk()) return;
    const next = ownQuestion();
    if (next) show({ ...next, confidence: 1, alternatives: [] });
  };

  /**
   * The question on screen leaves; the first of its alternatives that may be shown takes its place, else the next best
   * from the goals.
   *
   * @param alternatives Its alternatives.
   * @param not          Its text.
   * @param resting      Its goal (it rests a while before it is asked about again).
   */
  const replaceAsk = (alternatives: readonly CompassAskOption[], not: string, resting?: string) => {
    const context = askContext(holdAsk());
    const passing = alternatives.filter((one) => askDropReason(one, context) === null);
    const [first, ...rest] = passing;
    const next = first ?? (holdAsk() ? null : ownQuestion(not, resting));
    if (next) show({ ...next, confidence: 1, alternatives: rest });
  };

  /**
   * The user asked the question on screen (or one of its alternatives).
   *
   * @param text The alternative asked, when it was one.
   * @returns True when something was marked.
   */
  const markUsed = (text?: string): boolean => {
    const ask = state.askNext;
    if (!ask) return false;
    const other =
      text === undefined ? undefined : ask.alternatives.find((one) => one.text === text);
    const before = state;
    state = markAsk(state, 'used', now(), text);
    if (state === before) return false;
    count(other?.goalId ?? ask.goalId, 'used');
    if (!state.askNext) replaceAsk(ask.alternatives, ask.text, ask.goalId);
    return true;
  };

  /**
   * Follows the conversation in code: the user asked the question on screen, the talk moved on, somebody wraps up, a
   * talking point was used.
   *
   * @param lines The settled lines.
   */
  const follow = (lines: readonly SettledLine[]) => {
    const early = minutesUsed() < Math.min(CUES_FROM_MINUTE, (setup.plannedMinutes ?? 60) * 0.25);
    for (const line of lines) {
      const key = `${line.id}:${line.text.length}`;
      if (!cued.has(key)) {
        cued.add(key);
        if (!early && isWrapUp(line.text, setup.playbook?.wrapUpCues ?? [])) wrapUpAt = now();
      }
      if (line.speaker !== 'you' || compared.has(key)) continue;
      compared.add(key);
      const ask = state.askNext;
      if (ask && line.tEnd >= ask.shownAt) {
        const isPoint = (option: CompassAskOption) => goalOf(option.goalId)?.kind === 'say';
        const goal = goalOf(ask.goalId);
        // ADR-0176: asked in any words: a question about the goal on screen, soon after it was shown.
        const aboutGoal =
          goal !== undefined &&
          line.tEnd - ask.shownAt <= ASKED_WITHIN_MS &&
          asksAboutGoal(line.text, goal);
        if (asksSame(line.text, ask.text, isPoint(ask)) || aboutGoal) markUsed();
        else {
          const other = ask.alternatives.find((one) => asksSame(line.text, one.text, isPoint(one)));
          if (other) markUsed(other.text);
        }
      }
      const point = state.say
        ? setup.plan?.talkingPoints.find((one) => one.id === state.say!.pointId)
        : undefined;
      if (point && asksSame(line.text, point.text, true)) state = { ...state, say: null };
    }
    const ask = state.askNext;
    const title = ask ? (goalOf(ask.goalId)?.title ?? '') : '';
    if (
      ask &&
      now() - ask.shownAt >= ASK_MIN_SHOWN_MS &&
      !speaking() &&
      offTopicTurns(lines, { text: ask.text, title, shownAt: ask.shownAt }) >= OFF_TOPIC_TURNS
    ) {
      const before = state;
      state = rotateAsk(state, now());
      replaceAsk(ask.alternatives, ask.text, ask.goalId);
      // Nothing better to show: it stays.
      if (!state.askNext) state = before;
      else deps.note({ ask: 'rotated' });
    }
  };

  /**
   * One run.
   *
   * @param name  Why it runs.
   * @param lines The settled lines.
   */
  const run = async (name: CompassTrigger, lines: readonly SettledLine[]): Promise<void> => {
    const sessionBrief = brief;
    if (!sessionBrief) return;
    const startedAt = now();
    trigger = started(trigger, { now: startedAt, endedTurn: endedTurn(lines) });
    lookCalm();
    // ADR-0175: the newest few new lines only; older ones go into the summary's note and are never sent whole.
    const small = shrink;
    const picked = newLines(lines, sent, small ? SMALL_SEND_LINES : LIVE_SEND_LINES);
    const fresh = picked.lines;
    const recent = lastTurns(lines, fresh, small ? 2 : RECENT_SEND_LINES);
    // The last turns go whole (for continuity); only the older lines before them become the note.
    const folded = picked.older.filter((line) => !recent.some((one) => one.id === line.id));
    fold = foldLines(fold, folded);
    for (const line of picked.older) sent.set(line.id, line.text);
    const recheck = name.startsWith('checkpoint') ? recheckWindow(lines, startedAt) : null;
    const holdAtStart = holdAsk();
    const askAtStart = state.askNext;
    // ADR-0176: code chooses what to ask about; the model words it (none while calm mode holds questions back).
    const asks = holdAtStart ? [] : targets();
    const best = asks[0];
    const target = best
      ? {
          goalId: best.goalId,
          question: best.text.slice(0, COMPASS_LIMITS.question),
          others: asks
            .filter((one) => one.goalId !== best.goalId)
            .filter(
              (one, index, all) => all.findIndex((other) => other.goalId === one.goalId) === index,
            )
            .slice(0, 2)
            .map((one) => ({
              goalId: one.goalId,
              question: one.text.slice(0, COMPASS_LIMITS.question),
            })),
        }
      : undefined;
    const sentState = stateBrief(state);
    const body: CompassLiveRequest = {
      callId: deps.callId,
      run: trigger.runs,
      trigger: name,
      brief: sessionBrief,
      state: { ...sentState, summary: summaryWithFold(sentState.summary, fold) },
      recent: recent.map(wireLine),
      lines: fresh.map(wireLine),
      ...(recheck ? { recheck: recheck.map(wireLine) } : {}),
      minutesUsed: minutesUsed(),
      hold: holdAtStart,
      closing: closing(),
      stage: stage()?.id ?? 'discovery',
      onDevice: deps.onDevice(),
      practice,
      ...(target ? { target } : {}),
    };
    const known = sentLines(body.recent, body.lines, body.recheck ?? []);
    const controller = new AbortController();
    abort = controller;
    // ADR-0175: a run that passes RUN_LIMIT_MS is given up; what it applied stays, and the next one is smaller.
    let timedOut = false;
    const limit = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, RUN_LIMIT_MS);
    deps.onChange();

    let firstAt: number | null = null;
    const done = new Set<string>();
    let changed = 0;
    let askOutcome = 'none';
    const drops: DropCounts = {};
    /**
     * Applies the parts that have arrived since the last time, in order.
     *
     * @param text The reply so far.
     */
    const apply = (text: string) => {
      if (stopped || !on) return;
      firstAt ??= now();
      // Drops are counted when a part is applied, once.
      const partDrops: DropCounts = {};
      const all = goals();
      const reply = readLiveReply(text, all, known, partDrops);
      let any = false;
      /**
       * Whether a part is here for the first time.
       *
       * @param part  Its name.
       * @param there True once it has arrived.
       * @returns True to apply it now.
       */
      const first = (part: string, there: boolean) => {
        if (!there || done.has(part)) return false;
        done.add(part);
        any = true;
        return true;
      };
      if (first('goals', reply.goals !== undefined)) {
        const onScreen = state.askNext;
        const before = onScreen
          ? state.goals.find((goal) => goal.id === onScreen.goalId)?.status
          : undefined;
        const result = applyGoalChanges(state, reply.goals!, now());
        state = clearAnsweredAsk(result.state, now());
        changed += result.changed;
        // ADR-0176: they started answering the question on screen: it was asked (its goal rests, the next one comes).
        const after = onScreen
          ? state.goals.find((goal) => goal.id === onScreen.goalId)?.status
          : undefined;
        if (
          onScreen &&
          state.askNext?.goalId === onScreen.goalId &&
          before === 'missing' &&
          after === 'partial'
        ) {
          markUsed();
        }
      }
      if (first('facts', reply.facts !== undefined)) {
        // Words nobody is labelled for are too unsure for a fact while the on-device engine writes.
        const facts = deps.onDevice()
          ? reply.facts!.filter((fact) => {
              const line = lines.find((one) => one.id === fact.evidence.lineId);
              return line?.speaker === 'you' || line?.who !== undefined;
            })
          : reply.facts!;
        state = applyFacts(state, facts, now());
        changed += facts.length;
        for (const [reason, number] of Object.entries(partDrops)) {
          drops[reason] = (drops[reason] ?? 0) + number;
        }
      }
      if (first('discovered', 'discovered' in reply.rest)) {
        const found = checkDiscovery(reply.rest.discovered, all, known, drops);
        if (found) {
          const before = state;
          state = addDiscovery(state, setup.goals, found, now());
          if (state !== before) changed += 1;
        }
      }
      if (first('askUsed', 'askUsed' in reply.rest)) {
        const used = checkAskUsed(reply.rest.askUsed, known);
        const line = used ? lines.find((one) => one.id === used.lineId) : undefined;
        if (
          line &&
          askAtStart &&
          state.askNext?.text === askAtStart.text &&
          line.tEnd >= askAtStart.shownAt &&
          markUsed()
        ) {
          changed += 1;
        }
      }
      if (first('askNext', 'askNext' in reply.rest)) {
        lookCalm();
        const ask = checkAskNext(reply.rest.askNext, askContext(holdAtStart || holdAsk()), drops);
        if (ask) {
          askOutcome = show(ask);
          if (askOutcome !== 'same') changed += 1;
        } else if (reply.rest.askNext) askOutcome = 'dropped';
        // Dropped or none: what is on screen stays, or the goals' own next question takes its place.
        ensureAsk();
      }
      if (first('say', 'say' in reply.rest)) {
        const say = checkSay(reply.rest.say, setup.plan?.talkingPoints ?? [], known, drops);
        if (say && now() - (said.get(say.pointId) ?? -Infinity) >= SAY_AGAIN_MS) {
          said.set(say.pointId, now());
          state = showSay(state, say, now());
          changed += 1;
        }
      }
      if (first('people', 'people' in reply.rest) && setup.playbook?.mode === 'tracker') {
        const people = checkPeople(reply.rest.people, known, drops);
        state = applyPeople(state, people);
        changed += people.length;
      }
      if (any) deps.onChange();
    };

    const texts: string[] = [];
    const end = await deps
      .stream(
        body,
        (text) => {
          texts[0] = text;
          apply(text);
        },
        controller.signal,
      )
      .catch(() => ({ ok: false as const, code: 'retry_later' as const }));
    clearTimeout(limit);
    if (abort === controller) abort = null;
    if (stopped) return;
    const text = texts[0] ?? '';
    apply(text);
    const { rest, whole } = readLiveReply(text, goals(), known);
    const usable = end.ok && whole;
    const newSummary = usable && typeof rest.summary === 'string' && rest.summary.trim() !== '';
    if (usable && on) {
      state = {
        ...state,
        run: state.run + 1,
        lastLineId: lines.at(-1)?.id ?? state.lastLineId,
        minutesUsed: minutesUsed(),
        ...('pointsNotMade' in rest
          ? { pointsNotMade: checkPoints(rest.pointsNotMade, setup.goals, state) }
          : {}),
        warning: checkWarning(rest.warning),
        ...(newSummary ? { summary: (rest.summary as string).trim().slice(0, 1_400) } : {}),
      };
    }
    // ADR-0175: the run's lines count as read either way. Before, a failed run's lines were sent again with the next
    // run's, so each failure made the next run bigger (1, 10, 14, 27, 29 lines in the developer's test, all timing
    // out). A run without a usable reply keeps only a short note of them, for the summary.
    for (const line of fresh) sent.set(line.id, line.text);
    if (!usable) fold = foldLines(fold, fresh);
    else if (newSummary) fold = '';
    const ms = now() - startedAt;
    shrink = !end.ok || timedOut || ms >= SHRINK_AFTER_MS;
    if (!end.ok && (end.code === 'disabled' || end.code === 'limit')) disabled = true;
    // Parts that passed their checks stay, also when the reply broke off. ADR-0175: a reply that arrived but broke off
    // (cut at its output limit) is no failure of the provider: it does not count towards a pause.
    trigger = ended(trigger, end.ok || disabled, now());
    if (usable || changed > 0) save();
    const assistant = body.lines.filter((line) => line.id.startsWith('a:')).length;
    // ADR-0175: output tokens per second while the reply streamed (from its first piece to its end). A run that did not
    // finish has no usage: its tokens are estimated from the characters received.
    const output = end.ok ? end.usage.output_tokens : Math.round(text.length / CHARS_PER_TOKEN);
    const streamMs = firstAt === null ? 0 : now() - firstAt;
    deps.note({
      trigger: name,
      run: body.run,
      lines: body.lines.length,
      // How many of them were the other side's, and how many the assistant's answers standing in for it (practice).
      them: body.lines.filter((line) => line.speaker === 'them').length - assistant,
      assistant,
      // ADR-0175: the lines of the last turns sent again, the older new lines folded, and whether the run was small.
      recent: body.recent.length,
      folded: folded.length,
      small,
      ms,
      firstMs: firstAt === null ? null : firstAt - startedAt,
      tps: streamMs > 0 && output > 0 ? Math.round((output * 10_000) / streamMs) / 10 : null,
      ...(end.ok
        ? {
            input: end.usage.input_tokens,
            cached: end.usage.cache_read_input_tokens,
            output,
          }
        : { code: timedOut ? 'too_slow' : end.code, estOutput: output }),
      outcome: !end.ok
        ? 'failed'
        : !whole
          ? 'bad-json'
          : changed > 0
            ? 'applied'
            : rest.silent === true
              ? 'silent'
              : 'nothing',
      ask: askOutcome,
      open: activeGoals(goals()).length,
      empty: state.askNext === null,
      drops: Object.entries(drops)
        .map(([reason, number]) => `${reason}:${number}`)
        .join(','),
      paused: trigger.pausedUntil !== null,
    });
    ensureAsk();
    deps.onChange();
    // A turn that ended meanwhile gets its run at once.
    dirty = true;
    tick();
  };

  /** Asks for the brief of the plan in force. */
  const loadBrief = () => {
    const wanted = setup;
    briefFor = wanted;
    void deps
      .brief(wanted)
      .then((value) => {
        // A newer plan came meanwhile: its own brief counts.
        if (briefFor !== wanted || stopped) return;
        brief = value;
        tick();
      })
      .catch(() => undefined);
  };

  /**
   * What the card shows depends on these besides the state: a change is shown.
   *
   * @returns The parts as one text.
   */
  const signature = () =>
    `${calm.answering}:${minutesUsed()}:${wrappingUp()}:${stage()?.id ?? ''}:${notice ?? ''}:${status()}`;
  let lastSignature = '';

  /** Looks at the call and starts a run when one is due. */
  const tick = () => {
    if (stopped) return;
    const before = state;
    lookCalm();
    if (notice === 'ready' && now() - noticeAt >= PLAN_NOTICE_MS) notice = null;
    if (state.say && now() - state.say.shownAt >= SAY_SHOWN_MS) state = { ...state, say: null };
    if (on && !disabled) {
      showWaiting();
      state = clearAnsweredAsk(state, now());
    }
    // In practice a finished answer of the assistant is something new to read, though the transcript did not change.
    const answers = deps.answers().length;
    if (answers !== answersSeen) {
      answersSeen = answers;
      dirty = true;
    }
    const due =
      state.askNext !== null &&
      now() - state.askNext.shownAt >= ASK_MIN_SHOWN_MS &&
      dueLooked !== state.askNext.shownAt;
    if (due) dueLooked = state.askNext!.shownAt;
    const busy = dirty || due || trigger.action !== null || trigger.followUp;
    const lines = busy || setup.plannedMinutes ? settled() : null;
    if (lines && on && !disabled) follow(lines);
    ensureAsk();
    const speakingNow = speaking();
    const next = signature();
    if (before !== state || next !== lastSignature || wasSpeaking !== speakingNow) {
      lastSignature = next;
      wasSpeaking = speakingNow;
      deps.onChange();
    }
    if (!on || disabled || !brief || !lines) return;
    const input = {
      now: now(),
      startedAt: deps.startedAt,
      plannedMinutes: setup.plannedMinutes,
      newWords: newLines(lines, sent).words,
      endedTurn: endedTurn(lines),
      answerWaiting: deps.answerWaiting(),
    };
    // Unsettled words (a finished line settles a moment later), or words still too few, keep the loop looking.
    dirty =
      input.newWords > 0 ||
      deps.transcript
        .lines()
        .some((line) => !line.final || now() - line.tEnd < SETTLE_ON_DEVICE_MS + TICK_MS);
    const decision = nextRun(trigger, input);
    trigger = decision.state;
    if (decision.run) void run(decision.run, lines);
  };

  /** After a user action: save, show at once, and look again. */
  const acted = () => {
    trigger = userActed(trigger, 'user-action');
    mustShow = true;
    ensureAsk();
    save();
    deps.onChange();
    tick();
  };

  const unsubscribe = { current: null as (() => void) | null };

  /**
   * Where Compass stands.
   *
   * @returns See CompassStatus.
   */
  function status(): CompassStatus {
    if (disabled) return 'disabled';
    if (!on) return 'off';
    if (trigger.running) return 'thinking';
    return trigger.pausedUntil !== null && now() < trigger.pausedUntil ? 'paused' : 'listening';
  }

  return {
    start() {
      if (stopped || timer) return;
      unsubscribe.current = deps.transcript.subscribe(() => {
        dirty = true;
      });
      timer = setInterval(tick, TICK_MS);
      loadBrief();
      tick();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      unsubscribe.current?.();
      abort?.abort();
      if (state.run > 0 || state.log.length > 0) save();
    },
    panel() {
      // Quiet while the user speaks, for every kind of meeting: the card never changes during their turn.
      if (shown && !mustShow && on && !disabled && speaking()) {
        // The hotkey's count is not part of what is read: it must arrive at once.
        return shown.switchCount === switchCount ? shown : (shown = { ...shown, switchCount });
      }
      mustShow = false;
      shown = compassPanel(setup, state, {
        status: status(),
        minutesUsed: minutesUsed(),
        calm,
        stage: stage(),
        wrappingUp: wrappingUp(),
        plan: notice,
        canContinue: offered !== null,
        practice,
        switchCount,
        closing: closing(),
      });
      return shown;
    },
    snapshot: () =>
      on && !disabled ? compassSnapshot(setup, state, minutesUsed(), stage()?.title ?? '') : '',
    state: () => state,
    setup: () => setup,
    signals: (edited = true) => callSignals(setup, state, counts, edited),
    skip() {
      const ask = state.askNext;
      const next = markAsk(state, 'skipped', now());
      if (!ask || next === state) return;
      state = next;
      waitingAsk = null;
      count(ask.goalId, 'skip');
      replaceAsk(ask.alternatives, ask.text, ask.goalId);
      acted();
    },
    choose(text) {
      const ask = state.askNext;
      const other = ask?.alternatives.find((one) => one.text === text);
      if (!ask || !other) return;
      const rest = ask.alternatives.filter((one) => one !== other);
      state = rotateAsk(state, now());
      show({
        ...other,
        confidence: 1,
        alternatives: [...rest, { text: ask.text, goalId: ask.goalId, why: ask.why }],
      });
      mustShow = true;
      save();
      deps.onChange();
    },
    tick(id) {
      const next = tickGoal(state, id, now());
      if (next === state) return;
      state = next;
      count(id, 'tick');
      if (state.askNext?.goalId === id) state = { ...state, askNext: null };
      acted();
    },
    untick(id) {
      const goal = goalOf(id);
      if (!goal) return;
      state = untickGoal(state, id, goal.kind, now());
      count(id, 'untick');
      acted();
    },
    setOn(next) {
      if (on === next) return;
      on = next;
      if (!on) {
        abort?.abort();
        waitingAsk = null;
      }
      dirty = true;
      mustShow = true;
      ensureAsk();
      deps.onChange();
    },
    setPlan(next, say) {
      setup = next;
      state = withPlanGoals(state, next.goals);
      waitingAsk = null;
      notice = say;
      noticeAt = now();
      mustShow = true;
      ensureAsk();
      loadBrief();
      save();
      deps.onChange();
    },
    planNotice(say) {
      notice = say;
      noticeAt = now();
      mustShow = true;
      deps.onChange();
    },
    offer(previous) {
      offered = previous;
      deps.onChange();
    },
    answerOffer(accept) {
      const previous = offered;
      offered = null;
      mustShow = true;
      if (accept && previous) {
        // What this call has already shown wins over what is carried on.
        const base = continueCompassState(previous, deps.callId, setup.goals);
        const own = state;
        const carried = applyGoalChanges(
          base,
          own.goals
            .filter((goal) => goal.status !== 'missing')
            .map((goal) => ({
              id: goal.id,
              status: goal.status,
              correction: false,
              evidence: goal.evidence,
              note: goal.note ?? '',
              answer: goal.answer ?? '',
            })),
          now(),
        ).state;
        state = {
          ...carried,
          run: own.run,
          lastLineId: own.lastLineId,
          facts: [
            ...carried.facts.filter(
              (fact) => !own.facts.some((one) => one.key.toLowerCase() === fact.key.toLowerCase()),
            ),
            ...own.facts,
          ],
          askNext: own.askNext,
          warning: own.warning,
          summary: own.summary || carried.summary,
          log: [...carried.log, ...own.log],
        };
        save();
      }
      deps.onChange();
    },
    switchTab() {
      switchCount += 1;
      deps.onChange();
    },
  };
}
