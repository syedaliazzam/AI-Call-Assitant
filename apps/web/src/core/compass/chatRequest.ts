/**
 * File: apps/web/src/core/compass/chatRequest.ts
 * Purpose: Builds the body of POST /api/compass/chat (ADR-0180) so that it always passes the route's checks: every
 *          field is cut to its COMPASS_LIMITS.chat* limit (the same constants the server's schema uses), only the
 *          newest transcript lines are sent, the meeting type is normalised, and the chat history holds the newest
 *          non-empty messages starting with a question. Before this (8 Dec 2026) a session with a long documents
 *          summary, long instructions or a long line was refused (400) on every message. ADR-0182: the CV's start is
 *          sent (C-14), "Them" lines keep their speaker's name, and in practice the assistant's answers said on the
 *          call are the other side, "Them (assistant)", never its private answers (C-18). ADR-0199: the goals saved in
 *          the session's plan are sent with the call details.
 * Used by: src/features/live/useCompassChat.ts, src/features/live/LiveAnswers.tsx (practiceAnswers())
 * Depends on: @kite/shared (limits, meetingTypeOf, the plan helpers, types), src/core/storage/types.ts,
 *             src/core/transcript/{transcript,practice,voices}.ts, src/core/compass/lines.ts
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md, ADR-0182, ADR-0196 (the model),
 *               ADR-0199 (the plan's goals)
 *
 * Nothing here logs: the request is the user's content.
 */
import {
  builtInTemplate,
  COMPASS_LIMITS,
  meetingTypeOf,
  normaliseSetup,
  type CompassChatMessage,
  type CompassChatModel,
  type CompassChatPlan,
  type CompassChatRequest,
  type CompassLine,
  type MeetingType,
} from '@kite/shared';
import type { Session } from '@/core/storage/types';
import { heardOnlyUser } from '@/core/transcript/practice';
import type { Utterance } from '@/core/transcript/transcript';
import { whoOf } from '@/core/transcript/voices';
import { answerLine, PRACTICE_THEM_LABEL, type AssistantAnswer } from './lines';

/** The parts of a transcript line the request uses. */
export type ChatLineSource = Pick<Utterance, 'id' | 'speaker' | 'text' | 'tStart'> &
  Partial<Pick<Utterance, 'final' | 'voice'>>;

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
  /** ADR-0182 (C-14): the session's CV text, if it has one (its start is sent). */
  resume?: string;
  /** ADR-0182 (C-18): the names given to the other side's voices (kept on each line, as the transcript shows). */
  voiceNames?: Readonly<Record<string, string>>;
  /**
   * ADR-0182 (C-18): the assistant's finished answers that were said on the call (practiceAnswers()); in practice
   * they are the other side, labelled "Them (assistant)". Ignored once someone else is heard.
   */
  answers?: readonly AssistantAnswer[];
  /** ADR-0196: the Claude model picked in the chat input bar (absent: the server's default, Opus). */
  model?: CompassChatModel;
}

/** An answer of the assistant as LiveAnswers holds it (only the fields practiceAnswers() reads). */
export interface ChatAnswerSource {
  /** Its id. */
  id: string;
  /** 'answer', 'chat' or 'screenshot'. */
  mode: string;
  /** 'done' once finished. */
  status: string;
  /** Its text. Never logged. */
  text: string;
  /** When it was asked (Unix ms). */
  askedAt: number;
  /** Its question type and reader, once they arrived. */
  meta?:
    | {
        /** Who the answer is for: 'kite' marks a private answer for the user to read, never said on the call. */
        target?: string;
      }
    | undefined;
}

/** One line before the newest are picked: its wire fields, its words, and when it started (Unix ms). */
interface LineSource {
  /** The id, speaker and name. */
  line: Omit<CompassLine, 'at' | 'text'>;
  /** The words (not cut yet). */
  text: string;
  /** When it started, or when the answer was asked (Unix ms). */
  time: number;
}

/**
 * ADR-0182 (C-18): the assistant's answers that stand in for the other side in practice: finished, not from a
 * screenshot, and not private. A private answer (meta.target 'kite': a for-you-only reply, such as a "what's left?"
 * typed in the main answer box) was never said on the call, so it must not read as the other side's speech.
 *
 * @param entries The call's answers.
 * @returns The answers as practice lines' sources, oldest first as given.
 * Called from: src/features/live/LiveAnswers.tsx (for the old Compass loop and the chat); tests
 */
export function practiceAnswers(entries: readonly ChatAnswerSource[]): AssistantAnswer[] {
  return entries
    .filter(
      (entry) =>
        entry.status === 'done' && entry.mode !== 'screenshot' && entry.meta?.target !== 'kite',
    )
    .map((entry) => ({ id: entry.id, text: entry.text, at: entry.askedAt }));
}

/**
 * ADR-0182 (C-14): the CV to send: its first COMPASS_LIMITS.chatResume characters (roles, skills and results come
 * first in a CV), or nothing.
 *
 * @param text The CV's text, or undefined.
 * @returns The clipped text, or undefined when there is none.
 * Called from: buildChatRequest(); tests
 */
