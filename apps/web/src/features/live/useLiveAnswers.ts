/**
 * File: apps/web/src/features/live/useLiveAnswers.ts
 * Purpose: React state for the answers of a live call: Answer (question from the transcript)
 *          and Chat (typed question) build a request from the session, the transcript and the
 *          earlier answers (core/answer/context.ts) and stream it (one at a time); Clear
 *          cancels; Previous/Next move through this call's answers, one entry per question
 *          (core/answer/history.ts, v1.0.4); the newest is selected unless another is chosen. Each
 *          finished answer is saved on this device with its rating and note (Stage 7). While the
 *          call runs, the idle re-warm keeps Claude's cache warm (core/answer/keepWarm.ts). v1.1.0
 *          (ADR-0043): Answer answers only real questions (core/transcript/questionKind.ts); this call's
 *          answers only (a session's earlier calls are in Review).
 *          ADR-0076: in calls with cloud transcription (rules 'newest') a press first waits until the other
 *          side is transcribed up to the press (at most 300 ms; a second press answers at once), then answers
 *          the newest unanswered speech by time (core/answer/newestQuestion.ts), and every press shows what
 *          it did: a new card, "Showing the earlier answer", "Already answering" or "Nothing new to answer".
 *          ADR-0123: a press answers the user's own newest unanswered speech instead when the other side has
 *          been quiet for ON_CALL_WINDOW_MS (or there is no other side), and Ctrl+Shift+Space always does
 *          (core/answer/ownQuestion.ts; amended 27 Nov 2026: any words, greetings included, joined since the
 *          last answer); those words are sent as the user's own question (mode 'chat').
 *          Mac 1.8.1 / Windows 1.7.5: a screenshot card keeps a small preview and, from those desktop apps, which
 *          screen it came from (in memory only); "Wrong screen?" (retakeScreen()) takes the next screen and asks
 *          again on the same card.
 *          ADR-0178: edit() keeps the user's edited text beside the generated one (Restore original removes it).
 * Used by: src/features/live/LiveAnswers.tsx
 * Depends on: src/core/answer (context.ts, answerClient.ts, history.ts, warm.ts, keepWarm.ts,
 *             unavailable.ts),
 *             src/core/transcript/transcript.ts, src/core/storage (answers.ts, types.ts)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §6.1, §6.3; day-04-answers.md; ADR-0154 (only a shown
 *               answer marks the question answered); ADR-0188 (a 'status' event marks the entry "checking")
 *               Stages 6–7
 *
 * Logs only ids, timings and token counts; never the question or answer text.
 */
'use client';

import {
  DEFAULT_SCREENSHOT_QUESTION,
  MAX_EXTRA_CONTEXT_CHARS,
  type AnswerMeta,
  type AnswerModel,
  type AnswerType,
  type AnswerUsage,
  type ScreenshotScreen,
  type TargetChoice,
} from '@kite/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createAnswerRunner, type AnswerTimeline } from '@/core/answer/answerClient';
import { type AnsweredQuestion, type AutoDecision, wordCount } from '@/core/answer/autoAnswer';
import { settleAnswerType, type LabelledQuestion } from '@/core/answer/answerType';
import { mergeAnswers, stoppedEmpty } from '@/core/answer/history';
import { createRepeatGuard, themSpan, type SpeechSpan } from '@/core/answer/repeatGuard';
import { buildClaimCorpus, checkClaims, needsClaimCheck } from '@/core/answer/claimCheck';
import { buildAnswerRequest, emptyLog, type CallAnswer } from '@/core/answer/context';
import { buildChunkIndex } from '@/core/documents/chunks';
import { startKeepWarm, type KeepWarm } from '@/core/answer/keepWarm';
import { startKeepAlive } from '@/core/answer/keepAlive';
import { warmGroup, warmSession } from '@/core/answer/warm';
import { answerFailureText, OFFLINE_TEXT, type AnswerProblem } from '@/core/answer/unavailable';
import { finishedReplyAction } from '@/core/answer/finishedReply';
import { choosePress } from '@/core/answer/pressQuestion';
import {
  chooseOwnQuestion,
  mayStillBeTranscribing,
  OWN_FIRST_WORDS_MS,
  OWN_WAIT_MS,
  pressTarget,
} from '@/core/answer/ownQuestion';
import type { ChannelHearing } from '@/core/audio/audible';
import {
  chooseNewest,
  FINISHING_NOTICE_AFTER_MS,
  MAX_NEWEST_WORDS,
  MAX_REASKS,
  pressUpdateDue,
  pressWindow,
  type NewestAutoDecision,
  type PressWatch,
  type PressWindow,
} from '@/core/answer/newestQuestion';
import { splitAnswer, type AnswerFormat } from '@/core/answer/format';
import { cleanLiveAnswer, promisesAllowed } from '@/core/answer/cleanAnswer';
import {
  emptyMemory,
  memoryDue,
  memoryRequest,
  requestCallMemory,
  type MemoryState,
} from '@/core/answer/callMemory';
import { createSpeculativeHold, themWentOn, type AskedSpeech } from '@/core/answer/speculative';
import { heardOnlyUser } from '@/core/transcript/practice';
import { type PickedQuestion } from '@/core/transcript/questionKind';
import { isOnline } from '@/core/net/online';
import { makePreview, prepareScreenshot } from '@/core/screenshot/prepare';
import {
  rateAnswer,
  reportAnswer,
  saveAnswer,
  setAnswerNote,
  setEditedText,
} from '@/core/storage/answers';
import type { AnswerRating, Session, StoredAnswer, StoredDocument } from '@/core/storage/types';
import type { Transcript } from '@/core/transcript/transcript';
import { getPlatform, isMacComputer } from '@/platform';
import { shownKeyLabel } from '@/ui/shownKeys';
import { callTimings, type AnswerTrigger } from '@/core/live/callTimings';
import { CaptureError } from '@/platform/errors';

/** Where answers are saved on this device (core/storage/answers.ts; tests may replace it). */
export interface AnswerStore {
  /** Saves a finished answer. */
  save: (answer: StoredAnswer) => Promise<void>;
  /** Sets an answer's rating. */
  rate: (id: string, rating: AnswerRating) => Promise<void>;
  /** Reports an answer, with what was wrong. */
  report: (id: string, note: string) => Promise<void>;
  /** Sets an answer's note. */
  note: (id: string, note: string) => Promise<void>;
  /**
   * ADR-0178: sets (or, with null, removes) an answer's edited text. Optional, so test stores without it still fit;
   * without it the edit stays in memory only.
   */
  edit?: (id: string, text: string | null) => Promise<void>;
}

/** The real store (IndexedDB through core/storage). */
const DEFAULT_STORE: AnswerStore = {
  save: saveAnswer,
  rate: rateAnswer,
  report: reportAnswer,
  note: setAnswerNote,
  edit: setEditedText,
};

/** What to say when the latest words look like noise (v1.1.0, ADR-0043). */
export const GARBLED_NOTICE = "Didn't catch the question clearly — press Answer again or type it.";

/**
 * What to say when Claude found the words ask nothing (v1.4, ADR-0065), after a press of Answer.
 */
export const NOTHING_TO_ANSWER_NOTICE =
  "That wasn't a question — press Answer when they ask one, or type it.";

/**
 * ADR-0107: shown when an answer came back empty twice; its card is removed (a card never stays "…").
 * ADR-0112: also when it came back as a copied template twice (the server stops such a reply, so it
 * arrives with no text), for every kind of question; the words the developer chose.
 */
export const EMPTY_ANSWER_NOTICE = "Didn't catch that — press answer again.";

/** ADR-0107: what an empty answer is asked again with: the first request's options, as a re-ask on its card. */
type AskAgainOptions = Record<string, unknown> & {
  /** The card to ask again on. */
  replaces: string;
  /** Marks the second request, so a second empty reply ends with a notice. */
  emptyRetry: true;
  /**
   * ADR-0157: the retry asks the newest words as one question, without the "since the last answer" window, so
   * a reply the window confused is followed by the request shape measured before it (no empty card).
   */
  noWindow: true;
};

/**
 * Whether a reply's type means there is no answer to show: noise (garbled) or nothing asked (none).
 *
 * @param type The type from the reply's hidden first line, if any.
 * @returns True for garbled and none.
 * Called from: useLiveAnswers() (ask)
 */
function isNoAnswer(type: AnswerType | undefined): boolean {
  return type === 'garbled' || type === 'none';
}

/**
 * ADR-0101: a voice question warms the prompt cache at most once in this long, ms (the cache lives 5 min; the
 * conversation grows by a chunk or two in between).
 */
export const PREWARM_GAP_MS = 20_000;

/** ADR-0076 (G2): shown while a press waits for the other side's last words, after 150 ms. */
export const FINISHING_NOTICE = 'Finishing the question…';

/** ADR-0076 (G3, E3 rule 4): a press with nothing new said since the last card shows that card. */
export const SHOWING_EARLIER_NOTICE = 'Showing the earlier answer — nothing new was asked since.';

/** ADR-0076 (G3, E3 rule 7): a press while the answer to the same speech is still coming. */
export const ALREADY_ANSWERING_NOTICE = 'Already answering — the answer is on its way.';

/** ADR-0148: a press whose answer is the card just made for their words (auto-answer answered them already). */
export const ALREADY_ANSWERED_NOTICE = 'Already answered — this card answers what they just said.';

/**
 * ADR-0076 (G3): a press with nothing at all to answer. ADR-0128: the keys come from the one source, so a Mac reads
 * ⌘ ↵ and ⌘ ⇧ ␣ (ADR-0139; ⌃ in Mac 1.8.1 and 1.8.2; this said Ctrl+Enter everywhere until ADR-0128).
 *
 * @param mac True on a Mac.
 * @returns The notice.
 * Called from: useLiveAnswers (a press with nothing new); tests
 */
export function nothingNewNotice(mac: boolean): string {
  return `Nothing new to answer. Press Answer (${shownKeyLabel('answer', mac)}) when they ask something, or ask your own question (${shownKeyLabel('chat', mac)}).`;
}

/** ADR-0076 (E3 rule 8): only lost audio follows the last answer. */
export const GAP_NOTICE =
  'Part of their audio was lost, so the question may be missing. Type it, or use Answer this on their words.';

/** What to say when nothing so far is a question to answer (v1.1.0, ADR-0043). */
export const NO_QUESTION_NOTICE =
  'No question to answer yet. Press Answer this on what they said, or type it.';

/**
 * ADR-0123: a press for the user's own words (Ctrl+Enter on your own, Ctrl+Shift+Space) when they have said
 * nothing yet.
 */
export const NO_OWN_QUESTION_NOTICE =
  'Nothing of yours to answer yet. Say it aloud, then press the key again, or type it in Chat.';

/**
 * ADR-0107: how long to wait before taking a blank capture again (a page still drawing after a tab switch;
 * captures land 0.3–0.5 s after the press, measured on the developer's laptop).
 */
const BLANK_RETAKE_MS = 300;

/** One answer of this call, as the panel shows it. */
export interface AnswerEntry {
  /** Answer id (crypto.randomUUID()). */
  id: string;
  /** 'answer' (from the transcript), 'chat' (typed) or 'screenshot' (Day 5). */
  mode: 'answer' | 'chat' | 'screenshot';
  /** True when Kite answered by itself (auto-answer, Day 6 Stage 4f); shown as "Auto". */
  auto?: boolean;
  /**
   * ADR-0123: the question is the user's own words (typed in a chat box, spoken as a voice question, or their
   * own spoken question from the "You" transcript): the overlay's card says "Your question:". In memory only.
   */
  yours?: true;
  /**
   * The screenshot a screenshot answer was made from, as a JPEG data URL, for the thumbnail.
   * In memory only: never saved (toStored() leaves it out) and never logged.
   */
  thumbnail?: string;
  /**
   * Mac 1.8.1 / Windows 1.7.5: a small JPEG data URL of the screenshot (≤ 240 px), for the cards' thumbnails (the
   * overlay's too: small enough to send with every update). In memory only: never saved or logged.
   */
  preview?: string;
  /**
   * Mac 1.8.1 / Windows 1.7.5: the screen the screenshot came from ("Screen 2"), when the desktop app says; with
   * more than one screen the card offers "Wrong screen?". Absent in a browser and with an older desktop app. In
   * memory only.
   */
  screen?: ScreenshotScreen;
  /** The question answered ('' when Claude was asked to answer the latest "Them" lines). */
  question: string;
  /**
   * The question as Claude cleaned it up (the hidden last line, v1.0.2, ADR-0037), once it has
   * arrived; the card shows it instead of `question`, which stays the raw words on hover.
   */
  cleanQuestion?: string;
  /** How many transcript lines the question came from (0 for chat). */
  fromLines: number;
  /** v1.3.2: the live transcript line the question ended on (answers to speech only). */
  sourceLineId?: string;
  /** The answer text so far. */
  text: string;
  /** Streaming, finished, failed, or cancelled by Clear (or a newer answer). */
  status: 'streaming' | 'done' | 'error' | 'cancelled';
  /** What to show when it failed (core/answer/unavailable.ts answerFailureText()). */
  error?: string;
  /** True when it failed because Claude is unavailable for everyone (usage limit or overload). */
  unavailable?: boolean;
  /** A failure the user can act on: signed out, or no connection (Day 6 Stage 4e). */
  problem?: AnswerProblem;
  /** When the user asked (Unix ms). */
  askedAt: number;
  /**
   * The model tier used: the session's when it was asked, replaced by the server's own when it finishes
   * (ADR-0094: an admin may have turned the deeper model off).
   */
  model: AnswerModel;
  /** Where the time went (set when it finished). */
  timeline?: AnswerTimeline;
  /** Token counts (set when it finished). */
  usage?: AnswerUsage;
  /** The user's rating. */
  rating: AnswerRating;
  /** The user's note ('' when none). */
  note: string;
  /** True once the user has reported it (ADR-0029). */
  reported?: boolean;
  /** Its question type, who it is for and its source, once they arrive (ADR-0030). */
  meta?: AnswerMeta;
  /** Words the claim check could not find in the documents or the call (ADR-0030). */
  claims?: string[];
  /**
   * ADR-0121: the reply reached its output-token limit, so its end is missing (the card, the overlay and the
   * review say "Answer cut off"). Saved with the answer. Absent otherwise.
   */
  cutOff?: true;
  /**
   * ADR-0156: the session's answer format when this answer was asked, so its card lays it out that way
   * ("Read it out" = spoken paragraphs, never bullets). In memory only.
   */
  format?: AnswerFormat;
  /**
   * ADR-0076 (E3 rule 2): the press gave up waiting for the other side's last words, so the question may
   * be incomplete (the card says so). In memory only.
   */
  incomplete?: boolean;
  /**
   * Batch C (P1-1): a speculative auto-answer still held hidden (core/answer/speculative.ts): it streams,
   * but no list, card or overlay shows it until the hold ends. In memory only.
   */
  held?: boolean;
  /**
   * Batch D (P0-C, ADR-0079): this card asks again the question of another card (its id), because the other
   * person went on into a new question. Saved, so Review keeps the two answers apart.
   */
  rerunOf?: string;
  /**
   * Batch D (P1-G): part of the other person's audio was lost around the words this card answered; the card
   * says so in a small line. In memory only.
   */
  audioLost?: boolean;
  /**
   * ADR-0178: the user's edited text (Edit → Save on the card), shown in place of `text`, which stays the generated
   * answer (the next answers are built from it, as before). Saved with the answer. Absent when never edited; a
   * re-answer on the card makes a new entry without it.
   */
  editedText?: string;
  /**
   * ADR-0188: the server is checking the web before the first word, so the card's waiting text says "Checking the
   * latest…". Set by the 'status' event; the answer's words replace the waiting text when they arrive. In memory
   * only.
   */
  checking?: true;
}

