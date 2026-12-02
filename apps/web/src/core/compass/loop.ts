/**
 * File: apps/web/src/core/compass/loop.ts
 * Purpose: Compass's live loop for one call (ADR-0165), without React: watches the transcript (read only), asks the
 *          trigger engine when to run, streams a run, applies each part as soon as it has arrived and passed its
 *          checks, carries out the user's actions, and saves the state. It never touches the answers: it does not
 *          run while one is waiting for its first word, and nothing it does can stop the call.
 * Used by: src/features/live/useCompass.ts
 * Depends on: ./{lines,trigger,calm,validate,state,panel,brief,snapshot,client}.ts, src/core/transcript/transcript.ts
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md
 *
 * The call log gets triggers, times, token counts and outcomes, never text.
 */
import type {
  CompassAskNextReply,
  CompassBrief,
  CompassLiveRequest,
  CompassSetup,
  CompassState,
  CompassTrigger,
} from '@kite/shared';
import type { StoredCompassState } from '../storage/types';
import type { Transcript } from '../transcript/transcript';
import { stateBrief } from './brief';
import { calmState, type CalmState } from './calm';
import type { streamCompassLive } from './client';
import {
  isPractice,
  lastTurns,
  newLines,
  recheckWindow,
  settledLines,
  wireLine,
  type AssistantAnswer,
  type SettledLine,
} from './lines';
import { compassPanel, type CompassPanel, type CompassStatus } from './panel';
import { compassSnapshot } from './snapshot';
import {
  applyFacts,
  applyGoalChanges,
  ASK_MIN_SHOWN_MS,
  clearAnsweredAsk,
  continueCompassState,
  emptyCompassState,
  markAsk,
  savableState,
  showAsk,
  undoGoal,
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
  checkAskNext,
  checkPoints,
  checkWarning,
  readLiveReply,
  sentLines,
  type DropCounts,
} from './validate';

/** How often the loop looks at the call, ms. */
export const TICK_MS = 500;

/** The brief waits for the documents' digest at most this long, ms. */
export const BRIEF_WAIT_MS = 20_000;

/** What the loop needs. */
export interface CompassLoopDeps {
  /** The call. */
  callId: string;
  /** The session. */
  sessionId: string;
  /** The session's setup. */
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
  /** Builds the brief (may wait for the digest); asked once. */
  brief: () => Promise<CompassBrief>;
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
  /** What the card shows now. */
  panel(): CompassPanel;
  /** The plain-text snapshot for a question to the assistant ('' while off). */
  snapshot(): string;
  /** The state (tests). */
  state(): CompassState;
  /**
   * The question on screen was asked.
   * @param text The wording, when it was an alternative.
   */
  used(text?: string): void;
  /** The question on screen is skipped for the rest of the call. */
  skip(): void;
  /**
   * Resets a goal.
   * @param id The goal.
   */
  undo(id: string): void;
  /** Looks again now. */
  refresh(): void;
  /**
   * Turns Compass on or off for this call.
   * @param on True to turn it on.
   */
  setOn(on: boolean): void;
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
  /** The transcript hotkey was pressed (the overlay switches its left tab). */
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
  const { setup } = deps;
  let state = emptyCompassState(deps.callId, setup.goals);
  let trigger: TriggerState = emptyTrigger();
  let on = true;
  let disabled = false;
  let stopped = false;
  let brief: CompassBrief | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let abort: AbortController | null = null;
  /** The transcript changed since the last look. */
  let dirty = true;
  /** What was sent, by line id. */
  const sent = new Map<string, string>();
  /** A question waiting for the one on screen to have been shown long enough. */
  let waitingAsk: CompassAskNextReply | null = null;
  let offered: CompassState | null = null;
  let switchCount = 0;
  let minutesShown = 0;
  let calm: CalmState = { calm: false, answering: false, hold: false, closing: false };
  let practice = true;

  const minutesUsed = () => Math.max(0, Math.floor((now() - deps.startedAt) / 60_000));

