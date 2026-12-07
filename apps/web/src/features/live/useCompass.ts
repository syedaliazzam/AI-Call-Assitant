/**
 * File: apps/web/src/features/live/useCompass.ts
 * Purpose: Compass in a live call (ADR-0165, ADR-0166, ADR-0170, ADR-0171): starts the loop (core/compass/loop.ts) when
 *          the session uses Compass, this is the desktop app and the account may use it; gives it the confirmed plan,
 *          or the playbook at once and the drafted plan a few seconds later; publishes what the card shows; carries
 *          out the card's commands; and gives the plain-text snapshot for questions to the assistant.
 * Used by: src/features/live/LiveAnswers.tsx
 * Depends on: src/core/compass/*, src/core/storage (compass, calls, sessions), src/core/live/callTimings.ts,
 *             src/platform
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md, ADR-0170, ADR-0171
 *
 * With Compass off (or not in this session) nothing here runs: no request, no timer, no message.
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { normaliseSetup, planStateOf, type CompassSetup } from '@kite/shared';
import { compassBrief } from '@/core/compass/brief';
import { fetchCompassAccess, sendSignals, streamCompassLive } from '@/core/compass/client';
import { ensureCompassDigest } from '@/core/compass/digest';
import type { AssistantAnswer } from '@/core/compass/lines';
import { BRIEF_WAIT_MS, createCompassLoop, type CompassLoop } from '@/core/compass/loop';
import type { CompassCommand, CompassPanel } from '@/core/compass/panel';
import { hasOwnPlan, planForCall } from '@/core/compass/planSession';
import { signalsRequest } from '@/core/compass/signals';
import { callTimings } from '@/core/live/callTimings';
import { listCalls, updateCall } from '@/core/storage/calls';
import { latestCompassState, saveCompassState } from '@/core/storage/compass';
import { getSession, updateSession } from '@/core/storage/sessions';
import { pullAccountSync } from '@/core/sync/client';
import type { Session } from '@/core/storage/types';
import type { Transcript } from '@/core/transcript/transcript';
import { getPlatform } from '@/platform';

/** "Continue" is offered when the session's last call ended less than this long ago, ms. */
export const CONTINUE_WITHIN_MS = 30 * 60_000;

/** What useCompass() needs. */
export interface CompassInput {
  /** The session. */
  session: Session;
  /** The live transcript (read only). */
  transcript: Transcript;
  /** When the call connected (Unix ms). */
  callStartedAt: number;
  /** The call's record id; without one (harnesses) Compass stays off. */
  callId?: string | undefined;
  /** True while the on-device engine writes the transcript. */
  onDevice: boolean;
  /** The names given to the other side's voices. */
  voiceNames?: Readonly<Record<string, string>> | undefined;
  /** The other person's name ('' when not known). */
  themName: string;
  /** The assistant's finished answers of this call (practice). */
  answers: readonly AssistantAnswer[];
  /** True while an answer request waits for its first word. */
  answerWaiting: boolean;
  /** ADR-0180: manual side chat mode does not start the legacy live loop. */
  manualOnly?: boolean;
}

/** What useCompass() returns. */
export interface CompassControl {
  /** What the card shows, or null when Compass is not in this call. */
  panel: CompassPanel | null;
  /** True when this session uses Compass but this is not the desktop app. */
  browserOnly: boolean;
  /** The plan being edited in the call window, or null. */
  editing: CompassSetup | null;
  /**
   * Carries out a card's command.
   * @param command The command.
   */
  command: (command: CompassCommand) => void;
  /**
   * Ends editing.
   * @param setup The edited plan, or null to leave it as it was.
   */
  finishEdit: (setup: CompassSetup | null) => void;
  /** The plain-text snapshot for a question to the assistant ('' when off). */
  snapshot: () => string;
  /** The transcript hotkey was pressed: the overlay shows or hides its left side. */
  switchTab: () => void;
}

/**
 * ADR-0175: how long Connect waits for the account's newest copy of the session before reading its plan, ms. The call
 * never waits for it (Compass starts on its own).
 */
export const FRESH_SESSION_WAIT_MS = 2_500;

