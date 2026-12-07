/**
 * File: apps/web/src/features/live/useCompassChat.ts
 * Purpose: Manual, in-memory Compass side-chat state and streaming requests (ADR-0180).
 * Used by: src/features/live/LiveAnswers.tsx
 * Depends on: src/core/compass/client.ts, src/core/transcript/transcript.ts
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md
 */
'use client';

import type { CompassChatMessage, CompassChatState, CompassLine, MeetingType } from '@kite/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchCompassAccess, streamCompassChat } from '@/core/compass/client';
import type { Session } from '@/core/storage/types';
import type { Transcript } from '@/core/transcript/transcript';
import { getPlatform } from '@/platform';

const EMPTY: CompassChatState = { enabled: false, status: 'idle', messages: [], draft: '' };

function meetingType(session: Session): MeetingType {
  return (
    session.compass?.meetingType ??
    (session.type === 'interview' ? 'interview-candidate' : 'general')
  );
}

/**
 * Manual, in-memory Compass chat. It never starts a request until the user sends a question.
 * @returns The current chat state and user actions.
 * Called from: LiveAnswers.tsx
 */
export function useCompassChat({
  session,
  transcript,
  callStartedAt,
  callId,
}: {
  session: Session;
  transcript: Transcript;
  callStartedAt: number;
  callId: string;
}): {
  state: CompassChatState;
  send: (question: string) => void;
  close: () => void;
  setDraft: (draft: string) => void;
  clear: () => void;
  retry: () => void;
} {
  const [state, setState] = useState<CompassChatState>(EMPTY);
  const abort = useRef<AbortController | null>(null);
  const lastQuestion = useRef('');

  useEffect(() => {
    let active = true;
    if (!session.compass?.enabled)
      return () => {
        active = false;
      };
    void fetchCompassAccess().then((access) => {
      if (active)
        setState((current) => ({
          ...current,
          enabled: access.allowed && access.ready,
          noTranscript: transcript.lines().length === 0,
        }));
      getPlatform().setCompassHotkey(access.allowed && access.ready);
    });
    return () => {
      active = false;
      abort.current?.abort();
      getPlatform().setCompassHotkey(false);
    };
  }, [session.compass?.enabled, transcript]);

  const send = useCallback(
    (question: string) => {
      const text = question.trim();
      if (!text || !state.enabled || state.status === 'streaming') return;
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      const user: CompassChatMessage = { role: 'user', text };
      lastQuestion.current = text;
      const assistant: CompassChatMessage = { role: 'assistant', text: '' };
      const history = [...state.messages, user, assistant];
      const requestLines: CompassLine[] = transcript.lines().map((line) => ({
        id: line.id,
        speaker: line.speaker,
        text: line.text,
        at: Math.max(0, Math.round((line.tStart - callStartedAt) / 1000)),
      }));
      setState((current) => ({
        ...current,
        enabled: true,
        status: 'streaming',
        messages: history,
        draft: '',
        noTranscript: requestLines.length === 0,
      }));
      void streamCompassChat(
        {
          callId,
          brief: {
            meetingType: meetingType(session),
            company: session.company,
            role: session.role,
            description: session.description,
            instructions: session.instructions,
            contactName: session.contactName,
            documentsSummary: session.documentsSummary?.text,
          },
          lines: requestLines,
          messages: [...state.messages, user],
          question: text,
        },
        (reply) => {
          setState((current) => ({
            ...current,
            messages: [...current.messages.slice(0, -1), { role: 'assistant', text: reply }],
          }));
        },
        controller.signal,
      ).then((result) => {
        if (controller.signal.aborted) return;
        setState((current) =>
          result.ok
            ? { ...current, status: 'idle' }
            : { ...current, status: 'error', error: result.code },
        );
      });
    },
    [callId, callStartedAt, session, state, transcript],
  );

  const close = useCallback(() => {
    abort.current?.abort();
    setState((current) => ({ ...current, status: 'idle' }));
  }, []);
  const setDraft = useCallback((draft: string) => {
    setState((current) => ({ ...current, draft }));
  }, []);
  const clear = useCallback(() => {
    abort.current?.abort();
    setState((current) => ({
      ...current,
      status: 'idle',
      messages: [],
      draft: '',
      error: undefined,
    }));
  }, []);
  const retry = useCallback(() => {
    if (lastQuestion.current) send(lastQuestion.current);
  }, [send]);
  return { state, send, close, setDraft, clear, retry };
}
