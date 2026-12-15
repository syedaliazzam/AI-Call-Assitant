/**
 * File: apps/web/src/server/moment.ts
 * Purpose: Protocol v2 (ADR-0194): decides, before the answer, what the newest moment of a key press is, and who a
 *          typed or screenshot question with no chosen reader is for, so the answer model never labels either in
 *          visible text. In order: code decides what it already knows (a clear question to the user at the end of the
 *          window: the fast path; a typed question is a question; a question to the assistant on one's own is private);
 *          otherwise one small call to the fast Claude model (thinking off, a few output tokens, a static system
 *          prompt) reads the press window with its voice labels, never the session block; when that call fails or
 *          takes longer than CLASSIFY_TIMEOUT_MS, a rules-based fallback decides (garbled for noise by the page's own
 *          rule, question when the window ends with a question, else statement).
 * Used by: app/api/answer/route.ts (through planLiveReply() in server/liveProtocol.ts); scripts/eval-no-context.ts,
 *          scripts/eval-answers.ts, scripts/eval-press.ts
 * Depends on: @kite/shared (LiveMoment, CallLine, AnswerTarget), src/server/claude.ts (textReply),
 *             src/core/transcript/questionKind.ts (lineKind: the page's own question rules). The caller passes the
 *             line labels (prompt.ts speakerLabel()).
 * Architecture: docs/decisions/ADR-0194-live-answer-protocol-v2.md;
 *               docs/investigations/2026-12-15-live-answer-quality.md §2.1, §4
 *
 * The window's text goes to Claude only (as the answer's own prompt already does); it is never logged. Logs carry the
 * moment's name, how it was decided and the time it took.
 */
import 'server-only';
import { isLiveMoment, type AnswerTarget, type CallLine, type LiveMoment } from '@kite/shared';
import { lineKind, looksGarbled } from '@/core/transcript/questionKind';
import { textReply } from './claude';

/** The longest the classifier may take before the rules-based fallback decides (the owner's 1.5 s). */
export const CLASSIFY_TIMEOUT_MS = 1_500;

/** Most tokens the classifier may write: one word. */
export const CLASSIFY_MAX_TOKENS = 8;

/** How many of the window's newest lines the classifier reads (the moment is at the end). */
export const CLASSIFY_LINES = 12;

/** How a moment or reader was decided (logged by name). */
export type DecidedBy = 'code' | 'fast-path' | 'classifier' | 'fallback';

/** What decideMoment() returns. */
export interface MomentDecision {
  /** The moment. */
  moment: LiveMoment;
  /** How it was decided. */
  by: DecidedBy;
  /** How long the classifier took, ms (0 when it did not run). */
  ms: number;
  /** Why the fallback decided, when it did ('timeout' or 'error'; 'unknown' for a reply that named no moment). */
  fallback?: 'timeout' | 'error' | 'unknown';
}

/** What decideReader() returns. */
export interface ReaderDecision {
  /** Who the answer is for. */
  target: AnswerTarget;
  /** How it was decided. */
  by: DecidedBy;
  /** How long the classifier took, ms (0 when it did not run). */
  ms: number;
  /** Why the fallback decided, when it did. */
  fallback?: 'timeout' | 'error' | 'unknown';
}

/**
 * The classifier's system prompt for a key press. Static, so every request sends the same bytes. Each moment is
 * described in words of its own: no example taken from a call (examples leaked into answers in the phase 1 test).
 */
export const MOMENT_SYSTEM = `You label the newest moment of a live work call for a call assistant. Lines labelled You are the user's. Every other line is another person, labelled by voice when there are several. Read the newest lines from the other people; earlier lines are context only.
Reply with exactly one word from this list, and nothing else:
question: someone asks the user a direct question.
room: a question to the room or to someone else, which the user could help answer.
invite: an invitation to ask questions or comment.
statement: an update, a plan, a proposal or a claim that asks nothing.
smalltalk: a greeting, thanks, how-are-you or wrap-up.
calltalk: talk about the call itself: being heard or seen, sharing a screen, joining, recording.
unclear: the words hinge on a misheard or half-remembered name or term and ask nothing else.
garbled: the newest words make no sense even allowing for misheard words: noise, word salad, or a fragment that neither asks nor says anything to respond to.`;

