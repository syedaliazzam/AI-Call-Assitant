/**
 * File: apps/web/src/features/live/useCompassChat.ts
 * Purpose: Manual, in-memory Compass side-chat state and streaming requests (ADR-0180). Every action reads the
 *          state as it is now (a ref kept in step with every change), never a copy from the last render, so Send and
 *          Retry always act on the latest status. Retry replaces the failed question and reply with a new attempt,
 *          so exactly one copy of the question stays. The request body is built by core/compass/chatRequest.ts
 *          (ADR-0182: with the CV, the speakers' names and, in practice, the assistant's answers as the other side).
 *          ADR-0187: each reply's call status is kept (memory only, with when it arrived), with the early and practice
 *          flags the pill needs; refreshStatus() asks a status-only question whose reply text is never shown.
 *          ADR-0196: the Claude model picked in the chat input bar (setModel(), remembered per account) goes with
 *          every request.
 * Used by: src/features/live/LiveAnswers.tsx
 * Depends on: src/core/compass/client.ts, src/core/compass/chatRequest.ts, src/core/compass/callStatus.ts,
 *             src/core/storage/compassPrefs.ts (the model),
 *             src/core/transcript/transcript.ts, src/core/transcript/practice.ts
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md, ADR-0187
 */
'use client';

import {
  COMPASS_STATUS_QUESTION,
  type CompassChatMessage,
  type CompassChatModel,
  type CompassChatState,
  type CompassStatus,
} from '@kite/shared';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  EARLY_CALL_MS,
  EARLY_THEM_WORDS,
  isEarly,
  themSaidAtLeast,
} from '@/core/compass/callStatus';
import { buildChatRequest } from '@/core/compass/chatRequest';
import type { AssistantAnswer } from '@/core/compass/lines';
import { fetchCompassAccess, streamCompassChat } from '@/core/compass/client';
import { getCompassModel, setCompassModel } from '@/core/storage/compassPrefs';
import type { Session } from '@/core/storage/types';
import { heardOnlyUser } from '@/core/transcript/practice';
import type { Transcript } from '@/core/transcript/transcript';
import { getPlatform } from '@/platform';

/** The state before access is known: off, empty. */
const EMPTY: CompassChatState = { enabled: false, status: 'idle', messages: [], draft: '' };

/** What useCompassChat() returns. */
export interface CompassChatControls {
  /** The chat as the overlay shows it. */
  state: CompassChatState;
  /** Sends a new question (ignored while a reply streams, or when Compass is off). */
  send: (question: string) => void;
  /** Stops a reply in progress (the panel closed). */
  close: () => void;
  /** Keeps the unsent text, so it survives swapping the slot with Transcript. */
  setDraft: (draft: string) => void;
  /** Empties the chat. */
  clear: () => void;
  /** Asks the last failed question again, in place of the failed attempt. */
  retry: () => void;
  /**
   * ADR-0187: asks Compass for the call status only (the stale pill was clicked). The reply's text is never shown
   * and never joins the chat. Ignored while any reply streams or a refresh runs, or when Compass is off.
   */
  refreshStatus: () => void;
  /**
   * ADR-0196: picks the side chat's Claude model (the chat input bar's selector). It applies from the next question
   * (a reply in progress finishes on its model) and is remembered for this account.
   */
  setModel: (model: CompassChatModel) => void;
}

/**
 * ADR-0187: the status kept with the time it arrived.
 *
 * @param status The status from the reply.
 * @returns The status for the state.
 */
const stamped = (status: CompassStatus) => ({ ...status, updatedAt: Date.now() });

/**
 * Manual, in-memory Compass chat. It never starts a request until the user sends a question.
 *
 * @param input.session       The session (call details).
 * @param input.transcript    The live transcript.
 * @param input.callStartedAt When the call connected (Unix ms).
 * @param input.callId        The call's id (the provider's cache key).
 * @param input.resume        ADR-0182: the session's CV text, if any (its start is sent).
 * @param input.voiceNames    ADR-0182: the names given to the other side's voices.
 * @param input.answers       ADR-0182: the assistant's answers said on the call (practice: the other side).
 * @param input.stream        The streaming request (tests replace it).
 * @param input.access        The access check (tests replace it).
 * @returns The current chat state and user actions.
 * Called from: LiveAnswers.tsx; tests
 */