export function chatResume(text: string | undefined): string | undefined {
  const clipped = (text ?? '').trim().slice(0, COMPASS_LIMITS.chatResume).trim();
  return clipped === '' ? undefined : clipped;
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
 * COMPASS_LIMITS.chatLinesBytes of words in all (the oldest are left out first). ADR-0182 (C-18): each "Them" line
 * keeps its speaker's name when the call has several voices, and in practice (nobody but the user heard) the
 * assistant's answers are added in time order as "Them (assistant)".
 *
 * @param lines              The transcript's lines, oldest first.
 * @param callStartedAt      When the call connected (Unix ms).
 * @param options.voiceNames The names given to the other side's voices.
 * @param options.answers    The assistant's answers said on the call (practiceAnswers()).
 * @returns The lines, oldest first.
 * Called from: buildChatRequest(); tests
 */
export function chatLines(
  lines: readonly ChatLineSource[],
  callStartedAt: number,
  options: {
    voiceNames?: Readonly<Record<string, string>> | undefined;
    answers?: readonly AssistantAnswer[] | undefined;
  } = {},
): CompassLine[] {
  const who = whoOf(lines, options.voiceNames);
  const sources: LineSource[] = lines.map((line) => {
    const name = who(line);
    return {
      line: { id: line.id, speaker: line.speaker, ...(name ? { who: name } : {}) },
      text: line.text,
      time: line.tStart,
    };
  });
  // A line without `final` counts as finished (the practice test only skips lines still being written).
  const practice = heardOnlyUser(lines.map((line) => ({ ...line, final: line.final ?? true })));
  if (practice) {
    for (const answer of options.answers ?? []) {
      const text = answerLine(answer.text);
      if (text === '') continue;
      sources.push({
        line: { id: `a:${answer.id}`, speaker: 'them', who: PRACTICE_THEM_LABEL },
        text,
        time: answer.at,
      });
    }
    // Stable: a line and an answer at the same moment keep their order (the line first).
    sources.sort((a, b) => a.time - b.time);
  }
  const encoder = new TextEncoder();
  const picked: CompassLine[] = [];
  let bytes = 0;
  for (let index = sources.length - 1; index >= 0; index -= 1) {
    if (picked.length >= COMPASS_LIMITS.chatLines) break;
    const source = sources[index]!;
    const text = source.text.trim().slice(-COMPASS_LIMITS.chatLineChars);
    bytes += encoder.encode(text).length;
    if (bytes > COMPASS_LIMITS.chatLinesBytes) break;
    const seconds = Math.round((source.time - callStartedAt) / 1000);
    picked.push({
      ...source.line,
      text,
      // A line from before Connect (or a broken time) counts as the call's first second.
      at: Number.isFinite(seconds) ? Math.max(0, seconds) : 0,
    });
  }
  return picked.reverse();
}

/**
 * The goals saved in the session's Compass plan (ADR-0199), for the "Goal check" question above all. They live on the
 * session itself (Session.compass); a setup of any version is read.
 *
 * @param session The session.
 * @returns The plan's goals within the route's limits, or undefined when none are saved.
 * Called from: buildChatRequest(); tests
 */
export function chatPlan(session: Pick<Session, 'compass'>): CompassChatPlan | undefined {
  if (!session.compass) return undefined;
  const setup = normaliseSetup(session.compass);
  const ask = (setup.ask ?? '').trim().slice(0, COMPASS_LIMITS.ask);
  const sentence = (setup.goal ?? '').trim().slice(0, COMPASS_LIMITS.goal);
  // A setup saved without a plan still holds its playbook's own sentence: that is nobody's goal for this call.
  const untouched =
    !setup.plan &&
    setup.goals.length === 0 &&
    sentence === builtInTemplate(setup.meetingType).goal.trim();
  const goal = untouched ? '' : sentence;
  if (!goal && !ask && setup.goals.length === 0) return undefined;
  return {
    ...(goal ? { goal } : {}),
    ...(ask ? { ask } : {}),
    goals: setup.goals.slice(0, COMPASS_LIMITS.goals).map(({ title, doneWhen, nice }) => ({
      title: title.slice(0, COMPASS_LIMITS.title),
      ...(doneWhen ? { doneWhen: doneWhen.slice(0, COMPASS_LIMITS.doneWhen) } : {}),
      ...(nice ? { nice: true } : {}),
    })),
  };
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
  const resume = chatResume(input.resume);
  const plan = chatPlan(session);
  return {
    callId: input.callId,
    // ADR-0196: the side chat's model, when one was picked.
    ...(input.model ? { model: input.model } : {}),
    brief: {
      meetingType: chatMeetingType(session),
      company: (session.company ?? '').slice(0, COMPASS_LIMITS.chatCompanyRole),
      role: (session.role ?? '').slice(0, COMPASS_LIMITS.chatCompanyRole),
      description: (session.description ?? '').slice(0, COMPASS_LIMITS.chatDescription),
      instructions: (session.instructions ?? '').slice(0, COMPASS_LIMITS.chatInstructions),
      ...(plan ? { plan } : {}),
      ...(contactName ? { contactName } : {}),
      ...(summary ? { documentsSummary: summary } : {}),
      ...(resume ? { resume } : {}),
    },
    lines: chatLines(input.lines, input.callStartedAt, {
      voiceNames: input.voiceNames,
      answers: input.answers,
    }),
    messages: chatHistory(input.history),
    question: input.question.trim().slice(0, COMPASS_LIMITS.chatQuestion),
  };
}