/**
 * Turns a finished entry into the row saved on this device.
 *
 * @param entry         The finished entry.
 * @param sessionId     Its session.
 * @param callStartedAt When its call connected (Unix ms).
 * @param callId        ADR-0077: its call's record id, when known.
 * @returns The row.
 * Called from: useLiveAnswers() (when an answer finishes)
 */
function toStored(
  entry: AnswerEntry,
  sessionId: string,
  callStartedAt: number,
  callId?: string,
): StoredAnswer {
  return {
    id: entry.id,
    sessionId,
    callStartedAt,
    ...(callId ? { callId } : {}),
    mode: entry.mode,
    question: entry.question,
    ...(entry.cleanQuestion ? { cleanQuestion: entry.cleanQuestion } : {}),
    text: entry.text,
    model: entry.model,
    msFirstToken: entry.timeline && entry.text ? entry.timeline.toFirstWord : null,
    msTotal: entry.timeline?.toDone ?? 0,
    createdAt: entry.askedAt,
    rating: entry.rating,
    note: entry.note,
    ...(entry.reported ? { reported: true } : {}),
    ...(entry.meta ? { meta: entry.meta } : {}),
    ...(entry.claims?.length ? { claims: entry.claims } : {}),
    ...(entry.cutOff ? { cutOff: true as const } : {}),
    ...(entry.sourceLineId ? { sourceLineId: entry.sourceLineId } : {}),
    ...(entry.rerunOf ? { rerunOf: entry.rerunOf } : {}),
    ...(entry.editedText !== undefined ? { editedText: entry.editedText } : {}),
  };
}

/**
 * The line a question to speech ended on (v1.3.2): the latest of the lines it was picked from, or for
 * "Answer this" the latest line of the other person inside the bubble's span.
 *
 * @param lines The call's lines.
 * @param ids   The ids of the lines the question was picked from, if known.
 * @param span  The bubble's span ("Answer this"), if any.
 * @returns The line's id, or undefined when none is known.
 * Called from: useLiveAnswers() (ask); tests
 */
export function sourceLineOf(
  lines: readonly { id: string; speaker: string; tStart: number; tEnd: number }[],
  ids: readonly string[] | null | undefined,
  span?: SpeechSpan,
): string | undefined {
  const used = ids?.length
    ? lines.filter((line) => ids.includes(line.id))
    : span
      ? lines.filter(
          (line) => line.speaker === 'them' && line.tStart >= span.start && line.tStart <= span.end,
        )
      : [];
  return used.reduce<(typeof used)[number] | undefined>(
    (latest, line) => (latest === undefined || line.tStart >= latest.tStart ? line : latest),
    undefined,
  )?.id;
}

/**
 * Finds what the claim check compares an answer with: the session's details, its documents, and
 * everything said in the call. Earlier answers are left out on purpose: repeating an invented figure
 * does not make it true.
 *
 * @param session   The session.
 * @param documents Its documents.
 * @param lines     The call's lines.
 * @param question  The question.
 * @returns The source texts.
 * Called from: useLiveAnswers() (when an answer finishes); tests
 */
export function claimSources(
  session: Session,
  documents: readonly StoredDocument[],
  lines: readonly { text: string }[],
  question: string,
): string[] {
  return [
    session.company,
    session.role,
    session.description,
    session.instructions,
    session.preferences.keyTerms,
    question,
    ...documents.map((document) => document.text),
    ...lines.map((line) => line.text),
  ];
}

/**
 * Lines as one question: their words joined, with their ids (v1.4).
 *
 * @param lines The lines, oldest first.
 * @returns The question as selectQuestion() would give it.
 * Called from: useLiveAnswers() (ask)
 */
function asSelected(lines: readonly { id: string; text: string }[]): {
  text: string;
  lineIds: string[];
} {
  return {
    text: lines.map((line) => line.text.trim()).join(' '),
    lineIds: lines.map((line) => line.id),
  };
}

/** No lessons: one shared empty list, so hook dependencies stay stable between renders. */
const NO_LESSONS: readonly string[] = [];

/** Inputs of useLiveAnswers(). */
export interface LiveAnswersInput {
  /** ADR-0138: the names given to the other side's voices in this call (speaker labels). */
  voiceNames?: Readonly<Record<string, string>>;
  /** The session. */
  session: Session;
  /** Its documents. */
  documents: readonly StoredDocument[];
  /**
   * The approved lessons for this session type (Day 5 Stage 7), sent with every warm-up and
   * answer so the cached rules block is the same for all of them. None when omitted.
   */
  lessons?: readonly string[];
  /** The live transcript. */
  transcript: Transcript;
  /** When this call connected (Unix ms); a new value starts a new conversation. */
  callStartedAt: number;
  /** ADR-0077: the call's record id (saved with each answer), when known. */
  callId?: string;
  /** Where answers are saved (default: this device's IndexedDB). */
  store?: AnswerStore;
  /** The chat box's switch: who typed and screenshot questions are for (ADR-0030). */
  chatTarget?: TargetChoice;
  /** True while listening is paused (ADR-0044): nothing is being said, so no paid warm-ups. */
  paused?: boolean;
  /**
   * ADR-0076: which question rules a press and auto-answer use: 'newest' (E3, calls with cloud
   * transcription) or 'legacy' (today's rules; the default).
   */
  rules?: 'newest' | 'legacy';
  /**
   * Batch C (P1-1): listens for the other side's turn events (Flux), so a held speculative answer is
   * cancelled when their turn resumes.
   *
   * @param listener Called with each turn event of "Them".
   * @returns Stops listening.
   */
  themTurns?: (listener: (event: 'start' | 'eager' | 'end' | 'resumed') => void) => () => void;
  /**
   * ADR-0123: false when this call has no other-side source: Ctrl+Enter then answers the user's own questions
   * (core/answer/ownQuestion.ts pressTarget()). Default true.
   */
  themConnected?: boolean;
  /**
   * ADR-0144: what the call's meters heard (core/audio/audible.ts): the other side's words count for who
   * Ctrl+Enter answers only with sound around them, and a press for the user's own words made right after they
   * spoke waits for the words. Absent: both rules work as before ADR-0144.
   */
  hearing?: ChannelHearing;
  /**
   * ADR-0166: plain text about this call, read when the user asks the assistant something (a typed or spoken
   * question; never an answer to the other person), and sent as the request's extraContext. Absent or '': nothing
   * is added.
   *
   * @returns The text ('' for none).
   */
  assistantContext?: () => string;
}

/** What useLiveAnswers() returns. */
export interface LiveAnswers {
  /** This call's answers, oldest first: one entry per question (v1.0.4, ADR-0040). */
  entries: AnswerEntry[];
  /**
   * Index of the answer shown: the newest unless another is chosen; -1 with no answers, and (ADR-0112)
   * while the shown card is asked again silently.
   */
  index: number;
  /**
   * ADR-0112: true while an empty or templated reply is asked again silently (its card is hidden, so the
   * list shows nothing streaming; the page still shows that an answer is on its way).
   */
  retrying: boolean;
  /**
   * ADR-0165: true while an answer request (a hidden, held one too) is waiting for its first word.
   */
  waitingFirstWord: boolean;
  /** A short notice for the user (for example "nothing to answer yet"), or null. */
  notice: string | null;
  /** ADR-0148: when the notice was last set (Unix ms; a second press with the same notice sets it again), or 0. */
  noticeAt: number;
  /**
   * Answers the latest question from the transcript.
   *
   * @param trigger 1.5.1: what asked (the call timing log): the key (default) or a button.
   */
  answer: (trigger?: AnswerTrigger) => void;
  /**
   * Answers by itself (auto-answer, Day 6 Stage 4f; marked "Auto"). v1.4: with the lines the rule chose,
   * or asks again with the whole question on the card it replaces (a rerun).
   *
   * @param decision What core/answer/autoAnswer.ts decided (absent: pick the question as Answer does).
   */
  autoAnswer: (decision?: AutoDecision) => void;
  /**
   * v1.4: what auto-answer needs to know: the lines answered so far and the latest answered question;
   * ADR-0076: and the end of the newest answered speech (capture clock), or null.
   */
  answeredState: () => {
    answeredLineIds: ReadonlySet<string>;
    last: AnsweredQuestion | null;
    idleSince: number | null;
    answeredEnd: number | null;
    /**
     * Batch C (P1-1): how many speculative answers were cancelled in this call, so auto-answer may act
     * again on a decision it already acted on (its speech is unanswered again).
     */
    epoch: number;
  };
  /**
   * ADR-0076: auto-answer under the 'newest' rules (rule 9) and the re-ask (rule 6): exactly the chosen
   * words, or the whole question again on the card it replaces.
   *
   * @param decision What core/answer/newestQuestion.ts decided.
   */
  autoNewest: (decision: NewestAutoDecision) => void;
  /** Answers a typed question. */
  chat: (question: string) => void;
  /**
   * ADR-0123: answers the user's own newest unanswered speech from the "You" transcript (Ctrl+Enter on
   * your own, Ctrl+Shift+Space always). Only ever on a key press; never automatic.
   *
   * @param trigger What asked (the call timing log).
   */
  ownQuestion: (trigger: 'own-question' | 'own-question-key') => void;
  /**
   * Answers one transcript bubble's question (its "Answer this" button, v1.0.2). Guarded like
   * Answer: speech already answered shows its answer instead of asking again.
   *
   * @param question The bubble's words.
   * @param span     The time span of the bubble's lines.
   */
  answerThis: (question: string, span: SpeechSpan) => void;
  /**
   * The ids of answers already given for some speech, with that speech's span (so a transcript
   * bubble can show it was answered).
   */
  answeredSpans: readonly { span: SpeechSpan; answerId: string }[];
  /** Cancels a streaming answer, and goes back to the newest answer. */
  clear: () => void;
  /** Stops a streaming answer, keeping what arrived on the card (v1.1.0). */
  stop: () => void;
  /** Shows the previous answer. */
  prev: () => void;
  /** Shows the next answer. */
  next: () => void;
  /** Shows one answer of the call (clicking a collapsed card, v1.0.4). */
  show: (id: string) => void;
  /** Goes back to the newest answer (opening the call window, v1.0.4). */
  showLatest: () => void;
  /** Answers again in another shape (the answer card's menu, ADR-0030). */
  reanswer: (id: string, answerType: AnswerType) => void;
  /** Rates an answer (saved at once). */
  rate: (id: string, rating: AnswerRating) => void;
  /** Saves an answer's note. */
  saveNote: (id: string, note: string) => void;
  /** Reports an answer, with what was wrong (ADR-0029; stays on this device). */
  report: (id: string, note: string) => void;
  /**
   * ADR-0178: sets an answer's edited text (shown on its card with "Edited"), or with null brings back the
   * generated text. Saved at once; never changes what later answers are built from.
   */
  edit: (id: string, text: string | null) => void;
  /** True when a rating or note could not be saved on this device. */
  saveFailed: boolean;
  /**
   * Takes a screenshot and answers from it (Day 5).
   *
   * @param question A typed question about the screen (default: what is on screen and how to
   *                 respond).
   * @param trigger  1.5.1: what asked (the call timing log); default the key.
   */
  screenshot: (question?: string, trigger?: AnswerTrigger) => void;
  /** True while a screenshot is being taken and prepared. */
  capturing: boolean;
  /**
   * Mac 1.8.1 / Windows 1.7.5: "Wrong screen?": takes the next screen (after the card's) and asks again on the same
   * card, with the same question. Does nothing for a card without a screen or on a computer with one screen.
   *
   * @param id The screenshot card.
   */
  retakeScreen: (id: string) => void;
  /**
   * ADR-0082 (Ctrl+Backspace, the answer panel's Clear, ⋮ Clear answers): cancels a streaming answer and
   * takes every answer asked until now off the screen (the overlay and the call window); they stay saved
   * for the session's review. New answers show as usual.
   */
  clearAnswers: () => void;
  /**
   * ADR-0082 (Ctrl+Alt+Enter): takes the screenshot now, for a question the user is about to speak.
   *
   * @returns The prepared image (a data URL), or null when it could not be taken (the notice says why).
   */
  captureScreen: () => Promise<string | null>;
  /**
   * ADR-0082: answers a spoken question about a screenshot taken before it (captureScreen()).
   *
   * @param question The spoken question.
   * @param image    The prepared image.
   */
  askAboutScreen: (question: string, image: string) => void;
  /**
   * ADR-0101: asks a voice question, held hidden (speculative) or shown at once, or again on a card (extended).
   *
   * @param question The question.
   * @param options  The screenshot, whether it is held, when the user stopped, the card to replace.
   * @returns The card's id, or null when nothing was asked.
   */
  voiceAsk: (
    question: string,
    options: {
      image?: string | null;
      held: boolean;
      speechEnd: number | null;
      replaces?: string | null;
    },
  ) => string | null;
  /**
   * ADR-0101: shows a held voice answer.
   *
   * @param id The card.
   */
  voiceShow: (id: string) => void;
  /**
   * ADR-0101: cancels a held voice answer silently.
   *
   * @param id The card.
   */
  voiceCancel: (id: string) => void;
  /** ADR-0101: warms the answer's prompt cache now (at most once in PREWARM_GAP_MS). */
  prewarm: () => void;
}

/**
 * ADR-0082 (Clear answers, Ctrl+Backspace): the answers still on screen after a clear: those asked after it.
 *
 * @param list          The call's answers, oldest first.
 * @param clearedBefore When answers were last cleared (Unix ms), or 0 for never.
 * @returns The answers asked after that moment (all of them when never cleared).
 * Called from: useLiveAnswers(); tests
 */
export function answersAfterClear<T extends { askedAt: number }>(
  list: T[],
  clearedBefore: number,
): T[] {
  return clearedBefore === 0 ? list : list.filter((entry) => entry.askedAt > clearedBefore);
}

/**
 * The answers of a live call.
 *
 * @param input Session, documents, transcript, call start, and the answer store.
 * @returns The answers and the actions.
 * Called from: LiveAnswers.tsx
 */