  /** Looks at calm mode again. */
  const lookCalm = () => {
    calm = calmState({
      meetingType: setup.meetingType,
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
    const speaking = deps.transcript
      .lines()
      .some((line) => !line.final && line.speaker === last.speaker && line.text.trim() !== '');
    return speaking ? '' : `${last.id}:${last.text.length}`;
  };

  /**
   * Shows a checked question, or keeps it until the one on screen has been there long enough.
   *
   * @param ask The question.
   * @returns What happened, for the log.
   */
  const show = (ask: CompassAskNextReply): string => {
    const result = showAsk(state, ask, now());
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
    const checked = checkAskNext(ask, {
      goals: setup.goals,
      state,
      hold: holdAsk(),
      onDevice: deps.onDevice(),
      now: now(),
    });
    if (checked) show(checked);
  };

  /**
   * Whether calm mode keeps a new question back: while the user answers, and (in an interview) until the end.
   *
   * @returns True to keep it back.
   */
  const holdAsk = () => calm.calm && (calm.hold || !calm.closing);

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
    const fresh = newLines(lines, sent).lines;
    const recent = lastTurns(lines, fresh);
    const recheck = name.startsWith('checkpoint') ? recheckWindow(lines, startedAt) : null;
    const holdAtStart = holdAsk();
    const body: CompassLiveRequest = {
      callId: deps.callId,
      run: trigger.runs,
      trigger: name,
      brief: sessionBrief,
      state: stateBrief(state),
      recent: recent.map(wireLine),
      lines: fresh.map(wireLine),
      ...(recheck ? { recheck: recheck.map(wireLine) } : {}),
      minutesUsed: minutesUsed(),
      hold: holdAtStart,
      closing: calm.closing,
      onDevice: deps.onDevice(),
      practice,
    };
    const known = sentLines(body.recent, body.lines, body.recheck ?? []);
    const controller = new AbortController();
    abort = controller;
    const limit = setTimeout(() => controller.abort(), RUN_LIMIT_MS);
    deps.onChange();

    let firstAt: number | null = null;
    let goalsDone = false;
    let factsDone = false;
    let askDone = false;
    let changed = 0;
    let askOutcome = 'none';
    const drops: DropCounts = {};
    /**
     * Applies the parts that have arrived since the last time, in order: goals, facts, then the question.
     *
     * @param text The reply so far.
     */
    const apply = (text: string) => {
      if (stopped || !on) return;
      firstAt ??= now();
      // Drops are counted when a part is applied, once.
      const partDrops: DropCounts = {};
      const reply = readLiveReply(text, setup.goals, known, partDrops);
      let shown = false;
      if (reply.goals && !goalsDone) {
        goalsDone = true;
        const result = applyGoalChanges(state, reply.goals, now());
        state = clearAnsweredAsk(result.state, now());
        changed += result.changed;
        shown = true;
      }
      if (reply.facts && !factsDone) {
        factsDone = true;
        // Words nobody is labelled for are too unsure for a fact while the on-device engine writes.
        const facts = deps.onDevice()
          ? reply.facts.filter((fact) => {
              const line = lines.find((one) => one.id === fact.evidence.lineId);
              return line?.speaker === 'you' || line?.who !== undefined;
            })
          : reply.facts;
        state = applyFacts(state, facts, now());
        changed += facts.length;
        for (const [reason, count] of Object.entries(partDrops)) {
          drops[reason] = (drops[reason] ?? 0) + count;
        }
        shown = true;
      }
      if ('askNext' in reply.rest && !askDone) {
        askDone = true;
        lookCalm();
        const ask = checkAskNext(
          reply.rest.askNext,
          {
            goals: setup.goals,
            state,
            hold: holdAtStart || holdAsk(),
            onDevice: deps.onDevice(),
            now: now(),
          },
          drops,
        );
        if (ask) {
          askOutcome = show(ask);
          if (askOutcome !== 'same') changed += 1;
          shown = true;
        } else if (reply.rest.askNext) askOutcome = 'dropped';
      }
      if (shown) deps.onChange();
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
    const { rest, whole } = readLiveReply(text, setup.goals, known);
    const usable = end.ok && whole;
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
        ...(typeof rest.summary === 'string' && rest.summary.trim() !== ''
          ? { summary: rest.summary.trim().slice(0, 1_400) }
          : {}),
      };
      for (const line of fresh) sent.set(line.id, line.text);
    }
    if (!end.ok && (end.code === 'disabled' || end.code === 'limit')) disabled = true;
    // Parts that passed their checks stay, also when the reply broke off.
    trigger = ended(trigger, usable || disabled, now());
    if (usable || changed > 0) save();
    deps.note({
      trigger: name,
      run: body.run,
      lines: body.lines.length,
      ms: now() - startedAt,
      firstMs: firstAt === null ? null : firstAt - startedAt,
      ...(end.ok
        ? {
            input: end.usage.input_tokens,
            cached: end.usage.cache_read_input_tokens,
            output: end.usage.output_tokens,
          }
        : { code: end.code }),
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
      drops: Object.entries(drops)
        .map(([reason, count]) => `${reason}:${count}`)
        .join(','),
      paused: trigger.pausedUntil !== null,
    });
    deps.onChange();
    // A turn that ended meanwhile gets its run at once.
    dirty = true;
    tick();
  };