/**
 * ADR-0175: the session as it is now. The call page may have been opened ahead (ADR-0160) and the plan edited or
 * confirmed after that, in this window or in the browser (account sync brings it here), so the copy the page loaded
 * is not trusted for the plan: in the developer's test it had no plan, and Connect drafted a new one over the
 * confirmed plan.
 *
 * @param sessionId The session.
 * @param loaded    The copy the page loaded (used when nothing newer can be read).
 * @param wait      How long to wait for account sync, ms.
 * @returns The newest copy on this device after a pull from the account.
 * Called from: useCompass(); tests
 */
export async function freshSession(
  sessionId: string,
  loaded: Session,
  wait: number = FRESH_SESSION_WAIT_MS,
): Promise<Session> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    pullAccountSync().catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, wait);
    }),
  ]);
  clearTimeout(timer);
  const stored = await getSession(sessionId).catch(() => undefined);
  return stored ?? loaded;
}

/**
 * Keeps a plan on its session, unless the session's own changed meanwhile (edited in the browser).
 *
 * @param sessionId The session.
 * @param setup     The plan.
 * @returns When kept.
 * Called from: useCompass()
 */
async function keepPlan(sessionId: string, setup: CompassSetup): Promise<void> {
  const stored = await getSession(sessionId);
  if (!stored?.compass?.enabled) return;
  // ADR-0175, ADR-0176: a draft never replaces a plan the session has (draft, edited or locked); a locked plan is
  // replaced only by the user's own edit in the call window.
  const incoming = planStateOf(setup.plan);
  if (incoming === 'draft' && hasOwnPlan(normaliseSetup(stored.compass))) return;
  if (planStateOf(stored.compass.plan) === 'locked' && incoming === null) return;
  await updateSession(sessionId, { compass: { ...setup, docIds: stored.compass.docIds } });
}

/**
 * Compass in a live call.
 *
 * @param input See CompassInput.
 * @returns See CompassControl.
 * Called from: LiveAnswers.tsx
 */