export function useCompassChat({
  session,
  transcript,
  callStartedAt,
  callId,
  resume,
  voiceNames,
  answers,
  stream = streamCompassChat,
  access = fetchCompassAccess,
}: {
  session: Session;
  transcript: Transcript;
  callStartedAt: number;
  callId: string;
  resume?: string | undefined;
  voiceNames?: Readonly<Record<string, string>> | undefined;
  answers?: readonly AssistantAnswer[] | undefined;
  stream?: typeof streamCompassChat;
  access?: typeof fetchCompassAccess;
}): CompassChatControls {
  const [inner, setInner] = useState<CompassChatState>(EMPTY);
  // ADR-0196: the side chat's Claude model, remembered per account (Opus until the user picks another).
  const [model, setModelState] = useState<CompassChatModel>(() => getCompassModel());
  const modelNow = useRef(model);
  // The state as it is now, for actions that arrive between renders (commands from the overlay window).
  const current = useRef<CompassChatState>(EMPTY);
  const abort = useRef<AbortController | null>(null);
  // ADR-0187: the status-only request in progress (a normal question cancels it).
  const statusAbort = useRef<AbortController | null>(null);
  // The values a request needs, as they are now.
  const context = useRef({
    session,
    transcript,
    callStartedAt,
    callId,
    resume,
    voiceNames,
    answers,
  });
  useEffect(() => {
    context.current = { session, transcript, callStartedAt, callId, resume, voiceNames, answers };
  }, [session, transcript, callStartedAt, callId, resume, voiceNames, answers]);

  /** Changes the state: the ref at once, React's copy for the next render. */
  const update = useCallback((change: (state: CompassChatState) => CompassChatState) => {
    current.current = change(current.current);
    setInner(current.current);
  }, []);

  useEffect(() => {
    let active = true;
    if (!session.compass?.enabled)
      return () => {
        active = false;
      };
    void access().then((result) => {
      if (!active) return;
      const on = result.allowed && result.ready;
      update((state) => ({ ...state, enabled: on }));
      // ADR-0180 (amended 8 Dec 2026): a key another app holds is shown on the overlay's Compass button.
      void getPlatform()
        .setCompassHotkey(on)
        .then((held) => {
          if (!active || !on) return;
          update((state) => ({ ...state, hotkeyTaken: held === false }));
        });
    });
    return () => {
      active = false;
      abort.current?.abort();
      statusAbort.current?.abort();
      void getPlatform().setCompassHotkey(false);
    };
  }, [session.compass?.enabled, access, update]);

  // ADR-0180 fixes (C-10): "no transcript yet" follows the live line count, not the moment the chat opened.
  const subscribe = useCallback(
    (listener: () => void) => transcript.subscribe(listener),
    [transcript],
  );
  const noTranscript = useSyncExternalStore(
    subscribe,
    () => transcript.lines().length === 0,
    () => true,
  );
  // ADR-0187: the early and practice rules. Each count stops early (60 and 4 words), and both are booleans, so a
  // new line re-renders nothing unless one flips.
  const themEnough = useSyncExternalStore(
    subscribe,
    () => themSaidAtLeast(transcript.lines(), EARLY_THEM_WORDS),
    () => false,
  );
  const heardOnly = useSyncExternalStore(
    subscribe,
    () => heardOnlyUser(transcript.lines().map((line) => ({ ...line, final: line.final ?? true }))),
    () => true,
  );
  // ADR-0187: the call counts as long enough to judge from EARLY_CALL_MS after it connected (a timer, not a tick).
  const [oldCall, setOldCall] = useState<number | null>(null);
  useEffect(() => {
    const timer = setTimeout(
      () => setOldCall(callStartedAt),
      Math.max(0, callStartedAt + EARLY_CALL_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [callStartedAt]);
  const early = isEarly(themEnough, oldCall === callStartedAt ? EARLY_CALL_MS : 0);
  // Practice as the request sees it: nobody else heard, and the assistant's answers play the other side.
  const practice = heardOnly && (answers?.length ?? 0) > 0;

  /**
   * Starts a request for a question after the given messages. The draft is left alone: the panel owns the text
   * being typed and empties it itself when it sends it (a chip or Retry keeps it).
   *
   * @param question The question (already trimmed, not empty).
   * @param before   The chat before this question.
   */
  const start = useCallback(
    (question: string, before: CompassChatMessage[]) => {
      abort.current?.abort();
      // ADR-0187: a question replaces a status refresh (its reply brings a status too).
      statusAbort.current?.abort();
      statusAbort.current = null;
      const controller = new AbortController();
      abort.current = controller;
      const now = context.current;
      const body = buildChatRequest({
        callId: now.callId,
        session: now.session,
        lines: now.transcript.lines(),
        callStartedAt: now.callStartedAt,
        history: before,
        question,
        resume: now.resume,
        voiceNames: now.voiceNames,
        answers: now.answers,
        model: modelNow.current,
      });
      update((state) => ({
        ...state,
        status: 'streaming',
        statusPending: false,
        error: undefined,
        messages: [...before, { role: 'user', text: question }, { role: 'assistant', text: '' }],
      }));
      // Only this request's reply may change the chat: a newer request or Clear makes it stale.
      const mine = () => abort.current === controller && !controller.signal.aborted;
      /**
       * Replaces the last message (this request's reply).
       *
       * @param reply The reply's new parts.
       * @returns Nothing.
       */
      const setReply = (reply: Partial<CompassChatMessage>) =>
        update((state) => ({
          ...state,
          messages: [
            ...state.messages.slice(0, -1),
            { ...state.messages[state.messages.length - 1]!, ...reply },
          ],
        }));
      void stream(
        body,
        (text) => {
          if (mine()) setReply({ text });
        },
        controller.signal,
      ).then((result) => {
        if (!mine()) return;
        abort.current = null;
        // ADR-0187: the reply's status, kept even when the reply had no words (then shown as a failure).
        const status = result.ok && result.status ? { callStatus: stamped(result.status) } : {};
        if (result.ok && result.text.trim() === '') {
          update((state) => ({ ...state, ...status, status: 'error', error: 'empty' }));
        } else if (result.ok) {
          setReply({ text: result.text, ...(result.cut ? { cut: true } : {}) });
          update((state) => ({ ...state, ...status, status: 'idle' }));
        } else {
          update((state) => ({ ...state, status: 'error', error: result.failure }));
        }
      });
    },
    [stream, update],
  );

  const send = useCallback(
    (question: string) => {
      const text = question.trim();
      const state = current.current;
      if (!text || !state.enabled || state.status === 'streaming') return;
      start(text, state.messages);
    },
    [start],
  );

  const retry = useCallback(() => {
    const state = current.current;
    if (!state.enabled || state.status === 'streaming') return;
    // The failed attempt is the last question and everything after it (its empty or partial reply).
    let at = state.messages.length - 1;
    while (at >= 0 && state.messages[at]!.role !== 'user') at -= 1;
    if (at < 0) return;
    start(state.messages[at]!.text, state.messages.slice(0, at));
  }, [start]);

  const close = useCallback(() => {
    if (current.current.status !== 'streaming') return;
    abort.current?.abort();
    abort.current = null;
    // The reply stopped: a question with no reply is taken out of the chat, so it is never sent again empty.
    update((state) => ({
      ...state,
      status: 'idle',
      messages:
        state.messages[state.messages.length - 1]?.text === ''
          ? state.messages.slice(0, -2)
          : state.messages,
    }));
  }, [update]);

  const setDraft = useCallback(
    (draft: string) => {
      if (current.current.draft !== draft) update((state) => ({ ...state, draft }));
    },
    [update],
  );

  const clear = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    update((state) => ({ ...state, status: 'idle', messages: [], draft: '', error: undefined }));
  }, [update]);

  const refreshStatus = useCallback(() => {
    const state = current.current;
    if (!state.enabled || state.status === 'streaming' || statusAbort.current) return;
    const controller = new AbortController();
    statusAbort.current = controller;
    const now = context.current;
    const body = buildChatRequest({
      callId: now.callId,
      session: now.session,
      lines: now.transcript.lines(),
      callStartedAt: now.callStartedAt,
      history: state.messages,
      question: COMPASS_STATUS_QUESTION,
      resume: now.resume,
      voiceNames: now.voiceNames,
      answers: now.answers,
      model: modelNow.current,
    });
    update((next) => ({ ...next, statusPending: true }));
    // The reply's text is never shown: only its status is used.
    void stream(body, () => undefined, controller.signal).then((result) => {
      if (statusAbort.current !== controller || controller.signal.aborted) return;
      statusAbort.current = null;
      update((next) => ({
        ...next,
        statusPending: false,
        ...(result.ok && result.status ? { callStatus: stamped(result.status) } : {}),
      }));
    });
  }, [stream, update]);

  const setModel = useCallback((next: CompassChatModel) => {
    modelNow.current = next;
    setModelState(next);
    setCompassModel(next);
  }, []);

  return {
    state: { ...inner, noTranscript, early, practice, model },
    send,
    close,
    setDraft,
    clear,
    retry,
    refreshStatus,
    setModel,
  };
}