  /** Looks at the call and starts a run when one is due. */
  const tick = () => {
    if (stopped) return;
    const before = `${calm.answering}:${minutesShown}`;
    lookCalm();
    minutesShown = minutesUsed();
    showWaiting();
    const wasAsk = state.askNext;
    state = clearAnsweredAsk(state, now());
    if (before !== `${calm.answering}:${minutesShown}` || wasAsk !== state.askNext) deps.onChange();
    if (!on || disabled || !brief) return;
    // Nothing new and nothing waiting: the lines are not read again.
    if (!dirty && !trigger.action && !setup.plannedMinutes && !trigger.followUp) return;
    const lines = settled();
    const input = {
      now: now(),
      startedAt: deps.startedAt,
      plannedMinutes: setup.plannedMinutes,
      newWords: newLines(lines, sent).words,
      endedTurn: endedTurn(lines),
      answerWaiting: deps.answerWaiting(),
    };
    // Unsettled words, or words still too few, keep the loop looking.
    dirty = input.newWords > 0 || deps.transcript.lines().some((line) => !line.final);
    const decision = nextRun(trigger, input);
    trigger = decision.state;
    if (decision.run) void run(decision.run, lines);
  };

  /**
   * After a user action: save, show, and look again at once.
   *
   * @param action What kind.
   */
  const acted = (action: 'user-action' | 'refresh') => {
    trigger = userActed(trigger, action);
    save();
    deps.onChange();
    tick();
  };

  const unsubscribe = { current: null as (() => void) | null };

  const status = (): CompassStatus => {
    if (disabled) return 'disabled';
    if (!on) return 'off';
    if (trigger.running) return 'thinking';
    return trigger.pausedUntil !== null && now() < trigger.pausedUntil ? 'paused' : 'listening';
  };

  return {
    start() {
      if (stopped || timer) return;
      unsubscribe.current = deps.transcript.subscribe(() => {
        dirty = true;
      });
      timer = setInterval(tick, TICK_MS);
      void deps
        .brief()
        .then((value) => {
          brief = value;
          tick();
        })
        .catch(() => undefined);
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
    panel: () =>
      compassPanel(setup, state, {
        status: status(),
        minutesUsed: minutesUsed(),
        calm,
        canContinue: offered !== null,
        practice,
        switchCount,
      }),
    snapshot: () => (on && !disabled ? compassSnapshot(setup, state, minutesUsed()) : ''),
    state: () => state,
    used(text) {
      const next = markAsk(state, 'used', now(), text);
      if (next === state) return;
      state = next;
      acted('user-action');
    },
    skip() {
      const next = markAsk(state, 'skipped', now());
      if (next === state) return;
      state = next;
      acted('user-action');
    },
    undo(id) {
      const goal = setup.goals.find((one) => one.id === id);
      if (!goal) return;
      state = undoGoal(state, id, goal.kind, now());
      acted('user-action');
    },
    refresh() {
      if (!disabled) acted('refresh');
    },
    setOn(next) {
      if (on === next) return;
      on = next;
      if (!on) {
        abort?.abort();
        waitingAsk = null;
      }
      dirty = true;
      deps.onChange();
    },
    offer(previous) {
      offered = previous;
      deps.onChange();
    },
    answerOffer(accept) {
      const previous = offered;
      offered = null;
      if (accept && previous) {
        // What this call has already shown wins over what is carried on.
        const base = continueCompassState(previous, deps.callId, setup.goals);
        const own = state;
        const goals = applyGoalChanges(
          base,
          own.goals
            .filter((goal) => goal.status !== 'missing')
            .map((goal) => ({
              id: goal.id,
              status: goal.status,
              correction: false,
              evidence: goal.evidence,
              note: goal.note ?? '',
            })),
          now(),
        ).state;
        state = {
          ...goals,
          run: own.run,
          lastLineId: own.lastLineId,
          facts: [
            ...goals.facts.filter(
              (fact) => !own.facts.some((one) => one.key.toLowerCase() === fact.key.toLowerCase()),
            ),
            ...own.facts,
          ],
          askNext: own.askNext,
          warning: own.warning,
          summary: own.summary || goals.summary,
          log: [...goals.log, ...own.log],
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