export function useCompass(input: CompassInput): CompassControl {
  const { session, transcript, callStartedAt, callId } = input;
  const [panel, setPanel] = useState<CompassPanel | null>(null);
  const [editing, setEditing] = useState<CompassSetup | null>(null);
  const loopRef = useRef<CompassLoop | null>(null);
  // The latest inputs, read when the loop looks (it lives for the whole call).
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });
  // Whether the call started with Compass on: edits of the session apply from the next call.
  const [wanted] = useState(() => session.compass?.enabled === true);
  const [desktop] = useState(() => getPlatform().kind === 'desktop');
  const sessionId = session.id;

  useEffect(() => {
    if (input.manualOnly || !wanted || !desktop || !callId) return;
    let active = true;
    let loop: CompassLoop | null = null;
    // The edits of the plan the session's last call used: not counted again (ADR-0173).
    let counted: string | undefined;
    const editsOf = (setup: CompassSetup | undefined) => JSON.stringify(setup?.plan?.edits);
    const start = async () => {
      const access = await fetchCompassAccess();
      if (!active || !access.allowed) return;
      // ADR-0175: the plan as saved now, not as it was when the page opened.
      const opened = await freshSession(sessionId, latest.current.session);
      if (!active || !opened.compass?.enabled) return;
      const plan = await planForCall(opened);
      callTimings.noteTrace('compass', {
        plan: plan.drafting ? 'drafting' : 'own',
        goals: plan.setup.goals.length,
        active: plan.setup.goals.filter((goal) => !goal.nice).length,
      });
      const before = await latestCompassState(sessionId).catch(() => null);
      counted = editsOf(before?.setup);
      if (!active) return;
      const created = createCompassLoop({
        callId,
        sessionId,
        setup: plan.setup,
        startedAt: callStartedAt,
        transcript,
        onDevice: () => latest.current.onDevice,
        voiceNames: () => latest.current.voiceNames ?? {},
        answers: () => latest.current.answers,
        answerWaiting: () => latest.current.answerWaiting,
        brief: async (setup) => {
          // The digest is usually there already; a slow one is not waited for long.
          const digest = await Promise.race([
            ensureCompassDigest(opened),
            new Promise<string>((resolve) => setTimeout(() => resolve(''), BRIEF_WAIT_MS)),
          ]);
          const stored = opened.compassDigest ?? null;
          return compassBrief(
            digest
              ? {
                  ...opened,
                  compassDigest: {
                    fingerprint: stored?.fingerprint ?? '',
                    createdAt: stored?.createdAt ?? 0,
                    text: digest,
                  },
                }
              : opened,
            { themName: latest.current.themName, setup, known: plan.known },
          );
        },
        saveTranscript: opened.saveTranscript,
        stream: streamCompassLive,
        save: saveCompassState,
        note: (fields) => callTimings.noteTrace('compass', fields),
        onChange: () => {
          if (active && loop) setPanel(loop.panel());
        },
      });
      loop = created;
      loopRef.current = created;
      // The after-call runner writes the results for calls that used Compass (ADR-0168).
      if (access.ready) void updateCall(callId, { compass: 'waiting' }).catch(() => false);
      if (plan.drafting) created.planNotice('drafting');
      setPanel(created.panel());
      created.start();
      void offerContinue(created, sessionId, callId).catch(() => undefined);
      if (!plan.drafting) return;
      // "Plan ready, edit any time" (ADR-0170): the call never waits for it.
      const made = await plan.drafting;
      // An edit in the first seconds wins over the draft.
      if (!active || created.setup() !== plan.setup) return;
      callTimings.noteTrace('compass', {
        plan: made.failed ?? 'drafted',
        goals: made.setup.goals.length,
        points: made.setup.plan?.talkingPoints.length ?? 0,
        terms: made.setup.plan?.keyTerms.length ?? 0,
      });
      created.setPlan(made.setup, 'ready');
      void keepPlan(sessionId, made.setup).catch(() => undefined);
    };
    // Nothing in Compass may break the call: without it the call is as it is for a session without Compass.
    void start().catch(() => undefined);
    return () => {
      active = false;
      if (loop) {
        const setup = loop.setup();
        void sendSignals(signalsRequest(setup, loop.signals(editsOf(setup) !== counted)));
      }
      loop?.stop();
      loopRef.current = null;
      setPanel(null);
      setEditing(null);
    };
  }, [wanted, desktop, callId, sessionId, callStartedAt, transcript, input.manualOnly]);

  const command = useCallback(
    (next: CompassCommand) => {
      const loop = loopRef.current;
      if (!loop) return;
      if (next.action === 'skip') loop.skip();
      else if (next.action === 'choose') loop.choose(next.text ?? '');
      else if (next.action === 'tick') loop.tick(next.id ?? '');
      else if (next.action === 'untick') loop.untick(next.id ?? '');
      else if (next.action === 'plan-seen') loop.planNotice(null);
      else if (next.action === 'edit-plan') {
        loop.planNotice(null);
        setEditing(loop.setup());
      } else if (next.action === 'continue') loop.answerOffer(true);
      else if (next.action === 'continue-dismiss') loop.answerOffer(false);
      else {
        loop.setOn(next.action === 'on');
        // Turned off and left off: the call gets no Compass results.
        if (callId) {
          void updateCall(callId, {
            compass: next.action === 'on' ? 'waiting' : 'skipped',
          }).catch(() => false);
        }
        callTimings.noteTrace('compass', { switch: next.action });
      }
    },
    [callId],
  );
  const finishEdit = useCallback(
    (setup: CompassSetup | null) => {
      setEditing(null);
      if (!setup) return;
      loopRef.current?.setPlan(setup, null);
      void keepPlan(sessionId, setup).catch(() => undefined);
    },
    [sessionId],
  );
  const snapshot = useCallback(() => loopRef.current?.snapshot() ?? '', []);
  const switchTab = useCallback(() => loopRef.current?.switchTab(), []);

  return {
    panel,
    browserOnly: wanted && !desktop,
    editing,
    command,
    finishEdit,
    snapshot,
    switchTab,
  };
}

/**
 * Offers "Continue" when the session's last call ended a short while ago and Compass got somewhere in it.
 *
 * @param loop      The new call's loop.
 * @param sessionId The session.
 * @param callId    The new call.
 * @returns When decided.
 * Called from: useCompass()
 */
async function offerContinue(loop: CompassLoop, sessionId: string, callId: string): Promise<void> {
  const row = await latestCompassState(sessionId);
  if (!row || row.callId === callId || row.state.run === 0) return;
  const call = (await listCalls(sessionId)).find((one) => one.id === row.callId);
  const endedAt = call?.endedAt ?? row.updatedAt;
  if (Date.now() - endedAt < CONTINUE_WITHIN_MS) loop.offer(row.state);
}