/** The classifier's system prompt for a typed or screenshot question with no chosen reader. Static. */
export const READER_SYSTEM = `A user in a live call typed a question to their call assistant. Decide who the answer is for. Reply with exactly one word, and nothing else:
call: words the user will say to the other people in the call (what to say, or what the other people are asking).
private: the user asks for themselves: general knowledge, maths, an explanation, code, or anything off the call's subject.`;

/** A question to the room (anybody, everyone, someone), which is not a question to the user. */
const TO_THE_ROOM =
  /\b(?:any ?(?:one|body)|every ?(?:one|body)|some ?(?:one|body)|who here|any of you)\b/i;

/** An invitation to ask or comment, which reads like a question but is not one to answer. */
const INVITATION =
  /\b(?:any (?:more |other |further )?questions?|questions? for (?:us|me)|(?:any )?thoughts|anything to add|any (?:comments|feedback)|over to you)\b/i;

/**
 * The last sentence of a text (the moment is at the end of a turn).
 *
 * @param text The text.
 * @returns Its last sentence, trimmed.
 * Called from: clearQuestion()
 */
function lastSentence(text: string): string {
  const sentences = text
    .split(/(?<=[.?!])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  return sentences.at(-1) ?? '';
}

/**
 * ADR-0194's fast path: whether the window ends with a clear question to the user: the newest line is the other
 * side's, and its last sentence is a question by the page's own rules (questionKind.ts lineKind()), not to the room
 * and not an invitation. Then no classifier runs, so an interview question's first word comes as fast as before.
 *
 * @param lines The press window, oldest first.
 * @returns True for a clear question.
 * Called from: decideMoment(); tests
 */
export function clearQuestion(lines: readonly CallLine[]): boolean {
  const newest = lines.findLast((line) => line.text.trim() !== '');
  if (!newest || newest.speaker !== 'them') return false;
  const sentence = lastSentence(newest.text);
  if (sentence === '' || TO_THE_ROOM.test(sentence) || INVITATION.test(sentence)) return false;
  return lineKind(sentence) === 'question';
}

/**
 * The rules-based moment when the classifier failed or was too slow: garbled when the other side's newest line is
 * noise by the page's own rule (questionKind.ts looksGarbled(), ADR-0043), else a question when the window ends with
 * one (the other side's last sentence holds a "?" or reads as a question), otherwise a statement (a reply that never
 * comes back empty).
 *
 * @param lines The press window.
 * @returns The moment.
 * Called from: decideMoment(); tests
 */
export function fallbackMoment(lines: readonly CallLine[]): LiveMoment {
  const newest = lines.findLast((line) => line.speaker === 'them' && line.text.trim() !== '');
  if (!newest) return 'statement';
  // Checked first: noise with a "?" or a question word in it is still noise (eval qd-garbled-3).
  if (looksGarbled(newest.text.trim())) return 'garbled';
  const sentence = lastSentence(newest.text);
  return sentence.includes('?') || lineKind(sentence) === 'question' ? 'question' : 'statement';
}

/**
 * The first word of a classifier reply, lower case, without punctuation.
 *
 * @param text The reply.
 * @returns The word ('' for none).
 * Called from: decideMoment(), decideReader(); tests
 */
export function firstWord(text: string): string {
  return (
    text
      .trim()
      .toLowerCase()
      .match(/[a-z]+/)?.[0] ?? ''
  );
}

/** One classifier call's input. */
export interface ClassifyInput {
  /** The fast model's full name. */
  model: string;
  /** Aborts the call (the request's own signal). */
  signal?: AbortSignal;
  /** Test seam: the call itself (default: textReply() through server/claude.ts). */
  ask?: (system: string, prompt: string, signal: AbortSignal) => Promise<string>;
}

/**
 * One classifier call with the deadline: the reply's text, or the reason it has none.
 *
 * @param input  The model, signal and test seam.
 * @param system The static system prompt.
 * @param prompt The user turn.
 * @returns The text and the time, or the failure.
 * Called from: decideMoment(), decideReader()
 */
async function classify(
  input: ClassifyInput,
  system: string,
  prompt: string,
): Promise<{ text: string; ms: number } | { failed: 'timeout' | 'error'; ms: number }> {
  const started = performance.now();
  const deadline = AbortSignal.timeout(CLASSIFY_TIMEOUT_MS);
  const signal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline;
  const ask =
    input.ask ??
    (async (system: string, prompt: string, signal: AbortSignal) =>
      (
        await textReply({
          model: input.model,
          tier: 'fast',
          system,
          prompt,
          maxTokens: CLASSIFY_MAX_TOKENS,
          timeoutMs: CLASSIFY_TIMEOUT_MS,
          signal,
          maxRetries: 0,
        })
      ).text);
  try {
    // The race makes the deadline hold even when the call ignores its signal.
    const text = await Promise.race([
      ask(system, prompt, signal),
      new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('CLASSIFY_TIMEOUT')), {
          once: true,
        });
      }),
    ]);
    return { text, ms: Math.round(performance.now() - started) };
  } catch {
    return {
      failed: deadline.aborted ? 'timeout' : 'error',
      ms: Math.round(performance.now() - started),
    };
  }
}