export function useLiveAnswers(input: LiveAnswersInput): LiveAnswers {
  const { session, documents, transcript, callStartedAt, callId } = input;
  const lessons = input.lessons ?? NO_LESSONS;
  const store = input.store ?? DEFAULT_STORE;
  const [entries, setEntries] = useState<AnswerEntry[]>([]);
  // The answer shown, by id (null after Clear).
  const [shownId, setShownId] = useState<string | null>(null);
  // ADR-0112: the card being asked again, silently, after an empty or templated reply. It is held out of
  // every list and no card is shown in its place (not even an older one) until its first words arrive.
  const [retryingId, setRetryingId] = useState<string | null>(null);
  // ADR-0148: each notice keeps when it was set (every call, the same words again too), so the overlay can show a
  // fresh one ahead of its lasting lines and show it again on a second press that ends the same way.
  const [noticeState, setNoticeState] = useState<{ text: string | null; at: number }>({
    text: null,
    at: 0,
  });
  const notice = noticeState.text;
  /**
   * Sets the notice (or clears it with null), stamped with the time.
   *
   * @param next The notice, or a function of the current one.
   */
  const setNotice = useCallback(
    (next: string | null | ((current: string | null) => string | null)) =>
      setNoticeState((previous) => {
        const text = typeof next === 'function' ? next(previous.text) : next;
        // A clear, or a function that kept the same notice, keeps its time (nothing new happened).
        if (text === null || (typeof next === 'function' && text === previous.text)) {
          return text === previous.text ? previous : { text, at: previous.at };
        }
        return { text, at: Date.now() };
      }),
    [],
  );
  const [saveFailed, setSaveFailed] = useState(false);
  const [capturing, setCapturing] = useState(false);
  // ADR-0107: the capture guard as a ref (state lags a render behind a fast second press), the newest press
  // that came during a capture, and the latest screenshot() for taking it.
  const capturingRef = useRef(false);
  const queuedShotRef = useRef<{
    question?: string;
    trigger: AnswerTrigger;
    pressedAt: number;
  } | null>(null);
  const screenshotRef = useRef<
    (question?: string, trigger?: AnswerTrigger, queuedAt?: number) => void
  >(() => undefined);
  const [runner] = useState(() => createAnswerRunner());
  // Ignores a repeat Answer for the same question (core/answer/repeatGuard.ts, v1.0.1), and
  // speech already answered (v1.0.2).
  const [repeatGuard] = useState(() => createRepeatGuard());
  const [answeredSpans, setAnsweredSpans] = useState<{ span: SpeechSpan; answerId: string }[]>([]);
  // The garbled words last reported: pressing Answer again on the same words sends them (ADR-0043).
  const garbledRef = useRef<string | null>(null);
  // Lines Claude said were noise (v1.1.0): left out of what later questions are picked from.
  const noiseLinesRef = useRef(new Set<string>());
  // Lines Answer has already answered in this call (v1.1.0).
  const answeredLinesRef = useRef(new Set<string>());
  // v1.4 (ADR-0062): the latest answer to speech, which a rerun or a continuation replaces.
  const lastAnsweredRef = useRef<AnsweredQuestion | null>(null);
  // ADR-0132: a press made while the other person was still speaking, watched for one update on its card
  // (a press no longer waits for them: 1.5.2's wait of up to 8 s and ADR-0076's catch-up are gone).
  const pressWatchRef = useRef<PressWatch | null>(null);
  // ADR-0137: the call memory (a running summary of the whole call), kept for this call only.
  const memoryRef = useRef<MemoryState>(emptyMemory());
  // ADR-0138: the newest names of the other side's voices (read when a request is built).
  const voiceNamesRef = useRef<Readonly<Record<string, string>>>({});
  useEffect(() => {
    voiceNamesRef.current = input.voiceNames ?? {};
  });
  // Looks at the watched press (set after ask is made, below).
  const checkWatchRef = useRef<() => void>(() => undefined);
  /**
   * ADR-0107: asks again (the latest ask()); set by an effect below, used for an answer that came back
   * empty. ADR-0112: returns whether the request was sent (false offline, for example).
   */
  const askAgainRef = useRef<(mode: AnswerEntry['mode'], options: AskAgainOptions) => boolean>(
    () => false,
  );
  // 1.5.2: when the last answer stopped streaming (auto-answer answers a question that came due meanwhile).
  const idleSinceRef = useRef<number | null>(null);
  // ADR-0076 (E3 rule 3): the end of the newest speech any answer covered (capture clock), or null.
  const answeredEndRef = useRef<number | null>(null);
  // ADR-0076: the newest card for speech that is still shown (null once Claude found nothing to answer).
  const speechCardRef = useRef<string | null>(null);
  // Batch D (P1-G): the end of the newest speech answered on a card of its own (a press, an auto-answer, a
  // re-ask on a new card), not by a re-ask that replaced a card in place. A press answers anything after it,
  // so speech a re-ask took into an earlier card's question still gets its own card when pressed for.
  const ownEndRef = useRef<number | null>(null);
  // Batch D (P1-G): the end of the speech the user's last press answered (null before any press).
  const lastPressEndRef = useRef<number | null>(null);
  // Batch D (P0-C): the card whose answer is streaming now, or null.
  const streamingIdRef = useRef<string | null>(null);
  // ADR-0076: the question rules ('newest' with cloud transcription).
  const rules = input.rules ?? 'legacy';
  // Batch C (P2-1): the documents' parts, made once per document (not per question), for each request.
  const chunkIndex = useMemo(() => buildChunkIndex(documents), [documents]);
  // Batch C (P1-1): the speculative answer held hidden now: what it asked, and how to show or cancel it.
  const heldRef = useRef<{
    answerId: string;
    asked: AskedSpeech;
    show: () => void;
    cancel: () => void;
  } | null>(null);
  // ADR-0101: a voice question's answer held hidden while the user may still go on (shown or cancelled by the
  // call's dictation, not by a timer).
  const voiceHeldRef = useRef<{ answerId: string; show: () => void; cancel: () => void } | null>(
    null,
  );
  // ADR-0101: the card the last ask() put up (a voice question keeps it to show, cancel or extend).
  const lastAskedIdRef = useRef<string | null>(null);
  /**
   * Mac 1.8.1 / Windows 1.7.5: the newest prepared screenshot's screen, by its image, so a card asked from that image
   * later (Ctrl+Alt+Enter: the capture comes first, the spoken question after) names its screen too.
   */
  const lastShotRef = useRef<{
    image: string;
    screen: ScreenshotScreen | null;
  } | null>(null);
  // ADR-0123: the user's own spoken lines already answered as their question (line id → its card), and how to
  // end a press that waits for the user's own last words to finish (null when none waits).
  const ownAnsweredRef = useRef(new Map<string, string>());
  // ADR-0123 (amended 27 Nov 2026): the capture time up to which the user's own words were answered (the start of
  // the newest stretch sent); words after it are new even when the transcript joined them to an answered line.
  const ownAnsweredUntilRef = useRef<number | null>(null);
  // ADR-0154: how to give the user's own lines back when the card asked for them shows no answer (card id → the
  // lines it took and the answered-until time before and after).
  const ownUndoRef = useRef(
    new Map<string, { lineIds: readonly string[]; before: number | null; until: number }>(),
  );
  // ADR-0154: counts the answers that marked speech as answered, so a failed one never undoes a later one's marks.
  const markGenRef = useRef(0);
  const ownWaitRef = useRef<{
    /** Answers now with what there is (a second press). */
    force: () => void;
    /** Stops waiting and sends nothing (the call ended). */
    cancel: () => void;
  } | null>(null);
  // ADR-0123: whether the call has an other-side source (read when a key is pressed).
  const themConnectedRef = useRef(input.themConnected ?? true);
  // ADR-0144: what the call's meters heard (read when a key is pressed).
  const hearingRef = useRef(input.hearing);
  // ADR-0166: the assistant context, read when a question to the assistant is asked.
  const assistantContextRef = useRef(input.assistantContext);
  // ADR-0101: when the answer's prompt cache was last warmed for a voice question (Unix ms).
  const lastPrewarmRef = useRef(0);
  // Batch C (P1-1): an answer's finishing work (save, history) when it finished while still held, by id;
  // run when it is shown, dropped when it is cancelled.
  const heldFinish = useRef(new Map<string, () => void>());
  // Batch C (P1-1): grows with each cancelled speculative answer (auto-answer's decision keys use it).
  const cancelEpochRef = useRef(0);
  const [hold] = useState(() =>
    createSpeculativeHold({
      // Ids and times only.
      onTrace: (state, answerId, ms) =>
        callTimings.noteTrace('speculative', { state, answerId, ms: Math.round(ms) }),
    }),
  );

  /**
   * What was answered, by the ids the lines have now (1.5.2, ADR-0070): a grey line's words may have
   * joined an earlier line, which then counts as answered too.
   *
   * @returns The answered line ids and the latest answered question.
   */
  const resolvedAnswered = useCallback((): {
    answeredLineIds: ReadonlySet<string>;
    last: AnsweredQuestion | null;
  } => {
    const resolve = (id: string) => transcript.resolveId(id);
    const answered = new Set<string>();
    for (const id of answeredLinesRef.current) {
      answered.add(id);
      answered.add(resolve(id));
    }
    const last = lastAnsweredRef.current;
    return {
      answeredLineIds: answered,
      last: last ? { ...last, lineIds: [...new Set(last.lineIds.map(resolve))] } : null,
    };
  }, [transcript]);
  // What the conversation has sent so far, and the finished answers (refs: read when asked).
  const logRef = useRef(emptyLog());
  const finishedRef = useRef<CallAnswer[]>([]);
  // This call's questions with the type each was shown with (core/answer/answerType.ts).
  const labelsRef = useRef<LabelledQuestion[]>([]);
  const keepWarmRef = useRef<KeepWarm | null>(null);
  const storeRef = useRef(store);
  // The chat switch, read when a question is sent: changing it must not rebuild the actions.
  const chatTargetRef = useRef<TargetChoice>(input.chatTarget ?? 'auto');
  // The latest session, documents and lessons for the idle re-warm. Refs, so the call's lifecycle
  // below depends only on what makes a new call (session id, call start): a caller passing a
  // fresh but equal session object on each render must not cancel the answer in flight (v1.0.0).
  const warmInputRef = useRef({ session, documents, lessons });
  // ADR-0099: the call's id for the re-warms, read when they run.
  const callIdRef = useRef(callId);
  useEffect(() => {
    callIdRef.current = callId;
    storeRef.current = store;
    chatTargetRef.current = input.chatTarget ?? 'auto';
    warmInputRef.current = { session, documents, lessons };
    themConnectedRef.current = input.themConnected ?? true;
    hearingRef.current = input.hearing;
    assistantContextRef.current = input.assistantContext;
  });

  // A new call: a new conversation; End (unmount) stops any answer still streaming.
  const sessionId = session.id;
  useEffect(() => {
    logRef.current = emptyLog();
    finishedRef.current = [];
    labelsRef.current = [];
    lastAnsweredRef.current = null;
    answeredEndRef.current = null;
    speechCardRef.current = null;
    ownEndRef.current = null;
    lastPressEndRef.current = null;
    streamingIdRef.current = null;
    // ADR-0123: a new call starts with none of the user's own questions answered.
    ownAnsweredRef.current = new Map();
    ownAnsweredUntilRef.current = null;
    ownUndoRef.current = new Map();
    return () => {
      // ADR-0123: a press still waiting for the user's last words ends with the call (nothing is sent).
      ownWaitRef.current?.cancel();
      // Batch C (P1-1): a held answer goes with the call (the runner's cancel below stops its request).
      hold.drop();
      heldRef.current = null;
      runner.cancel();
      // Fail safe: an answer stopped here must not stay "streaming" (its card would show "…" for
      // ever, as when a re-render cancelled every answer before the v1.0.0 fix in LivePage).
      setEntries((current) =>
        current.map((entry) =>
          entry.status === 'streaming' ? { ...entry, status: 'cancelled' as const } : entry,
        ),
      );
    };
  }, [callStartedAt, sessionId, runner, hold]);

  // The idle re-warm, for as long as listening is not paused (ADR-0044: nobody is on the call, so
  // keeping Claude's cache warm would only spend money).
  const paused = input.paused ?? false;
  useEffect(() => {
    if (paused) return;
    const keepWarm = startKeepWarm({
      warm: () => {
        const latest = warmInputRef.current;
        return warmSession(latest.session, latest.documents, {
          conversation: logRef.current.chunks,
          lessons: latest.lessons,
          // ADR-0083: the call's company instructions version, as its answers send it.
          callStartedAt,
          // ADR-0099: the call's id, as the call's answers send it.
          callId: callIdRef.current,
        });
      },
    });
    keepWarmRef.current = keepWarm;
    // Batch C (P1-2): the connection keep-alive (an authenticated ping every 25 s; never Claude).
    const stopKeepAlive = startKeepAlive({
      onFailed: (status) => callTimings.noteTrace('ping-failed', { status }),
    });
    return () => {
      keepWarm.stop();
      keepWarmRef.current = null;
      stopKeepAlive();
    };
  }, [callStartedAt, sessionId, paused]);

  // ADR-0094: the model switched during the call (the overlay's chip or ⋮ Model row): its prompt cache is
  // empty, so warm it now, in the background, with the conversation sent so far, and the first answer
  // after the switch reads the cache instead of writing it. Not on the first render: the call's own
  // warm-up (Connect) covers the model it started with. warmInputRef already holds the new session: its
  // effect is declared above, so it runs first.
  // ADR-0095: a Groq session's Claude parts (screenshots, the fallback) use Haiku, so Fast and Groq share one
  // cache: switching between them needs no warm-up. ADR-0099: each Gemini model has a cache of its own,
  // so switching to one warms it (and Claude Haiku, its fallback).
  const modelNow = warmGroup(session.preferences.model);
  const warmedModel = useRef(modelNow);
  useEffect(() => {
    if (warmedModel.current === modelNow) return;
    warmedModel.current = modelNow;
    const latest = warmInputRef.current;
    keepWarmRef.current?.noteActivity();
    void warmSession(latest.session, latest.documents, {
      conversation: logRef.current.chunks,
      lessons: latest.lessons,
      // ADR-0083: the call's company instructions version, as its answers send it.
      callStartedAt,
      // ADR-0099: the call's id, as the call's answers send it.
      callId: callIdRef.current,
    });
  }, [modelNow, callStartedAt]);

  /**
   * Replaces one entry's fields.
   *
   * @param id     The entry's id.
   * @param fields Fields to change.
   */
  const update = useCallback((id: string, fields: Partial<AnswerEntry>) => {
    setEntries((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, ...fields } : entry)),
    );
  }, []);

  /**
   * Builds and streams an answer.
   *
   * @param mode               'answer', 'chat' or 'screenshot'.
   * @param options.typed      The typed question (chat, or about a screenshot).
   * @param options.image      The prepared screenshot (mode 'screenshot').
   * @param options.pressedAt  When the user pressed the key (default now; a screenshot passes the
   *                           time before it was taken, so the capture counts in the timings).
   * @param options.auto       True when Kite answers by itself (auto-answer); marked "Auto".
   * @param options.answerType The question type chosen on the answer card (a re-answer).
   * @param options.question   A re-answer's question, used instead of picking one.
   */
  const ask = useCallback(
    (
      mode: AnswerEntry['mode'],
      options: {
        /** The typed question. */
        typed?: string;
        /** The prepared screenshot. */
        image?: string;
        /** Mac 1.8.1 / Windows 1.7.5: its small preview, for the card (memory only). */
        preview?: string;
        /** Mac 1.8.1 / Windows 1.7.5: the screen it came from, when the desktop app says. */
        screen?: ScreenshotScreen | null;
        /** When the user pressed the key. */
        pressedAt?: number;
        /** True when Kite answers by itself. */
        auto?: boolean;
        /** The question type chosen on the answer card. */
        answerType?: AnswerType;
        /** A re-answer's question, or a transcript bubble's words ("Answer this"). */
        question?: string;
        /** The speech a bubble's question came from ("Answer this"): guarded like Answer. */
        span?: SpeechSpan;
        /** v1.4: the transcript lines that make the question (auto-answer's choice, a rerun). */
        lineIds?: readonly string[];
        /** v1.4: the answer this one replaces, on the same card (a rerun or a continuation). */
        replaces?: string;
        /**
         * Batch D (P0-C, ADR-0079): a re-ask on a NEW card: the card whose question it asks again (the other
         * person went on into a new question, so that card's finished answer is kept).
         */
        rerunOf?: string;
        /**
         * Batch D (P1-G): an in-place re-ask that only finishes the same sentence: its card now answers that
         * whole sentence, so a later press does not answer the sentence's end again on a card of its own.
         */
        finishesSentence?: boolean;
        /** 1.5.1: what asked, for the call timing log (default: the key, or auto). */
        trigger?: AnswerTrigger;
        /**
         * 1.5.1 (ADR-0069): the transcript lines a screenshot's question came from: marked answered and
         * remembered by the repeat guard, so Answer does not ask the same speech again.
         */
        coveredLines?: readonly string[];
        /** ADR-0133: a key press's window (what both sides said since the last answer). */
        press?: PressWindow;
        /** ADR-0133: the questions an earlier card left on its "Also asked:" line, answered now. */
        alsoAsked?: string;
        /**
         * ADR-0132: an in-place update of a press's card: the card keeps its answer until the new answer's
         * first line is complete (no blank card, no notice).
         */
        smooth?: boolean;
        /**
         * ADR-0076 (E3 rule 3): exactly these words of the other person, chosen by newestQuestion.ts (a
         * press, an auto-answer or a re-ask). Sent as they are; not re-picked, not repeat-guarded.
         */
        exact?: {
          /** The words. Never logged. */
          text: string;
          /** Their lines. */
          lineIds: readonly string[];
          /** Their span (capture clock). */
          span: SpeechSpan;
          /** Whether some are still grey. */
          grey: boolean;
          /** How many words. */
          words: number;
          /** The press gave up waiting for the other side (rule 2). */
          incomplete?: boolean;
          /** Batch D (P1-G): part of their audio was lost around these words (a note on the card). */
          audioLost?: boolean;
        };
        /**
         * Batch C (P1-1): a speculative auto-answer: streamed into a card held hidden for
         * SPECULATIVE_HOLD_MS, cancelled silently when the other person goes on within it.
         */
        speculative?: boolean;
        /**
         * ADR-0101: a voice question. held: start it hidden (the dictation shows or cancels it);
         * speechEnd: when the user stopped speaking (Unix ms), for the timing trace.
         */
        voice?: {
          /** True to start it hidden. */
          held: boolean;
          /** When the user stopped speaking (Unix ms), or null. */
          speechEnd: number | null;
        };
        /**
         * ADR-0107: a screen-only screenshot (Ctrl+Shift+Enter or the Screenshot button): the request
         * carries the screen and the session only (core/answer/context.ts screenOnlyRequest()).
         */
        screenOnly?: boolean;
        /**
         * ADR-0107: this request asks again for an answer that came back with no text. A second empty reply
         * removes the card with a notice instead of asking a third time.
         */
        emptyRetry?: boolean;
        /** ADR-0157: send no "since the last answer" window (the silent retry of an empty reply). */
        noWindow?: boolean;
        /** ADR-0107: the press's trace id (the screenshot trace), kept on the card's timing entry. */
        traceId?: string;
      } = {},
    ): boolean => {
      const { typed, image, auto = false, answerType } = options;
      const keyPressAt = options.pressedAt ?? performance.now();
      // Offline: answers are paused (the banner says so); the transcript keeps going.
      if (!isOnline()) {
        setNotice(OFFLINE_TEXT);
        return false;
      }
      // Batch C (P1-1): any other request replaces a held speculative answer: it is cancelled and its
      // speech counts as unanswered again (first, so this request is built on the restored state).
      if (heldRef.current) hold.activity();
      // ADR-0101: and a held voice answer (a new voice ask is a new text, so the held one is wrong anyway).
      if (voiceHeldRef.current) {
        const heldVoice = voiceHeldRef.current;
        voiceHeldRef.current = null;
        heldVoice.cancel();
      }
      // Lines Claude found to be noise are not part of any later question (ADR-0043).
      const lines = transcript.lines().filter((line) => !noiseLinesRef.current.has(line.id));
      // 1.5.2 (ADR-0070): what was answered, by the ids the lines have now (a grey line's words may have
      // joined an earlier line).
      const { answeredLineIds, last: lastAnswered } = resolvedAnswered();
      if (
        mode === 'answer' &&
        !options.question &&
        !options.lineIds &&
        !lines.some((line) => line.speaker === 'them')
      ) {
        setNotice('Nothing from the other person yet. Type a question in Chat instead.');
        return false;
      }
      // v1.1.0 (ADR-0043): only real questions. A greeting or an instruction looks back to the last
      // real question; noise is reported once, and a second press on the same words sends them.
      // None of this spends a request. A bubble's "Answer this" and a typed question are always sent.
      let picked: PickedQuestion | null = null;
      // Whether the question comes from only part of the lines, so it must be passed on as it is.
      let partOfLines = false;
      // v1.4: the answer this one replaces on the same card (a rerun or a continuation), if any.
      let replaces = options.replaces;
      // 1.5.2: a press that answered words still grey (asked again on its card if the person goes on).
      let greyPress = false;
      // ADR-0133: what both sides said since the last answer, sent with a key press.
      let pressFor: PressWindow | undefined = options.press;
      if (mode === 'answer' && options.exact) {
        // ADR-0076: the words newestQuestion.ts chose, exactly.
        picked = {
          kind: 'question',
          selected: { text: options.exact.text, lineIds: [...options.exact.lineIds] },
          lookedBack: false,
        };
        partOfLines = true;
        greyPress = options.exact.grey;
      } else if (mode === 'answer' && options.lineIds && !options.question) {
        // Auto-answer chose the lines (core/answer/autoAnswer.ts): asked as they are.
        const chosen = lines.filter((line) => options.lineIds!.includes(line.id));
        if (chosen.length === 0) return false;
        picked = { kind: 'question', selected: asSelected(chosen), lookedBack: false };
        partOfLines = true;
      } else if (mode === 'answer' && !options.question) {
        // 1.5.2 (ADR-0070): the press rules live in core/answer/pressQuestion.ts (the newest question,
        // grey words included; a continuation on its card; talk about the call looks back).
        // ADR-0132: never waits for the other person to finish (their grey words are answered at once).
        const choice = choosePress({
          lines,
          answeredLineIds,
          last: lastAnswered,
          now: Date.now(),
        });
        picked =
          choice.kind === 'answer'
            ? {
                kind: 'question',
                selected: { text: choice.text, lineIds: choice.lineIds },
                lookedBack: choice.lookedBack,
              }
            : choice.kind === 'garbled'
              ? { kind: 'garbled', selected: { text: choice.text, lineIds: choice.lineIds } }
              : { kind: 'none' };
        if (choice.kind === 'answer') {
          partOfLines = choice.partOfLines;
          replaces = choice.replaces;
          greyPress = choice.grey;
          // ADR-0133: a new press (not a continuation on its card) sends the window too.
          if (!choice.replaces && !auto) {
            pressFor = pressWindow(lines, answeredEndRef.current, Date.now());
          }
        }
        if (picked.kind === 'none') {
          setNotice(NO_QUESTION_NOTICE);
          return false;
        }
        if (picked.kind === 'garbled') {
          if (garbledRef.current !== picked.selected.text) {
            garbledRef.current = picked.selected.text;
            setNotice(GARBLED_NOTICE);
            return false;
          }
        }
      }
      garbledRef.current = null;
      setNotice(null);
      // A question from Them is always for the call; the switch is for what the user types or
      // screenshots.
      const choice = mode === 'answer' ? 'auto' : chatTargetRef.current;
      const built = buildAnswerRequest({
        session,
        documents,
        lines,
        answers: finishedRef.current,
        mode,
        typedQuestion: typed,
        ...(image ? { image } : {}),
        now: Date.now(),
        callStartedAt,
        log: logRef.current,
        lessons,
        ...(choice !== 'auto' ? { target: choice } : {}),
        ...(answerType ? { answerType } : {}),
        ...(options.question ? { question: options.question } : {}),
        chunks: chunkIndex,
        ...(options.screenOnly ? { screenOnly: true } : {}),
        // ADR-0137: the call memory goes with every answer once there is one.
        ...(memoryRef.current.text ? { memory: memoryRef.current.text } : {}),
        // ADR-0138: who among the other side's people said each line, when there are several.
        voiceNames: voiceNamesRef.current,
        // ADR-0157: a key press sends everything said since the last answer; the model chooses what to answer.
        ...(mode === 'answer' && pressFor && options.noWindow !== true ? { press: pressFor } : {}),
        // Found by looking back past a greeting or an instruction: asked as it is.
        ...(picked?.kind === 'question' && (picked.lookedBack || partOfLines)
          ? { question: picked.selected.text }
          : {}),
      });
      // ADR-0166: a question to the assistant carries what the app knows about the meeting, as plain text.
      const extra =
        mode === 'chat' || (mode === 'screenshot' && !options.screenOnly)
          ? (assistantContextRef.current?.() ?? '')
          : '';
      if (extra) built.request.extraContext = extra.slice(0, MAX_EXTRA_CONTEXT_CHARS);
      // ADR-0107: the press's trace id goes to the server log, next to its own request id.
      if (options.traceId) built.request.traceId = options.traceId;
      // Answer is idempotent (v1.0.1): the shortcut, the overlay, auto-answer and a bubble's
      // "Answer this" can all fire for one question. Decided before anything changes (the log,
      // the cards). A re-answer with a chosen type (a question without a span) is a deliberate
      // new request and is not guarded.
      const pickedLines = picked ? picked.selected.lineIds : null;
      const span =
        options.exact?.span ??
        options.span ??
        ((pickedLines ?? built.selected?.lineIds)
          ? themSpan(lines, pickedLines ?? built.selected?.lineIds ?? [])
          : null);
      // v1.4: a rerun or a continuation is a deliberate new request for a longer question: not guarded.
      // ADR-0076: words chosen by newestQuestion.ts are new by construction (after the newest answered speech).
      const guarded =
        mode === 'answer' &&
        !replaces &&
        !options.exact &&
        (!options.question || options.span !== undefined);
      const lookedBack = picked?.kind === 'question' && picked.lookedBack;
      if (guarded) {
        const decision = repeatGuard.decide({
          question: built.request.question ?? '',
          streaming: runner.busy(),
          now: Date.now(),
          ...(span ? { span } : {}),
          ...(auto ? { auto: true } : {}),
          ...(lookedBack ? { lookedBack: true } : {}),
        });
        if (decision.kind === 'show') setShownId(decision.answerId);
        if (decision.kind !== 'answer') return false;
      }
      // Batch C (P1-1): a speculative answer (a new auto-answer, never a re-ask on a shown card) can be taken
      // back. What it changes below is noted first, so a cancel puts everything back as it was.
      // ADR-0101: or a voice question held hidden until the user has really finished.
      const voiceHeld = options.voice?.held === true && !replaces;
      const speculative =
        (options.speculative === true && mode === 'answer' && !replaces) || voiceHeld;
      // Batch D (P0-B, P0-C): a re-ask, in place (replaces) or on a new card (rerunOf).
      const reaskOf = replaces ?? options.rerunOf;
      const before = speculative
        ? {
            log: logRef.current,
            answeredEnd: answeredEndRef.current,
            ownEnd: ownEndRef.current,
            speechCard: speechCardRef.current,
            last: lastAnsweredRef.current,
            lines: new Set(answeredLinesRef.current),
            finished: finishedRef.current,
            labels: labelsRef.current,
            idleSince: idleSinceRef.current,
          }
        : null;
      logRef.current = built.log;
      keepWarmRef.current?.noteActivity();
      const entry: AnswerEntry = {
        // v1.4: a rerun keeps the card it replaces (same id), so one question has one card; a saved
        // row with this id is replaced when the new answer finishes (saveAnswer puts by id).
        id: replaces ?? crypto.randomUUID(),
        mode,
        ...(auto ? { auto: true } : {}),
        question:
          built.request.question ?? (mode === 'screenshot' ? DEFAULT_SCREENSHOT_QUESTION : ''),
        ...(image ? { thumbnail: image } : {}),
        // Mac 1.8.1 / Windows 1.7.5: the preview (a re-answer keeps its card's) and the screen, given, or from the
        // capture that made this image (Ctrl+Alt+Enter's capture comes back here as the image only).
        ...(() => {
          if (!image) return {};
          const shot = lastShotRef.current?.image === image ? lastShotRef.current : null;
          const screen = options.screen ?? shot?.screen ?? null;
          return {
            ...(options.preview ? { preview: options.preview } : {}),
            ...(screen ? { screen } : {}),
          };
        })(),
        fromLines: built.selected?.lineIds.length ?? 0,
        ...(mode === 'answer'
          ? (() => {
              // v1.3.2: Review and the downloads put the answer after the turn it answered.
              const sourceLineId = sourceLineOf(
                lines,
                pickedLines ?? built.selected?.lineIds,
                options.span,
              );
              return sourceLineId ? { sourceLineId } : {};
            })()
          : {}),
        text: '',
        status: 'streaming',
        askedAt: Date.now(),
        model: session.preferences.model,
        // ADR-0156: the card lays the answer out in the format chosen for the session.
        format: session.preferences.style.format,
        rating: null,
        note: '',
        // ADR-0123: typed, spoken as a voice question, or the user's own spoken question: their own words.
        ...(typed ? { yours: true as const } : {}),
        ...(options.exact?.incomplete ? { incomplete: true } : {}),
        ...(options.exact?.audioLost ? { audioLost: true } : {}),
        // ADR-0112: a silent retry is held hidden too, until its first words (onText below).
        ...(speculative || options.emptyRetry === true ? { held: true } : {}),
        // Batch D (P0-C): a new card that asks another card's question again.
        ...(!replaces && options.rerunOf ? { rerunOf: options.rerunOf } : {}),
      };
      lastAskedIdRef.current = entry.id;
      // ADR-0132: a press made while the other person was still speaking is watched for one update; any
      // other request ends a watch (an update itself replaces the watched card).
      if (mode === 'answer' && !auto && !replaces && rules === 'newest' && pressFor?.speaking) {
        pressWatchRef.current = {
          answerId: entry.id,
          pressedAt: Date.now(),
          from: pressFor.from,
          themWords: pressFor.themWords,
          themEnd: pressFor.themSpan?.end ?? Date.now(),
        };
      } else if (!replaces) pressWatchRef.current = null;
      // Mac 1.8.1 / Windows 1.7.5: the card's small preview, made after this function has started the request
      // (a task later), so it never delays the answer; the card shows the full image until it is ready.
      if (image && !entry.preview) {
        const cardId = entry.id;
        setTimeout(() => {
          void makePreview(image).then((preview) => {
            if (!preview) return;
            setEntries((current) =>
              current.map((old) =>
                old.id === cardId && old.thumbnail === image ? { ...old, preview } : old,
              ),
            );
          });
        }, 0);
      }
      // ADR-0112: any other request cancels a silent retry still running (the runner stops it), so it is
      // no longer waited for.
      setRetryingId(options.emptyRetry === true ? entry.id : null);
      // ADR-0107: the screenshot trace links the press to its card (ids only).
      if (options.traceId) {
        callTimings.noteTrace('screenshot-card', {
          traceId: options.traceId,
          answerId: entry.id,
          emptyRetry: options.emptyRetry === true,
        });
      }
      // A new answer cancels the one still streaming (the runner does; mark it here). A rerun takes
      // the place of the answer it replaces.
      setEntries((current) => {
        // ADR-0132: an in-place update keeps the card's answer, type and question until its new first line.
        const kept = options.smooth
          ? current.find((old) => old.id === entry.id && old.text.trim() !== '')
          : undefined;
        const shown: AnswerEntry = kept
          ? {
              ...entry,
              text: kept.text,
              ...(kept.meta ? { meta: kept.meta } : {}),
              ...(kept.cleanQuestion ? { cleanQuestion: kept.cleanQuestion } : {}),
            }
          : entry;
        return [
          ...current
            .filter((old) => old.id !== entry.id)
            .map((old) =>
              old.status === 'streaming' ? { ...old, status: 'cancelled' as const } : old,
            ),
          shown,
        ];
      });
      // ADR-0132: true while an in-place update still shows the card's earlier answer.
      let keepingEarlier = options.smooth === true;
      // Batch C (P1-1): a held answer is shown when its hold ends (the hold's show below).
      if (!speculative) setShownId(entry.id);
      // Batch D (P0-C): the answer streaming now (an "in place" re-ask is allowed while it still streams).
      streamingIdRef.current = entry.id;
      // Batch D (P1-G): restored if Claude finds nothing to answer in an auto-answer's words (below), so a
      // press on those words still answers them.
      const ownEndBefore = ownEndRef.current;
      // ADR-0154: what this answer marks as answered for the next press, as it was before, so a reply that shows
      // no answer (an error, no answer text, or "nothing to answer") gives the speech back: the next press asks it
      // again instead of showing the failed card ("Showing the earlier answer"). Auto-answer's own mark
      // (answeredEndRef) stays, so auto-answer never asks a failing question again by itself.
      const marksBefore = {
        ownEnd: ownEndRef.current,
        speechCard: speechCardRef.current,
        last: lastAnsweredRef.current,
        lines: new Set(answeredLinesRef.current),
      };
      // ADR-0154 (ADR-0147 kept): an in-place update of a card that already showed a real answer leaves that
      // question answered, whatever the update's reply does.
      const hadAnswer =
        replaces !== undefined && finishedRef.current.some((answer) => answer.id === replaces);
      if (
        span &&
        (guarded || replaces || options.exact || (mode === 'screenshot' && options.coveredLines))
      ) {
        // ADR-0076 (E3 rule 3): the newest answered speech ends here (or later).
        answeredEndRef.current = Math.max(answeredEndRef.current ?? span.end, span.end);
        // Batch D (P1-G): speech answered on a card of its own (not by replacing a card in place, unless the
        // re-ask only finished the same sentence).
        if (mode === 'answer' && (!replaces || options.finishesSentence === true)) {
          ownEndRef.current = Math.max(ownEndRef.current ?? span.end, span.end);
        }
        if (mode === 'answer') speechCardRef.current = entry.id;
        repeatGuard.remember(span, entry.id, Date.now());
        setAnsweredSpans((current) => [
          ...current.filter((item) => item.answerId !== entry.id),
          { span, answerId: entry.id },
        ]);
      }
      for (const id of pickedLines ?? options.coveredLines ?? []) answeredLinesRef.current.add(id);
      if (mode === 'answer' && span && pickedLines) {
        // Batch D (P0-B): a re-ask keeps the ORIGINAL answer's anchor, words and grey/auto kind, and counts
        // itself, so the rule-6 window never moves forward and a card is asked again at most MAX_REASKS times.
        const previous = lastAnsweredRef.current;
        const original = reaskOf && previous?.answerId === reaskOf ? previous : null;
        const words =
          options.exact?.words ??
          wordCount(
            lines
              .filter((line) => pickedLines.includes(line.id))
              .map((line) => line.text)
              .join(' '),
          );
        lastAnsweredRef.current = {
          answerId: entry.id,
          lineIds: pickedLines,
          end: span.end,
          start: span.start,
          askedAt: Date.now(),
          auto: original ? original.auto : auto,
          ...((original ? original.grey : greyPress && !auto && !(pressFor && rules === 'newest'))
            ? { grey: true }
            : {}),
          words,
          anchorStart: original
            ? (original.anchorStart ?? original.start ?? span.start)
            : span.start,
          anchorEnd: original ? (original.anchorEnd ?? original.end) : span.end,
          // ADR-0132: a press on the newest rules is updated by its watch, never by rule 6.
          reasks: original
            ? (original.reasks ?? 0) + 1
            : pressFor && rules === 'newest' && !auto
              ? MAX_REASKS
              : 0,
          ...(original
            ? original.askedText !== undefined
              ? { askedText: original.askedText }
              : {}
            : options.exact
              ? { askedText: options.exact.text }
              : {}),
        };
      }
      // ADR-0154: this answer's place in the order of marks (a later answer's marks are never undone by this one).
      markGenRef.current += 1;
      const markGen = markGenRef.current;
      let pressMarksUndone = false;
      /**
       * ADR-0154: no answer was shown for this speech: the next press asks it again. The press's marks go back to
       * how they were (unless a later answer has marked since), the repeat guard forgets it, and (unless keepOwn:
       * a silent retry of the same card follows) so do the user's own lines it answered.
       *
       * @param why     'error', 'empty' or 'none' (for the call log).
       * @param keepOwn True when a silent retry on the same card follows (it keeps the user's lines answered).
       */
      const unmark = (why: 'error' | 'empty' | 'none', keepOwn = false) => {
        if (hadAnswer) return;
        if (!pressMarksUndone) {
          pressMarksUndone = true;
          if (markGenRef.current === markGen) {
            ownEndRef.current = marksBefore.ownEnd;
            if (speechCardRef.current === entry.id) speechCardRef.current = marksBefore.speechCard;
            if (lastAnsweredRef.current?.answerId === entry.id) {
              lastAnsweredRef.current = marksBefore.last;
            }
            answeredLinesRef.current = marksBefore.lines;
          }
          repeatGuard.forget(entry.id);
          setAnsweredSpans((current) => current.filter((item) => item.answerId !== entry.id));
          callTimings.noteTrace('unanswered', { answerId: entry.id, why });
        }
        if (keepOwn) return;
        const own = ownUndoRef.current.get(entry.id);
        if (!own) return;
        ownUndoRef.current.delete(entry.id);
        for (const id of own.lineIds) {
          if (ownAnsweredRef.current.get(id) === entry.id) ownAnsweredRef.current.delete(id);
        }
        if (ownAnsweredUntilRef.current === own.until) ownAnsweredUntilRef.current = own.before;
      };
      // Kept here as well as in state: the answer's end needs them in the same tick.
      let meta: AnswerMeta | undefined;
      let cleanQuestion: string | undefined;
      // 1.5.1 (ADR-0069): Claude's "nothing to answer" types, and small talk that Kite found by itself:
      // auto-answer never puts a card up for "how are you doing?" (a press still gets its answer).
      const dropped = (type: AnswerType | undefined) =>
        isNoAnswer(type) || (auto && type === 'smalltalk');
      // 1.5.1: the call timing log (ids and times only). 1.5.2 (ADR-0070): a rerun gets an entry of its own
      // (the card's first request keeps its times), and the log says whether the words were still grey and
      // whether auto-answer asked at the pause.
      const sentWall = Date.now();
      const timingId = replaces ? `${entry.id}~${sentWall}` : entry.id;
      const greyWords = lines.some(
        (line) => !line.final && (pickedLines ?? built.selected?.lineIds ?? []).includes(line.id),
      );
      callTimings.noteAnswer({
        answerId: timingId,
        ...(greyWords ? { grey: true } : {}),
        ...(greyWords && auto ? { early: true } : {}),
        // Batch D (P0-C): a re-ask on a new card is linked to the card it asks again, too.
        ...(reaskOf ? { rerunOf: reaskOf } : {}),
        trigger:
          options.trigger ??
          (auto ? 'auto' : options.span ? 'answer-this' : mode === 'chat' ? 'chat' : 'hotkey'),
        mode,
        askedAt: Math.round(sentWall - (performance.now() - keyPressAt)),
        // ADR-0101: a voice question's end of speech, so the trace shows stop speaking → sent → first word.
        speechEnd: span?.end ?? options.voice?.speechEnd ?? null,
        sentAt: sentWall,
        status: 'streaming',
        bytes: JSON.stringify(built.request).length,
        // Batch C (P2-1): how many document parts went with it (a count only).
        documentChunks: built.request.documentChunks?.length ?? 0,
        // ADR-0094: the model tier asked for (the server's own replaces it when the answer finishes).
        model: entry.model,
        // ADR-0076 (timing trace): which lines and how many words were asked (ids and counts only).
        ...(pickedLines ? { lineIds: [...pickedLines] } : {}),
        ...(span ? { span: { start: span.start, end: span.end } } : {}),
        ...(options.exact ? { askedWords: options.exact.words } : {}),
        ...(options.exact?.incomplete ? { incomplete: true } : {}),
        ...(speculative ? { speculative: true } : {}),
      });
      if (speculative && before) {
        const askedIds = pickedLines ?? [];
        const held = {
          answerId: entry.id,
          asked: {
            lineIds: askedIds,
            end: span?.end ?? sentWall,
            lineWords: wordCount(
              lines
                .filter((line) => askedIds.includes(line.id))
                .map((line) => line.text)
                .join(' '),
            ),
          },
          show: () => {
            update(entry.id, { held: false });
            setShownId(entry.id);
            const finish = heldFinish.current.get(entry.id);
            heldFinish.current.delete(entry.id);
            finish?.();
          },
          cancel: () => {
            // Silently: the request stops, the card never existed, the speech is unanswered again.
            runner.cancel();
            heldFinish.current.delete(entry.id);
            logRef.current = before.log;
            answeredEndRef.current = before.answeredEnd;
            ownEndRef.current = before.ownEnd;
            if (streamingIdRef.current === entry.id) streamingIdRef.current = null;
            speechCardRef.current = before.speechCard;
            lastAnsweredRef.current = before.last;
            answeredLinesRef.current = before.lines;
            finishedRef.current = before.finished;
            labelsRef.current = before.labels;
            idleSinceRef.current = before.idleSince;
            repeatGuard.forget(entry.id);
            setAnsweredSpans((current) => current.filter((item) => item.answerId !== entry.id));
            setEntries((current) => current.filter((candidate) => candidate.id !== entry.id));
            callTimings.noteAnswer({ answerId: timingId, status: 'cancelled', doneAt: Date.now() });
            cancelEpochRef.current += 1;
          },
        };
        if (voiceHeld) {
          // ADR-0101: the dictation shows it (voiceShow) or cancels it (voiceCancel); no timer here.
          voiceHeldRef.current = { answerId: entry.id, show: held.show, cancel: held.cancel };
          callTimings.noteTrace('voice', { state: 'held', answerId: entry.id });
        } else {
          heldRef.current = held;
          callTimings.noteTrace('speculative', { state: 'sent', answerId: entry.id });
        }
      }
      if (speculative && before && !voiceHeld) {
        hold.start(entry.id, {
          onShow: () => {
            const held = heldRef.current;
            if (held?.answerId !== entry.id) return;
            heldRef.current = null;
            held.show();
          },
          onCancel: () => {
            const held = heldRef.current;
            if (held?.answerId !== entry.id) return;
            heldRef.current = null;
            held.cancel();
          },
        });
      }
      /**
       * Runs an answer's finishing work now, or (Batch C, P1-1) when its card is shown, while it is held.
       *
       * @param finish The work.
       */
      const whenShown = (finish: () => void) => {
        if (hold.holding(entry.id) || voiceHeldRef.current?.answerId === entry.id) {
          heldFinish.current.set(entry.id, finish);
        } else finish();
      };
      let retries = 0;
      let firstWordLogged = false;
      // ADR-0112: whether this silent retry's card has been shown (with its first words).
      let retryShown = false;
      /** ADR-0112: this request no longer keeps the panel waiting for a silent retry. */
      const endRetry = () => {
        setRetryingId((current) => (current === entry.id ? null : current));
      };
      // ADR-0156, ADR-0158: the text the card shows and saves: no Tip lines, and no invented promise (sending
      // something later, a follow-up) unless the session's own instructions or documents speak of follow-ups.
      const keepPromises = promisesAllowed([
        session.instructions,
        ...documents.map((document) => document.text),
      ]);
      const shownText = (raw: string, finished: boolean) =>
        cleanLiveAnswer(raw, { finished, keepPromises });
      // ADR-0173: nobody but the user and the assistant has been heard in this call. ADR-0175: a few stray words on the
      // other side's channel (a system sound, words invented from silence) no longer count as being heard.
      const onOwn = heardOnlyUser(lines);
      let saidNone = false;
      // ADR-0193: a protocol v2 reply sends its label twice: a provisional one before the first word (the moment and
      // the reader), then the final one from its trailing machine line. Set once the first has been applied.
      let provisionalSeen = false;
      // ADR-0099: the call's id goes with the request (nothing reads it since ADR-0163).
      // ADR-0101: a voice question is marked spoken (the prompt says speech recognition wrote it).
      const sent = {
        ...built.request,
        ...(callId ? { callId } : {}),
        ...(options.voice ? { spoken: true } : {}),
        // ADR-0173: on one's own with the assistant (nobody else was heard), the second try of a question that came
        // back empty says that a reply is waited for: in a role-play the user's line asks nothing, so the model wrote
        // its hidden lines alone, twice. ADR-0175: the first try says it too (5 of 18 first tries came back empty in
        // the developer's next practice test), so a role-play line gets its reply at once.
        ...(mode === 'chat' && onOwn ? { mustReply: true } : {}),
      };
      runner.run(sent, keyPressAt, {
        // ADR-0076 (timing trace): the request's phases.
        onPhase: (phase, at) =>
          callTimings.noteAnswer({
            answerId: timingId,
            ...(phase === 'body-ready'
              ? { bodyReadyAt: at }
              : phase === 'fetch'
                ? { fetchAt: at }
                : { headersAt: at }),
          }),
        onRetry: () => {
          retries += 1;
          callTimings.noteAnswer({ answerId: timingId, retries });
        },
        onQuestion: (received) => {
          cleanQuestion = received;
          update(entry.id, { cleanQuestion });
        },
        // ADR-0188: the server is looking the question up on the web first.
        onStatus: () => update(entry.id, { checking: true }),
        onMeta: (received) => {
          // ADR-0193: protocol v2's first label (it carries the moment) lays the card out before the first word. It
          // is never garbled or none, and it is not remembered as the question's type: the final label (the second
          // meta, from the reply's machine line) goes through the rules below as any other reply's label does.
          if (received.moment !== undefined && !provisionalSeen) {
            provisionalSeen = true;
            meta = { ...received };
            callTimings.noteAnswer({ answerId: timingId, metaAt: Date.now() });
            update(entry.id, { meta });
            return;
          }
          // A steady label (v1.0.1): the same question keeps its first type, and a clearly
          // technical question is not shown as behavioural or small talk. A type the user chose
          // on the card (answerType) is shown as chosen.
          // Not a screenshot's: the same words go with a different screen each time.
          // ADR-0107: a screenshot is never "garbled" or "none": its card must stay (removing it showed the
          // previous screenshot's answer in its place). Such a reply is shown as an unreadable screen.
          // ADR-0144: the user's own question (typed, spoken, or a voice question: mode 'chat') always asks the
          // assistant something, so a first reply saying "nothing to answer" is not taken. It stays unlabelled,
          // and with no answer text it is asked again once, silently, as an empty reply is (ADR-0112). Measured
          // on production 30 Nov 2026: the fast model labelled "Tell me a fun fact about octopuses." none, with no
          // text, in 3 of 8 runs. A second "none" is dropped as before.
          // ADR-0173: on one's own with the assistant the second "none" is not taken either: whatever text came with it
          // is shown, and without any the notice says there was nothing to answer (onDone).
          if (
            mode === 'chat' &&
            received.type === 'none' &&
            (options.emptyRetry !== true || onOwn)
          ) {
            saidNone = true;
            callTimings.noteTrace('own-none', { answerId: entry.id });
            return;
          }
          const type =
            mode === 'screenshot' && isNoAnswer(received.type)
              ? 'unreadable'
              : answerType || isNoAnswer(received.type) || mode === 'screenshot'
                ? received.type
                : settleAnswerType(entry.question, received.type, labelsRef.current);
          meta = { ...received, type };
          // ADR-0193: a v2 reply's label time is its first (provisional) label's.
          if (!provisionalSeen) callTimings.noteAnswer({ answerId: timingId, metaAt: Date.now() });
          if (dropped(type)) callTimings.noteAnswer({ answerId: timingId, status: 'none' });
          if (dropped(type) && type !== 'garbled') {
            // ADR-0154: no answer was shown, so the speech is not answered: the next press asks it again
            // (before ADR-0154 a press after "Nothing to answer" only said "Nothing new to answer").
            unmark('none');
          } else if (dropped(type)) {
            // ADR-0076: no card is left for this speech, so a later press has none to show.
            if (speechCardRef.current === entry.id) speechCardRef.current = null;
            // Batch D (P1-G): auto-answer put no card up for these words, so a press must still answer them.
            if (auto && lastAnsweredRef.current?.answerId === entry.id) {
              ownEndRef.current = ownEndBefore;
            }
          }
          // Claude could not make sense of the words either (ADR-0043): no answer to show. The
          // entry goes, and the user gets the same notice as when the rules catch it first (those words are
          // noise from then on).
          // v1.4 (ADR-0065): or the words ask nothing ("can you repeat that?", a remark). The entry goes
          // the same way; a press of Answer gets a short notice, auto-answer stays silent. ADR-0154: a later
          // press asks those words again (above).
          if (dropped(type)) {
            endRetry();
            // Batch C (P1-1): nothing to show, so nothing to hold either.
            if (hold.holding(entry.id)) {
              hold.drop();
              heldRef.current = null;
              heldFinish.current.delete(entry.id);
            }
            // ADR-0101: a held voice answer the same way.
            if (voiceHeldRef.current?.answerId === entry.id) {
              voiceHeldRef.current = null;
              heldFinish.current.delete(entry.id);
            }
            setEntries((current) => current.filter((candidate) => candidate.id !== entry.id));
            setAnsweredSpans((current) => current.filter((item) => item.answerId !== entry.id));
            setShownId(null);
            if (type === 'garbled') {
              setNotice(GARBLED_NOTICE);
              for (const id of pickedLines ?? built.selected?.lineIds ?? []) {
                noiseLinesRef.current.add(id);
              }
            } else if (!auto) {
              setNotice(NOTHING_TO_ANSWER_NOTICE);
            }
            return;
          }
          if (entry.question.trim() !== '' && mode !== 'screenshot') {
            labelsRef.current = [...labelsRef.current, { question: entry.question, type }];
          }
          update(entry.id, { meta });
        },
        onText: (raw) => {
          const text = shownText(raw, false);
          if (!firstWordLogged) {
            firstWordLogged = true;
            callTimings.noteAnswer({ answerId: timingId, firstWordAt: Date.now() });
          }
          if (dropped(meta?.type)) return;
          if (keepingEarlier) {
            // ADR-0132: the earlier answer stays until the new answer line is complete, then it is swapped
            // whole (its question shows the new words until the new clean question arrives).
            if (!text.trimStart().includes('\n')) return;
            keepingEarlier = false;
            update(entry.id, { text, cleanQuestion: '' });
            return;
          }
          if (options.emptyRetry === true && !retryShown) {
            // ADR-0112: a silent retry's card appears with its first words.
            retryShown = true;
            endRetry();
            update(entry.id, { text, held: false });
          } else update(entry.id, { text });
        },
        onDone: (raw, done, timeline) => {
          // ADR-0156: an answer that was only a Tip line has no text left, so it is asked again like an empty one.
          const text = shownText(raw, true);
          endRetry();
          idleSinceRef.current = Date.now();
          if (streamingIdRef.current === entry.id) streamingIdRef.current = null;
          if (!dropped(meta?.type)) {
            callTimings.noteAnswer({ answerId: timingId, status: 'done', doneAt: Date.now() });
          }
          // ADR-0076 (timing trace): the server's timings and the cache token counts (numbers only).
          callTimings.noteAnswer({
            answerId: timingId,
            ...(done.serverMs
              ? { serverMs: { ...(done.serverMs as unknown as Record<string, number>) } }
              : {}),
            cacheRead: done.usage?.cache_read_input_tokens ?? 0,
            cacheWrite: done.usage?.cache_creation_input_tokens ?? 0,
            inputTokens: done.usage?.input_tokens ?? 0,
            // ADR-0094: the tier that really answered, as the server says (ADR-0095: and a Groq fallback;
            // ADR-0099: and which model fell back).
            ...(done.model ? { model: done.model } : {}),
            ...(done.fallback ? { fallback: done.fallback, fallbackFrom: entry.model } : {}),
          });
          // Not an answer: nothing to keep, send later or save.
          if (options.traceId) {
            callTimings.noteTrace('screenshot-done', {
              traceId: options.traceId,
              answerId: entry.id,
              type: meta?.type ?? 'none',
              empty: text.trim() === '',
            });
          }
          if (dropped(meta?.type)) return;
          // ADR-0107: a card never stays empty. A reply with no answer text (only its hidden lines) is asked
          // again once on the same card; a second empty reply removes the card with a notice.
          // ADR-0112: for every kind of question (typed, spoken, screenshot, auto), and a reply the server
          // stopped on a copied template comes here the same way (no text, done.templated). The retry is
          // silent: no card shows until its first words (core/answer/finishedReply.ts decides).
          const action = finishedReplyAction(text, done, options.emptyRetry === true);
          if (action !== 'show') {
            callTimings.noteTrace('empty-answer', {
              answerId: entry.id,
              retry: options.emptyRetry === true,
              ...(done.templated ? { templated: true } : {}),
            });
            // Flags and ids only, never text.
            console.info('answer: no answer text', {
              sessionId: session.id,
              answerId: entry.id,
              mode,
              retry: options.emptyRetry === true,
              templated: done.templated === true,
            });
            // ADR-0154: no answer text was shown: the speech is not answered. A silent retry on the same card
            // marks it again itself (and keeps the user's own lines answered meanwhile).
            unmark('empty', action === 'retry');
            const asked =
              action === 'retry' &&
              askAgainRef.current(mode, {
                ...options,
                pressedAt: keyPressAt,
                replaces: entry.id,
                emptyRetry: true,
                noWindow: true,
              });
            if (!asked) {
              // ADR-0154: no retry went out after all: the user's own lines are given back too.
              unmark('empty');
              setEntries((current) => current.filter((candidate) => candidate.id !== entry.id));
              setAnsweredSpans((current) => current.filter((item) => item.answerId !== entry.id));
              setShownId(null);
              // ADR-0112: a retry that could not be sent (offline, for example) keeps the notice ask() set.
              if (action === 'give-up') {
                setNotice(saidNone ? NOTHING_TO_ANSWER_NOTICE : EMPTY_ANSWER_NOTICE);
              } else setNotice((current) => current ?? EMPTY_ANSWER_NOTICE);
            }
            return;
          }
          // Batch C (P1-1): an answer that finished while still held is kept and saved once it is shown
          // (never when it is cancelled).
          whenShown(() => {
            // No model call: plain text matching (ADR-0030).
            const claims = needsClaimCheck(meta, mode)
              ? checkClaims(
                  text,
                  buildClaimCorpus(
                    claimSources(session, documents, transcript.lines(), entry.question),
                  ),
                ).map((claim) => claim.text)
              : [];
            const finished: AnswerEntry = {
              ...entry,
              // Finishing runs only once the card shows.
              held: false,
              text,
              status: 'done',
              timeline,
              usage: done.usage,
              // ADR-0094: the tier that really answered (saved with the answer).
              model: done.model ?? entry.model,
              ...(meta ? { meta } : {}),
              ...(cleanQuestion ? { cleanQuestion } : {}),
              ...(claims.length > 0 ? { claims } : {}),
              // ADR-0121: the reply reached its output limit; the card says its end is missing.
              ...(done.cutOff ? { cutOff: true as const } : {}),
            };
            update(entry.id, finished);
            finishedRef.current = [
              ...finishedRef.current,
              {
                id: entry.id,
                mode,
                question: entry.question,
                text,
                askedAt: entry.askedAt,
                ...(meta?.target === 'kite' ? { target: 'kite' as const } : {}),
              },
            ];
            console.info('answer: done', {
              sessionId: session.id,
              answerId: entry.id,
              mode,
              model: done.model ?? entry.model,
              ...(done.fallback ? { fallback: done.fallback } : {}),
              ...timeline,
              cacheRead: done.usage.cache_read_input_tokens,
              cacheWrite: done.usage.cache_creation_input_tokens,
              input: done.usage.input_tokens,
              output: done.usage.output_tokens,
            });
            // Saved even when "Save transcript" is off (StoredAnswer in core/storage/types.ts).
            storeRef.current
              .save(toStored(finished, session.id, callStartedAt, callId))
              .catch(() => setSaveFailed(true));
          });
        },
        onError: (failure) => {
          endRetry();
          idleSinceRef.current = Date.now();
          if (streamingIdRef.current === entry.id) streamingIdRef.current = null;
          callTimings.noteAnswer({ answerId: timingId, status: 'error', doneAt: Date.now() });
          // ADR-0154: the card shows the error, not an answer: the next press asks the same speech again
          // (before ADR-0154 it showed this failed card again: "Showing the earlier answer").
          unmark('error');
          const shown = answerFailureText(failure);
          update(entry.id, {
            // ADR-0112: a silent retry that failed shows its card with the error (never hidden for good).
            ...(options.emptyRetry === true ? { held: false } : {}),
            status: 'error',
            error: shown.text,
            unavailable: shown.unavailable,
            ...(shown.problem ? { problem: shown.problem } : {}),
          });
          console.warn('answer: failed', {
            sessionId: session.id,
            answerId: entry.id,
            code: failure.code,
          });
        },
      });
      return true;
    },
    [
      session,
      documents,
      lessons,
      transcript,
      callStartedAt,
      callId,
      runner,
      repeatGuard,
      update,
      resolvedAnswered,
      hold,
      chunkIndex,
      rules,
      setNotice,
    ],
  );

  /**
   * ADR-0076 (E3 rules 3, 4, 7, 8): what a press does once the other side is caught up: a new card for the
   * newest unanswered speech, or a notice saying what happened. Every decision goes to the timing trace.
   *
   * @param trigger    What asked (the key or a button).
   * @param keyPressAt When the key was pressed (performance.now()).
   * @param incomplete True when the press gave up waiting (rule 2).
   */
  const decideNewest = useCallback(
    (trigger: AnswerTrigger, keyPressAt: number, incomplete: boolean) => {
      const decided = (decision: string, extra: Record<string, number | boolean> = {}) =>
        callTimings.noteTrace('press-decision', { decision, trigger, ...extra });
      const lines = transcript.lines().filter((line) => !noiseLinesRef.current.has(line.id));
      if (!lines.some((line) => line.speaker === 'them' && !line.gap)) {
        setNotice('Nothing from the other person yet. Type a question in Chat instead.');
        decided('nothing-new');
        return;
      }
      // Batch D (P1-G): a press answers everything after the speech answered on cards of their own, so words
      // a re-ask took into an earlier card's question get a card of their own now.
      const choice = chooseNewest({
        lines,
        answeredEnd: ownEndRef.current,
        lastAnswerId: speechCardRef.current,
        now: Date.now(),
      });
      if (choice.kind === 'answer') {
        // Covered by a re-ask (in place) but not by a card of its own: answered again, on its own card.
        const afterReask = (answeredEndRef.current ?? Number.NEGATIVE_INFINITY) > choice.span.start;
        const sent = ask('answer', {
          pressedAt: keyPressAt,
          trigger,
          exact: {
            text: choice.text,
            lineIds: choice.lineIds,
            span: choice.span,
            grey: choice.grey,
            words: choice.words,
            ...(incomplete ? { incomplete: true } : {}),
            ...(choice.audioLost ? { audioLost: true } : {}),
          },
          press: choice.window,
        });
        if (sent) lastPressEndRef.current = choice.span.end;
        decided(sent ? 'sent' : 'not-sent', {
          words: choice.words,
          segments: choice.segments,
          grey: choice.grey,
          incomplete,
          ...(choice.audioLost ? { audioLost: true } : {}),
          ...(afterReask ? { afterReask: true } : {}),
        });
        return;
      }
      if (choice.kind === 'show-existing') {
        const streaming = runner.busy() && lastAnsweredRef.current?.answerId === choice.answerId;
        // ADR-0133: nothing new was said, and that card left questions on its "Also asked:" line: this press
        // answers them, on a new card (which becomes the card a later press looks at).
        const earlier = streaming
          ? undefined
          : finishedRef.current.find((answer) => answer.id === choice.answerId);
        const alsoAsked = earlier ? splitAnswer(earlier.text, true).alsoAsked : '';
        if (alsoAsked) {
          const sent = ask('answer', {
            pressedAt: keyPressAt,
            trigger,
            question: alsoAsked,
            alsoAsked,
            press: pressWindow(lines, ownEndRef.current, Date.now()),
          });
          if (sent) speechCardRef.current = lastAskedIdRef.current;
          decided(sent ? 'also-asked' : 'not-sent');
          return;
        }
        setShownId(choice.answerId);
        // Batch D (P1-G): when that card answered their words since the user's last press (auto-answer did),
        // it IS the answer to this press: shown with no notice. "Nothing new" only when nothing was said
        // since the last press.
        const answersNewWords =
          (ownEndRef.current ?? Number.NEGATIVE_INFINITY) >
          (lastPressEndRef.current ?? Number.NEGATIVE_INFINITY);
        setNotice(
          // ADR-0148: every press says what it did; this one used to show the card with no word.
          streaming
            ? ALREADY_ANSWERING_NOTICE
            : answersNewWords
              ? ALREADY_ANSWERED_NOTICE
              : SHOWING_EARLIER_NOTICE,
        );
        lastPressEndRef.current = ownEndRef.current;
        decided(
          streaming ? 'ignored-streaming' : answersNewWords ? 'shown-answer' : 'shown-existing',
        );
        return;
      }
      setNotice(choice.kind === 'gap' ? GAP_NOTICE : nothingNewNotice(isMacComputer()));
      decided(choice.kind === 'gap' ? 'gap' : 'nothing-new');
    },
    [ask, runner, transcript, setNotice],
  );

  /**
   * A press under the 'newest' rules (ADR-0076). ADR-0132: it no longer waits for the other side to be
   * transcribed up to the press (ADR-0076 rule 2, up to 300 ms, with "Finishing the question…"): it answers
   * at once with the words there are, grey ones included, and a press made while the other person was still
   * speaking is updated once on its card when they go on (the watch below).
   *
   * @param trigger What asked.
   */
  const pressNewest = useCallback(
    (trigger: AnswerTrigger) => {
      const keyPressAt = performance.now();
      callTimings.noteTrace('press', { trigger });
      if (!isOnline()) {
        setNotice(OFFLINE_TEXT);
        callTimings.noteTrace('press-decision', { decision: 'offline', trigger });
        return;
      }
      // Batch C (P1-1): the user wants the answer being held: it shows at once (its speech is answered, so
      // the press below says "Already answering" unless something newer was said).
      if (hold.release())
        callTimings.noteTrace('press-decision', { decision: 'released', trigger });
      decideNewest(trigger, keyPressAt, false);
    },
    [decideNewest, hold, setNotice],
  );

  // Batch C (P1-1): a held speculative answer is cancelled when the other person goes on: new words in the
  // transcript, or (Flux) their turn resumed.
  useEffect(
    () =>
      transcript.subscribe(() => {
        const held = heldRef.current;
        if (held && themWentOn(transcript.lines(), held.asked)) hold.activity();
      }),
    [transcript, hold],
  );
  const themTurns = input.themTurns;
  useEffect(() => {
    if (!themTurns) return;
    return themTurns((event) => {
      if (event === 'resumed' && heldRef.current) hold.activity();
    });
  }, [themTurns, hold]);

  // 1.5.2 (ADR-0070): a press waiting for the question is tried again whenever the transcript changes (the
  // grey line grows into a question, or ends), and once more when PRESS_WAIT_MS is up (the timer in ask).
  // ADR-0107: an empty answer is asked again through the latest ask() (a ref, so the answer's own handlers,
  // created by an earlier render, never call a stale one).
  useEffect(() => {
    askAgainRef.current = (mode, options) =>
      // The options are the first request's own (typed loosely only to pass them through).
      ask(mode, options as Parameters<typeof ask>[1]);
  });
  // ADR-0132: the watched press is looked at on every transcript change and every 250 ms (its turn ends by
  // a pause, which no transcript change announces). Through a ref, so it always calls the latest ask().
  useEffect(() => {
    checkWatchRef.current = () => {
      const watch = pressWatchRef.current;
      if (!watch) return;
      const lines = transcript.lines().filter((line) => !noiseLinesRef.current.has(line.id));
      const due = pressUpdateDue(watch, lines, Date.now());
      if (due.kind === 'wait') return;
      pressWatchRef.current = null;
      const span = due.kind === 'update' ? due.window.themSpan : null;
      callTimings.noteTrace('press-update', {
        decision: due.kind === 'update' ? 'update' : due.reason,
        ...(due.kind === 'update' ? { words: due.window.themWords } : {}),
      });
      if (due.kind !== 'update' || !span) return;
      // Once, in place, with no notice: the card keeps its answer until the new answer line is complete.
      ask('answer', {
        trigger: 'rerun',
        replaces: watch.answerId,
        finishesSentence: true,
        smooth: true,
        press: due.window,
        exact: {
          text: due.window.themText,
          lineIds: due.window.themLineIds,
          span,
          grey: false,
          words: Math.min(due.window.themWords, MAX_NEWEST_WORDS),
        },
      });
    };
  });
  useEffect(() => {
    const unsubscribe = transcript.subscribe(() => checkWatchRef.current());
    const timer = setInterval(() => checkWatchRef.current(), 250);
    return () => {
      unsubscribe();
      clearInterval(timer);
    };
  }, [transcript]);
  // A new call, or End: nothing is watched any more.
  useEffect(
    () => () => {
      pressWatchRef.current = null;
    },
    [callStartedAt, sessionId],
  );
  // ADR-0137: the call memory is updated in the background (never at a key press, so an answer never waits
  // for it): every 15 s the rules in core/answer/callMemory.ts decide whether enough was said since the last
  // update. A new call starts with an empty memory.
  useEffect(() => {
    memoryRef.current = emptyMemory();
    let stopped = false;
    const timer = setInterval(() => {
      const state = memoryRef.current;
      const lines = transcript.lines().filter((line) => !noiseLinesRef.current.has(line.id));
      const due = memoryDue(state, lines, Date.now());
      if (!due) return;
      const askedAt = Date.now();
      memoryRef.current = { ...state, inFlight: true, lastAt: askedAt };
      const until = Math.max(...due.map((line) => line.tEnd));
      void requestCallMemory(
        memoryRequest(
          { type: session.type, company: session.company, role: session.role },
          state.text,
          due,
          callStartedAt,
          voiceNamesRef.current,
          lines,
        ),
      ).then((memory) => {
        if (stopped) return;
        memoryRef.current = memory
          ? { ...memoryRef.current, text: memory, until, inFlight: false, failedAt: null }
          : { ...memoryRef.current, inFlight: false, failedAt: Date.now() };
        // Counts and sizes only, never the memory.
        callTimings.noteTrace('memory', {
          ok: memory !== null,
          lines: due.length,
          ms: Date.now() - askedAt,
          ...(memory ? { chars: memory.length } : {}),
        });
      });
    }, 15_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [transcript, callStartedAt, sessionId, session.type, session.company, session.role]);

  const clear = useCallback(() => {
    // Selection falls back to the newest answer (v1.0.4): never an empty card while answers exist.
    setShownId(null);
    if (runner.busy()) {
      runner.cancel();
      setEntries((current) =>
        current.map((entry) =>
          entry.status === 'streaming' ? { ...entry, status: 'cancelled' as const } : entry,
        ),
      );
      return;
    }
    setNotice(null);
  }, [runner, setNotice]);

  const stop = useCallback(() => {
    if (!runner.busy()) return;
    runner.cancel();
    setEntries((current) =>
      current.map((entry) =>
        entry.status === 'streaming' ? { ...entry, status: 'cancelled' as const } : entry,
      ),
    );
  }, [runner]);

  const rate = useCallback(
    (id: string, rating: AnswerRating) => {
      update(id, { rating });
      storeRef.current.rate(id, rating).catch(() => setSaveFailed(true));
    },
    [update],
  );

  const report = useCallback(
    (id: string, note: string) => {
      update(id, { reported: true, ...(note.trim() ? { note: note.trim() } : {}) });
      storeRef.current.report(id, note).catch(() => setSaveFailed(true));
    },
    [update],
  );

  const saveNote = useCallback(
    (id: string, note: string) => {
      update(id, { note: note.trim() });
      storeRef.current.note(id, note).catch(() => setSaveFailed(true));
    },
    [update],
  );

  // ADR-0178: the card's Edit → Save and "Restore original". The field is removed (not set to undefined) on restore.
  const edit = useCallback((id: string, text: string | null) => {
    setEntries((current) =>
      current.map((entry) => {
        if (entry.id !== id) return entry;
        const { editedText: _previous, ...rest } = entry;
        return text === null ? rest : { ...rest, editedText: text };
      }),
    );
    storeRef.current.edit?.(id, text).catch(() => setSaveFailed(true));
  }, []);

  // One entry per question (v1.0.4, ADR-0040); the state keeps every answer, this is what shows.
  // Every entry here is of this call, so none carries a call to tell apart.
  // Batch C (P1-1): a held speculative answer is in no list until its hold ends.
  const history = useMemo(
    () =>
      mergeAnswers(
        entries.filter((entry) => !entry.held),
        (entry) => entry.askedAt,
      ),
    [entries],
  );
  // ADR-0082: Clear answers hides every answer asked until the press (Unix ms; 0: none hidden).
  const [clearedBefore, setClearedBefore] = useState(0);
  const list = useMemo(
    () => answersAfterClear(history.list, clearedBefore),
    [history.list, clearedBefore],
  );
  const selectedId = shownId === null ? null : (history.winnerOf.get(shownId) ?? shownId);
  // With nothing chosen, the newest answer that has something to show.
  const selected = list.findIndex((entry) => entry.id === selectedId);
  const newest = list.findLastIndex((entry) => !stoppedEmpty(entry));
  // ADR-0112: while the shown card is being asked again silently, no card is shown (never an older one,
  // ADR-0107), until the retry's first words.
  const waitingForRetry = retryingId !== null && selectedId === retryingId;
  const index = waitingForRetry
    ? -1
    : selected !== -1
      ? selected
      : newest !== -1
        ? newest
        : list.length - 1;

  const prev = useCallback(() => {
    setShownId(list[Math.max(0, index - 1)]?.id ?? null);
  }, [list, index]);

  /**
   * Takes a screenshot and asks about it.
   *
   * ADR-0107 (replaces ADR-0043's "the screen goes with what the other person just asked"):
   * - Ctrl+Shift+Enter and the Screenshot button (no question) are screen-only: the request carries the
   *   screen and the session, never a spoken line, the transcript or an earlier answer.
   * - With a typed question (Ask about the screen), the screen goes with that question as before.
   * - A press while a capture is still running is kept (the newest only) and taken as soon as it ends,
   *   never dropped: a dropped press left the card on the previous tab's answer.
   * - A capture that is almost one colour (a page still drawing) is taken once more after BLANK_RETAKE_MS.
   * - Each press is traced (flags, times and an image hash only): trigger, press, capture and prepare times,
   *   hash, retake, queued, and later the card and the trace id the server logs.
   *
   * @param question The typed question about the screen, if any.
   * @param trigger  What took it (the hotkey, the button, the chat).
   * @param queuedAt A queued press's own press time (performance.now()), when it waited for a capture.
   * Called from: LiveAnswers.tsx (hotkey, buttons, the overlay's commands); itself (a queued press)
   */
  const screenshot = useCallback(
    (question?: string, trigger: AnswerTrigger = 'screenshot-hotkey', queuedAt?: number) => {
      const pressedAt = queuedAt ?? performance.now();
      if (capturingRef.current) {
        queuedShotRef.current = { ...(question ? { question } : {}), trigger, pressedAt };
        callTimings.noteTrace('screenshot-queued', { trigger });
        return;
      }
      capturingRef.current = true;
      setCapturing(true);
      setNotice(null);
      const traceId = crypto.randomUUID();
      const screenOnly =
        !question && (trigger === 'screenshot-hotkey' || trigger === 'screenshot-button');
      // Wall-clock time of the press, for the trace (performance.now() is the page's own clock).
      const pressWall = Date.now() - Math.round(performance.now() - pressedAt);
      void (async () => {
        try {
          const capture = async () => {
            const capturedFrom = Date.now();
            const shot = await getPlatform().captureScreenshot();
            return {
              prepared: await prepareScreenshot(shot.image),
              screen: shot.screen,
              capturedFrom,
              capturedAt: Date.now(),
            };
          };
          let shot = await capture();
          const retaken = shot.prepared.blank;
          if (retaken) {
            await new Promise((resolve) => setTimeout(resolve, BLANK_RETAKE_MS));
            shot = await capture();
          }
          const { prepared } = shot;
          // Sizes and times only; never the image.
          console.info('screenshot: prepared', {
            sessionId: session.id,
            width: prepared.width,
            height: prepared.height,
            bytes: prepared.bytes,
            ms: Math.round(performance.now() - pressedAt),
          });
          callTimings.noteTrace('screenshot', {
            traceId,
            trigger,
            screenOnly,
            pressedAt: pressWall,
            captureStartedAt: shot.capturedFrom,
            capturedAt: shot.capturedAt,
            preparedAt: Date.now(),
            hash: prepared.hash,
            bytes: prepared.bytes,
            retaken,
            queued: queuedAt !== undefined,
          });
          ask('screenshot', {
            ...(question ? { typed: question } : {}),
            image: prepared.dataUrl,
            screen: shot.screen,
            pressedAt,
            trigger,
            traceId,
            ...(screenOnly ? { screenOnly: true } : {}),
          });
        } catch (error) {
          callTimings.noteTrace('screenshot-failed', { traceId, trigger });
          setNotice(
            error instanceof CaptureError
              ? error.message
              : 'Paramount AI could not take a screenshot. Try again.',
          );
        } finally {
          capturingRef.current = false;
          setCapturing(false);
          const queued = queuedShotRef.current;
          queuedShotRef.current = null;
          if (queued) screenshotRef.current(queued.question, queued.trigger, queued.pressedAt);
        }
      })();
    },
    [ask, session.id, setNotice],
  );
  useEffect(() => {
    screenshotRef.current = screenshot;
  });

  const next = useCallback(() => {
    setShownId(list[Math.min(list.length - 1, index + 1)]?.id ?? null);
  }, [list, index]);

  const showLatest = useCallback(() => setShownId(null), []);

  const clearAnswers = useCallback(() => {
    clear();
    setClearedBefore(Date.now());
  }, [clear]);

  const captureScreen = useCallback(async (): Promise<string | null> => {
    // ADR-0107: the same ref guard as screenshot() (the Ctrl+Alt+Enter capture waits for no queue: the user
    // speaks after it, and a second press while it runs cancels the voice question instead).
    if (capturingRef.current) return null;
    capturingRef.current = true;
    const pressedAt = performance.now();
    setCapturing(true);
    setNotice(null);
    try {
      let shot = await getPlatform().captureScreenshot();
      let prepared = await prepareScreenshot(shot.image);
      // ADR-0107: a page still drawing is taken once more, as for Ctrl+Shift+Enter.
      if (prepared.blank) {
        await new Promise((resolve) => setTimeout(resolve, BLANK_RETAKE_MS));
        shot = await getPlatform().captureScreenshot();
        prepared = await prepareScreenshot(shot.image);
      }
      // Mac 1.8.1 / Windows 1.7.5: the card asked from this image later shows its preview and screen.
      lastShotRef.current = { image: prepared.dataUrl, screen: shot.screen };
      // Sizes and times only; never the image.
      console.info('screenshot: prepared', {
        sessionId: session.id,
        width: prepared.width,
        height: prepared.height,
        bytes: prepared.bytes,
        ms: Math.round(performance.now() - pressedAt),
      });
      return prepared.dataUrl;
    } catch (error) {
      setNotice(
        error instanceof CaptureError
          ? error.message
          : 'Paramount AI could not take a screenshot. Try again.',
      );
      return null;
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }, [session.id, setNotice]);

  /**
   * Mac 1.8.1 / Windows 1.7.5: "Wrong screen?" on a screenshot card: takes the next screen after the card's (the
   * desktop app picks it) and asks again on the same card, with the card's own question (a screen-only card stays
   * screen-only). Needs a desktop app that names the screen (the card then has one) and more than one screen; does
   * nothing otherwise, or while another capture runs.
   *
   * @param id The screenshot card.
   * Called from: LiveAnswers.tsx (the call window's card and the overlay's "wrong-screen" command)
   */
  const retakeScreen = useCallback(
    (id: string) => {
      const entry = entries.find((candidate) => candidate.id === id);
      const screen = entry?.screen;
      if (!entry || entry.mode !== 'screenshot' || !screen || screen.count < 2) return;
      if (capturingRef.current) return;
      capturingRef.current = true;
      setCapturing(true);
      setNotice(null);
      const pressedAt = performance.now();
      void (async () => {
        try {
          const shot = await getPlatform().captureScreenshot({ notDisplayId: screen.id });
          const prepared = await prepareScreenshot(shot.image);
          // Numbers and sizes only; never the image.
          console.info('screenshot: retaken on another screen', {
            sessionId: session.id,
            answerId: id,
            screen: shot.screen ? `${shot.screen.number}/${shot.screen.count}` : null,
            bytes: prepared.bytes,
            ms: Math.round(performance.now() - pressedAt),
          });
          ask('screenshot', {
            ...(entry.yours ? { typed: entry.question } : { screenOnly: true }),
            image: prepared.dataUrl,
            screen: shot.screen,
            replaces: id,
            pressedAt,
            trigger: 'screenshot-retake',
          });
        } catch (error) {
          setNotice(
            error instanceof CaptureError
              ? error.message
              : 'Paramount AI could not take a screenshot. Try again.',
          );
        } finally {
          capturingRef.current = false;
          setCapturing(false);
        }
      })();
    },
    [ask, entries, session.id, setNotice],
  );

  const askAboutScreen = useCallback(
    (question: string, image: string) => {
      // The question is the user's own words, so it is the screenshot's question as a typed one is.
      ask('screenshot', {
        typed: question,
        image,
        pressedAt: performance.now(),
        trigger: 'screenshot-chat',
      });
    },
    [ask],
  );

  /**
   * ADR-0101: asks a voice question (Ctrl+Shift+Space, Ctrl+Alt+Enter with its screenshot, Voice mode):
   * held hidden when it is speculative, or shown at once; replaces asks again on that card (the question was
   * extended).
   *
   * @param question The question (never logged).
   * @param options  The screenshot, whether it is held, when the user stopped, and the card to replace.
   * @returns The card's id, or null when nothing was asked (offline).
   */
  const voiceAsk = useCallback(
    (
      question: string,
      options: {
        /** The screenshot taken before the question (Ctrl+Alt+Enter), if any. */
        image?: string | null;
        /** True to hold it hidden. */
        held: boolean;
        /** When the user stopped speaking (Unix ms), if known. */
        speechEnd: number | null;
        /** The card to ask again on (an extended question). */
        replaces?: string | null;
      },
    ): string | null => {
      const voice = { held: options.held, speechEnd: options.speechEnd };
      const asked = ask(options.image ? 'screenshot' : 'chat', {
        typed: question,
        ...(options.image ? { image: options.image } : {}),
        pressedAt: performance.now(),
        trigger: options.image ? 'voice-screenshot' : 'voice',
        ...(options.replaces ? { replaces: options.replaces } : {}),
        voice,
      });
      return asked ? lastAskedIdRef.current : null;
    },
    [ask],
  );

  /**
   * ADR-0101: shows a held voice answer (the user has finished).
   *
   * @param id The card.
   */
  const voiceShow = useCallback((id: string) => {
    const held = voiceHeldRef.current;
    if (held?.answerId !== id) return;
    voiceHeldRef.current = null;
    callTimings.noteTrace('voice', { state: 'shown', answerId: id });
    held.show();
  }, []);

  /**
   * ADR-0101: cancels a held voice answer silently (the user went on).
   *
   * @param id The card.
   */
  const voiceCancel = useCallback((id: string) => {
    const held = voiceHeldRef.current;
    if (held?.answerId !== id) return;
    voiceHeldRef.current = null;
    callTimings.noteTrace('voice', { state: 'cancelled', answerId: id });
    held.cancel();
  }, []);

  /**
   * ADR-0101: warms the prompt cache with the conversation so far, as the idle re-warm does, at most once in
   * PREWARM_GAP_MS (a voice question is about to be asked).
   */
  const prewarm = useCallback(() => {
    const now = Date.now();
    if (now - lastPrewarmRef.current < PREWARM_GAP_MS) return;
    lastPrewarmRef.current = now;
    callTimings.noteTrace('voice', { state: 'prewarm' });
    const latest = warmInputRef.current;
    void warmSession(latest.session, latest.documents, {
      conversation: logRef.current.chunks,
      lessons: latest.lessons,
      callStartedAt,
      callId: callIdRef.current,
    });
  }, [callStartedAt]);

  /**
   * ADR-0123: answers the user's own newest unanswered speech (core/answer/ownQuestion.ts), as their
   * own question (mode 'chat', exactly as a typed or voice question is sent: no new prompt). When the newest one
   * is still grey it waits for it to finish, at most OWN_WAIT_MS ("Finishing the question…" after 150 ms; a
   * second press answers at once). A question answered already shows its card again. Only ever on a key press.
   * ADR-0144: when there are no new words yet but the microphone heard sound just before the press
   * (mayStillBeTranscribing()), the words are on their way: it waits for them, at most OWN_FIRST_WORDS_MS, before
   * saying there is nothing to answer (or showing the earlier card).
   *
   * @param trigger 'own-question' (Ctrl+Enter on your own) or 'own-question-key' (Ctrl+Shift+Space).
   */
  const ownQuestion = useCallback(
    (trigger: 'own-question' | 'own-question-key') => {
      callTimings.noteTrace('press', { trigger });
      if (!isOnline()) {
        setNotice(OFFLINE_TEXT);
        return;
      }
      const waiting = ownWaitRef.current;
      if (waiting) {
        waiting.force();
        return;
      }
      const resolve = (id: string) => transcript.resolveId(id);
      // ADR-0144: the microphone heard sound just before the press, so the user has most likely just said
      // something that is not transcribed yet (Nova-3 sends a short phrase only with its final, 0.7–0.9 s later).
      const pressedAt = Date.now();
      const wordsComing = mayStillBeTranscribing(
        hearingRef.current?.micSoundAt() ?? null,
        pressedAt,
      );
      /**
       * Decides on the lines as they are now.
       *
       * @param final True to send even words still grey.
       * @returns False when it should wait for the user's last words.
       */
      const decide = (final: boolean): boolean => {
        const lines = transcript.lines().filter((line) => !noiseLinesRef.current.has(line.id));
        // By the ids the lines have now (a grey line's words may have joined an earlier line).
        const answered = new Map<string, string>();
        for (const [id, card] of ownAnsweredRef.current) {
          answered.set(id, card);
          answered.set(resolve(id), card);
        }
        const choice = chooseOwnQuestion({ lines, answeredUntil: ownAnsweredUntilRef.current });
        if (choice.kind === 'answer' && choice.grey && !final) return false;
        // ADR-0144: nothing new yet, but the user was just heard: wait for their words.
        if (choice.kind !== 'answer' && wordsComing && !final) return false;
        // Ids, the decision and how long it waited only (never the words).
        callTimings.noteTrace('press-decision', {
          decision: `own-${choice.kind}`,
          trigger,
          waitedMs: Date.now() - pressedAt,
        });
        if (choice.kind === 'none') {
          setNotice(NO_OWN_QUESTION_NOTICE);
          return true;
        }
        if (choice.kind === 'answered') {
          const card = choice.lineIds.map((id) => answered.get(id)).find(Boolean);
          if (card) setShownId(card);
          setNotice(SHOWING_EARLIER_NOTICE);
          return true;
        }
        const asked = ask('chat', { typed: choice.text, trigger, pressedAt: performance.now() });
        const card = lastAskedIdRef.current;
        if (asked && card) {
          // ADR-0154: kept so a card that shows no answer gives these lines back.
          ownUndoRef.current.set(card, {
            lineIds: choice.lineIds,
            before: ownAnsweredUntilRef.current,
            until: choice.until,
          });
          for (const id of choice.lineIds) ownAnsweredRef.current.set(id, card);
          ownAnsweredUntilRef.current = choice.until;
        }
        return true;
      };
      if (decide(false)) return;
      // The user's last words are still grey: wait for them to finish (each transcript change), at most
      // OWN_WAIT_MS, then send what there is. ADR-0144: or they are not shown yet (the microphone just heard
      // sound): wait for them, at most OWN_FIRST_WORDS_MS from the press.
      let done = false;
      const end = () => {
        done = true;
        clearTimeout(noticeTimer);
        clearTimeout(limit);
        stopListening();
        ownWaitRef.current = null;
      };
      const finish = (final: boolean) => {
        if (done || !decide(final)) return;
        end();
        setNotice((current) => (current === FINISHING_NOTICE ? null : current));
      };
      const noticeTimer = setTimeout(() => {
        if (!done) setNotice(FINISHING_NOTICE);
      }, FINISHING_NOTICE_AFTER_MS);
      const limit = setTimeout(() => finish(true), wordsComing ? OWN_FIRST_WORDS_MS : OWN_WAIT_MS);
      const stopListening = transcript.subscribe(() => finish(false));
      ownWaitRef.current = {
        force: () => finish(true),
        cancel: () => {
          if (!done) end();
        },
      };
    },
    [ask, transcript, setNotice],
  );

  const reanswer = useCallback(
    (id: string, answerType: AnswerType) => {
      const entry = entries.find((candidate) => candidate.id === id);
      if (!entry) return;
      // A screenshot is kept in memory only: from an earlier page it can only go by its question.
      if (entry.mode === 'screenshot' && entry.thumbnail) {
        ask('screenshot', {
          typed: entry.question,
          image: entry.thumbnail,
          ...(entry.preview ? { preview: entry.preview } : {}),
          ...(entry.screen ? { screen: entry.screen } : {}),
          answerType,
          trigger: 'reanswer',
        });
      } else if (entry.mode === 'answer') {
        ask('answer', {
          answerType,
          trigger: 'reanswer',
          ...(entry.question ? { question: entry.question } : {}),
        });
      } else {
        ask('chat', { typed: entry.question, answerType, trigger: 'reanswer' });
      }
    },
    [ask, entries],
  );

  return {
    entries: list,
    index,
    retrying: retryingId !== null,
    waitingFirstWord:
      retryingId !== null ||
      entries.some((entry) => entry.status === 'streaming' && entry.text.trim() === ''),
    notice,
    noticeAt: noticeState.at,
    answer: useCallback(
      (trigger?: AnswerTrigger) => {
        // ADR-0123: on your own (the other side quiet for ON_CALL_WINDOW_MS, or no other side), the user's own
        // newest question; on a call only the other person's, exactly as before.
        // ADR-0144: the other side's words count only with sound around them.
        const target = pressTarget(
          transcript.lines(),
          Date.now(),
          themConnectedRef.current,
          hearingRef.current?.themAudible,
          // ADR-0146: their sound counts too, when it lasts a sentence.
          hearingRef.current?.themSpeechAt?.() ?? null,
        );
        if (target === 'you') {
          ownQuestion('own-question');
          return;
        }
        // ADR-0076: the E3 rules in calls with cloud transcription.
        if (rules === 'newest') pressNewest(trigger ?? 'hotkey');
        else void ask('answer', { ...(trigger ? { trigger } : {}) });
      },
      [ask, pressNewest, rules, transcript, ownQuestion],
    ),
    ownQuestion,
    autoNewest: useCallback(
      (decision: NewestAutoDecision) => {
        // A re-ask of a press's card stays a press (no "Auto" mark).
        const pressRerun = decision.kind === 'rerun' && lastAnsweredRef.current?.auto === false;
        // Batch D (P0-C, decision D2): a re-ask replaces its card only while the first answer still streams,
        // or when the added words just finish the same sentence; otherwise it gets a new card linked to the
        // first, so a finished answer to a different question is never overwritten.
        const inPlace =
          decision.kind === 'rerun' &&
          (decision.sameSentence ||
            (runner.busy() && streamingIdRef.current === decision.replaces));
        callTimings.noteTrace('auto', {
          kind: decision.kind,
          words: decision.words,
          sinceEndMs: Date.now() - decision.tEnd,
        });
        if (decision.kind === 'rerun') {
          // Batch D (trace): every re-ask with why it happened and where it went. Ids and codes only.
          callTimings.noteTrace('reask', {
            reason: decision.reason,
            card: inPlace ? 'same' : 'new',
            sameSentence: decision.sameSentence,
            of: decision.replaces,
            press: pressRerun,
            words: decision.words,
          });
        }
        void ask('answer', {
          ...(pressRerun ? { trigger: 'rerun' as const } : { auto: true }),
          ...(decision.kind === 'rerun'
            ? inPlace
              ? {
                  replaces: decision.replaces,
                  ...(decision.sameSentence ? { finishesSentence: true } : {}),
                }
              : { rerunOf: decision.replaces }
            : {}),
          // Batch C (P1-1): a new auto-answer, sent at the end of turn, is held hidden for 400 ms first.
          ...(decision.kind === 'answer' ? { speculative: true } : {}),
          exact: {
            text: decision.text,
            lineIds: decision.lineIds,
            span: decision.span,
            grey: false,
            words: decision.words,
          },
        });
      },
      [ask, runner],
    ),
    autoAnswer: useCallback(
      (decision?: AutoDecision) => {
        // 1.5.2 (ADR-0070): a rerun of a press on grey words stays a press (no "Auto" mark).
        const pressRerun = decision?.kind === 'rerun' && lastAnsweredRef.current?.auto === false;
        void ask('answer', {
          ...(pressRerun ? { trigger: 'rerun' as const } : { auto: true }),
          ...(decision ? { lineIds: decision.lineIds } : {}),
          ...(decision?.kind === 'rerun' ? { replaces: decision.replaces } : {}),
        });
      },
      [ask],
    ),
    // 1.5.2 (ADR-0070): by the ids the lines have now, and when the last answer stopped streaming.
    answeredState: useCallback(
      () => ({
        ...resolvedAnswered(),
        idleSince: idleSinceRef.current,
        answeredEnd: answeredEndRef.current,
        epoch: cancelEpochRef.current,
      }),
      [resolvedAnswered],
    ),
    chat: useCallback((question: string) => ask('chat', { typed: question }), [ask]),
    answerThis: useCallback(
      (question: string, span: SpeechSpan) => ask('answer', { question, span }),
      [ask],
    ),
    answeredSpans,
    clear,
    stop,
    prev,
    next,
    show: setShownId,
    showLatest,
    reanswer,
    rate,
    saveNote,
    report,
    edit,
    saveFailed,
    screenshot,
    capturing,
    clearAnswers,
    captureScreen,
    retakeScreen,
    askAboutScreen,
    voiceAsk,
    voiceShow,
    voiceCancel,
    prewarm,
  };
}
