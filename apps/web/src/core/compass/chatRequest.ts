/**
 * File: apps/web/src/core/compass/chatRequest.ts
 * Purpose: Builds the body of POST /api/compass/chat (ADR-0180) so that it always passes the route's checks: every
 *          field is cut to its COMPASS_LIMITS.chat* limit (the same constants the server's schema uses), only the
 *          newest transcript lines are sent, the meeting type is normalised, and the chat history holds the newest
 *          non-empty messages starting with a question. Before this (8 Dec 2026) a session with a long documents
 *          summary, long instructions or a long line was refused (400) on every message.
 * Used by: src/features/live/useCompassChat.ts
 * Depends on: @kite/shared (limits, meetingTypeOf, types), src/core/storage/types.ts, src/core/transcript/transcript.ts
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md
 *
 * Nothing here logs: the request is the user's content.
 */
import {
  COMPASS_LIMITS,
  meetingTypeOf,
  type CompassChatMessage,
  type CompassChatRequest,
  type CompassLine,
  type MeetingType,
} from '@kite/shared';
import type { Session } from '@/core/storage/types';
import type { Utterance } from '@/core/transcript/transcript';

/** The parts of a transcript line the request uses. */
export type ChatLineSource = Pick<Utterance, 'id' | 'speaker' | 'text' | 'tStart'>;

/** What buildChatRequest() needs. */
export interface ChatRequestInput {
  /** The call's id (the provider's cache key). */
  callId: string;
  /** The session (call details). */
  session: Session;
  /** The transcript's lines, oldest first. */
  lines: readonly ChatLineSource[];
  /** When the call connected (Unix ms): line times are seconds since then. */
  callStartedAt: number;
  /** The chat so far, before the new question (any messages; cleaned here). */
  history: readonly CompassChatMessage[];
  /** The new question. */
  question: string;
}

/**
 * The session's meeting type: the Compass setting when there is one (an old 'technical' becomes 'project'),
 * otherwise from the session type.
 *
 * @param session The session.
 * @returns A meeting type the route accepts.
 * Called from: buildChatRequest()
 */
export function chatMeetingType(session: Session): MeetingType {
  const stored = session.compass?.meetingType;
  if (stored !== undefined && stored !== null) return meetingTypeOf(stored);
  return session.type === 'interview' ? 'interview-candidate' : 'general';
}

/**
 * The chat history to send: non-empty messages only (a failed or empty reply never reaches the model), without
 * device-only marks, the newest COMPASS_LIMITS.chatHistory of them, starting with a question.
 *
 * @param messages The chat so far.
 * @returns The messages to send.
 * Called from: buildChatRequest(); tests
 */
export function chatHistory(messages: readonly CompassChatMessage[]): CompassChatMessage[] {
  const kept = messages
    .filter((message) => message.text.trim() !== '')
    .map((message) => ({
      role: message.role,
      text: message.text.slice(0, COMPASS_LIMITS.chatMessage),
    }))
    .slice(-COMPASS_LIMITS.chatHistory);
  const firstQuestion = kept.findIndex((message) => message.role === 'user');
  return firstQuestion < 0 ? [] : kept.slice(firstQuestion);
}

/**
 * The transcript lines to send: the newest COMPASS_LIMITS.chatLines, each cut to its newest
 * COMPASS_LIMITS.chatLineChars characters (a long turn ends with what matters most), and no more than
 * COMPASS_LIMITS.chatLinesBytes of words in all (the oldest are left out first).
 *
 * @param lines         The transcript's lines, oldest first.
 * @param callStartedAt When the call connected (Unix ms).
 * @returns The lines, oldest first.
 * Called from: buildChatRequest(); tests
 */
export function chatLines(lines: readonly ChatLineSource[], callStartedAt: number): CompassLine[] {
  const encoder = new TextEncoder();
  const picked: CompassLine[] = [];
  let bytes = 0;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (picked.length >= COMPASS_LIMITS.chatLines) break;
    const line = lines[index]!;
    const text = line.text.trim().slice(-COMPASS_LIMITS.chatLineChars);
    bytes += encoder.encode(text).length;
    if (bytes > COMPASS_LIMITS.chatLinesBytes) break;
    const seconds = Math.round((line.tStart - callStartedAt) / 1000);
    picked.push({
      id: line.id,
      speaker: line.speaker,
      text,
      // A line from before Connect (or a broken time) counts as the call's first second.
      at: Number.isFinite(seconds) ? Math.max(0, seconds) : 0,
    });
  }
  return picked.reverse();
}

/**
 * The whole request body, every field within the route's limits.
 *
 * @param input See ChatRequestInput.
 * @returns The body for POST /api/compass/chat.
 * Called from: src/features/live/useCompassChat.ts; tests
 */
export function buildChatRequest(input: ChatRequestInput): CompassChatRequest {
  const { session } = input;
  const contactName = (session.contactName ?? '').slice(0, COMPASS_LIMITS.chatContactName);
  const summary = (session.documentsSummary?.text ?? '').slice(0, COMPASS_LIMITS.chatSummary);
  return {
    callId: input.callId,
    brief: {
      meetingType: chatMeetingType(session),
      company: (session.company ?? '').slice(0, COMPASS_LIMITS.chatCompanyRole),
      role: (session.role ?? '').slice(0, COMPASS_LIMITS.chatCompanyRole),
      description: (session.description ?? '').slice(0, COMPASS_LIMITS.chatDescription),
      instructions: (session.instructions ?? '').slice(0, COMPASS_LIMITS.chatInstructions),
      ...(contactName ? { contactName } : {}),
      ...(summary ? { documentsSummary: summary } : {}),
    },
    lines: chatLines(input.lines, input.callStartedAt),
    messages: chatHistory(input.history),
    question: input.question.trim().slice(0, COMPASS_LIMITS.chatQuestion),
  };
}