/**
 * Writes the window for the classifier: its newest CLASSIFY_LINES lines, each with its speaker and voice label.
 *
 * @param lines The press window.
 * @param label A line's label (prompt.ts speakerLabel() with the session's name for the other side).
 * @returns The prompt text.
 * Called from: decideMoment(), decideReader()
 */
function windowText(lines: readonly CallLine[], label: (line: CallLine) => string): string {
  return lines
    .filter((line) => line.text.trim() !== '')
    .slice(-CLASSIFY_LINES)
    .map((line) => `${label(line)}: ${line.text.trim()}`)
    .join('\n');
}

/**
 * Decides a key press's moment: the fast path, else the classifier, else the fallback.
 *
 * @param lines The press window, voice-split (press.recentByVoice, or press.recent).
 * @param label A line's speaker label.
 * @param input The model, signal and test seam.
 * @returns The decision.
 * Called from: planLiveReply() in server/liveProtocol.ts; tests
 */
export async function decideMoment(
  lines: readonly CallLine[],
  label: (line: CallLine) => string,
  input: ClassifyInput,
): Promise<MomentDecision> {
  if (clearQuestion(lines)) return { moment: 'question', by: 'fast-path', ms: 0 };
  const result = await classify(
    input,
    MOMENT_SYSTEM,
    `${windowText(lines, label)}\n\nThe newest moment, in one word:`,
  );
  if ('failed' in result) {
    return {
      moment: fallbackMoment(lines),
      by: 'fallback',
      ms: result.ms,
      fallback: result.failed,
    };
  }
  const word = firstWord(result.text);
  if (isLiveMoment(word)) return { moment: word, by: 'classifier', ms: result.ms };
  return { moment: fallbackMoment(lines), by: 'fallback', ms: result.ms, fallback: 'unknown' };
}

/**
 * Decides who a typed or screenshot question with no chosen reader is for. A question to the assistant on one's own
 * (nobody else heard) is private by code; otherwise the classifier reads the newest lines and the question; the
 * fallback is the call (the old contract's default for a question about the call).
 *
 * @param question The typed or spoken question.
 * @param lines    The newest lines of the call (the request's tail), oldest first.
 * @param alone    True when nobody but the user has been heard (the request's mustReply).
 * @param label    A line's speaker label.
 * @param input    The model, signal and test seam.
 * @returns The decision.
 * Called from: planLiveReply() in server/liveProtocol.ts; tests
 */
export async function decideReader(
  question: string,
  lines: readonly CallLine[],
  alone: boolean,
  label: (line: CallLine) => string,
  input: ClassifyInput,
): Promise<ReaderDecision> {
  if (alone) return { target: 'kite', by: 'code', ms: 0 };
  const said = windowText(lines, label);
  const result = await classify(
    input,
    READER_SYSTEM,
    `${said ? `The call's newest lines:\n${said}\n\n` : ''}The typed question: ${question.trim()}\n\nWho it is for, in one word:`,
  );
  if ('failed' in result) {
    return { target: 'call', by: 'fallback', ms: result.ms, fallback: result.failed };
  }
  const word = firstWord(result.text);
  if (word === 'private' || word === 'kite') {
    return { target: 'kite', by: 'classifier', ms: result.ms };
  }
  if (word === 'call') return { target: 'call', by: 'classifier', ms: result.ms };
  return { target: 'call', by: 'fallback', ms: result.ms, fallback: 'unknown' };
}
