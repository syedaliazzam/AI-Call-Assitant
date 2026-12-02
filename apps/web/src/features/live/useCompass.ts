/**
 * File: apps/web/src/features/live/useCompass.ts
 * Purpose: Compass in a live call (ADR-0165, ADR-0166): starts the loop (core/compass/loop.ts) when the session uses
 *          Compass, this is the desktop app and the account may use it; publishes what the card shows; carries out
 *          the card's commands; and gives the plain-text snapshot for questions to the assistant.
 * Used by: src/features/live/LiveAnswers.tsx
 * Depends on: src/core/compass/*, src/core/storage (compass, calls), src/core/live/callTimings.ts, src/platform
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md
 *
 * With Compass off (or not in this session) nothing here runs: no request, no timer, no message.
 */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompassSetup } from '@kite/shared';
import { compassBrief } from '@/core/compass/brief';
import { fetchCompassAccess, streamCompassLive } from '@/core/compass/client';
import { ensureCompassDigest } from '@/core/compass/digest';
import type { AssistantAnswer } from '@/core/compass/lines';
import { BRIEF_WAIT_MS, createCompassLoop, type CompassLoop } from '@/core/compass/loop';
import type { CompassCommand, CompassPanel } from '@/core/compass/panel';
import { callTimings } from '@/core/live/callTimings';
import { listCalls, updateCall } from '@/core/storage/calls';
import { latestCompassState, saveCompassState } from '@/core/storage/compass';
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
}

/** What useCompass() returns. */
export interface CompassControl {
  /** What the card shows, or null when Compass is not in this call. */
  panel: CompassPanel | null;
  /** True when this session uses Compass but this is not the desktop app. */
  browserOnly: boolean;
  /**
   * Carries out a card's command.
   * @param command The command.
   */
  command: (command: CompassCommand) => void;
  /** The plain-text snapshot for a question to the assistant ('' when off). */
  snapshot: () => string;
  /** The transcript hotkey was pressed: the overlay switches its left tab. */
  switchTab: () => void;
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
  const loopRef = useRef<CompassLoop | null>(null);
  // The latest inputs, read when the loop looks (it lives for the whole call).
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });
  // The setup the call started with: edits apply from the next call.
  const [setup] = useState<CompassSetup | null>(() =>
    session.compass && session.compass.enabled && session.compass.goals.length > 0
      ? session.compass
      : null,
  );
  const [desktop] = useState(() => getPlatform().kind === 'desktop');
  const sessionId = session.id;

  useEffect(() => {
    if (!setup || !desktop || !callId) return;
    let active = true;
    let loop: CompassLoop | null = null;
    void fetchCompassAccess().then((access) => {
      if (!active || !access.allowed) return;
      const opened = latest.current.session;
      loop = createCompassLoop({
        callId,
        sessionId,
        setup,
        startedAt: callStartedAt,
        transcript,
        onDevice: () => latest.current.onDevice,
        voiceNames: () => latest.current.voiceNames ?? {},
        answers: () => latest.current.answers,
        answerWaiting: () => latest.current.answerWaiting,
        brief: async () => {
          // The digest is usually there already; a slow one is not waited for long.
          const digest = await Promise.race([
            ensureCompassDigest(opened),
            new Promise<string>((resolve) => setTimeout(() => resolve(''), BRIEF_WAIT_MS)),
          ]);
          const built = await compassBrief(opened, { themName: latest.current.themName });
          return digest ? { ...built, digest } : built;
        },
        saveTranscript: opened.saveTranscript,
        stream: streamCompassLive,
        save: saveCompassState,
        note: (fields) => callTimings.noteTrace('compass', fields),
        onChange: () => {
          if (active && loop) setPanel(loop.panel());
        },
      });
      loopRef.current = loop;
      // The after-call runner writes the results for calls that used Compass (ADR-0168).
      if (access.ready) void updateCall(callId, { compass: 'waiting' }).catch(() => false);
      setPanel(loop.panel());
      loop.start();
      void offerContinue(loop, sessionId, callId).catch(() => undefined);
    });
    return () => {
      active = false;
      loop?.stop();
      loopRef.current = null;
      setPanel(null);
    };
  }, [setup, desktop, callId, sessionId, callStartedAt, transcript]);

  const command = useCallback(
    (next: CompassCommand) => {
      const loop = loopRef.current;
      if (!loop) return;
      if (next.action === 'used') loop.used(next.text);
      else if (next.action === 'skip') loop.skip();
      else if (next.action === 'undo') loop.undo(next.id ?? '');
      else if (next.action === 'refresh') loop.refresh();
      else if (next.action === 'continue') loop.answerOffer(true);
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
  const snapshot = useCallback(() => loopRef.current?.snapshot() ?? '', []);
  const switchTab = useCallback(() => loopRef.current?.switchTab(), []);

  return { panel, browserOnly: setup !== null && !desktop, command, snapshot, switchTab };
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
