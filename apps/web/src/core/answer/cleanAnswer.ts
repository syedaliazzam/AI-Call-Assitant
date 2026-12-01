/**
 * File: apps/web/src/core/answer/cleanAnswer.ts
 * Purpose: The last guard on a live answer's text before the card shows it (ADR-0156, ADR-0158):
 *          - Tip lines ("Tip: …", "Pro tip: …") are taken out completely. The prompt no longer asks for
 *            them; when the model still writes one, the app drops it, because users read them aloud.
 *          - Promise sentences ("I'll check and send it after the call.", "Let me get back to you on that.")
 *            are taken out, unless the session's own instructions or documents speak of follow-ups. The
 *            prompt forbids them; this is the safety net, so an invented commitment is never shown as words
 *            to say. A promise is never taken out when it is all the answer has (a card never ends up empty).
 *          While the text streams, a last line or sentence that may still turn into one of these is held back
 *          until it is complete, so it does not flash on screen and vanish.
 * Used by: src/features/live/useLiveAnswers.ts (every answer's text, as it streams and when it ends); tests
 * Depends on: nothing (pure string functions)
 * Architecture: docs/decisions/ADR-0156-answer-format-follows-preference-no-tips.md,
 *               docs/decisions/ADR-0158-system-prompt-general-knowledge-no-promises.md
 *
 * Pure: no I/O. Answer text is never logged.
 */

/**
 * A Tip line: an optional bullet mark and bold marks, "Tip" or "Pro tip" (or "Tips"), then a colon or dash.
 * "Tips for scaling: …" or "Tipping point …" are not Tip lines (the label must end right after the word).
 */
const TIP_LINE = /^\s*(?:[-*•]\s+)?(?:\*\*|__)?\s*(?:pro[\s-]+)?tips?\s*(?:\*\*|__)?\s*[:：\-–—]/i;

/** The words a Tip label can start with, lower case, for the streaming hold (see couldBecomeTip()). */
const TIP_STARTS: readonly string[] = ['tip:', 'tips:', 'tip -', 'pro tip:', 'pro-tip:'];

/**
 * Whether a line is a Tip line.
 *
 * @param line One line of the answer.
 * @returns True when it starts with a Tip label.
 * Called from: stripTipLines(); tests
 */
export function isTipLine(line: string): boolean {
  return TIP_LINE.test(line);
}

/**
 * Whether an unfinished last line could still become a Tip line once more text arrives ("T", "Ti", "- Tip",
 * "**Pro t").
 *
 * @param line The last line, still arriving.
 * @returns True when it should be held back for now.
 * Called from: stripTipLines()
 */
function couldBecomeTip(line: string): boolean {
  const start = line
    .replace(/^\s*(?:[-*•]\s+)?(?:\*\*|__)?\s*/, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (start === '') return false;
  return TIP_STARTS.some((label) => label.startsWith(start));
}

/**
 * Takes Tip lines out of an answer. While it streams, a last line that may still become one is held back.
 *
 * @param text     The answer text so far.
 * @param finished True when no more text will come.
 * @returns The text without Tip lines.
 * Called from: cleanLiveAnswer(); tests
 */
export function stripTipLines(text: string, finished: boolean): string {
  const lines = text.split('\n');
  const kept: string[] = [];
  lines.forEach((line, index) => {
    const last = index === lines.length - 1;
    if (isTipLine(line)) return;
    if (last && !finished && couldBecomeTip(line)) return;
    kept.push(line);
  });
  return kept.join('\n');
}

/** First-person or team words that make a sentence a commitment ("I'll", "let me", "we can"). */
const SELF_FUTURE =
  /\b(?:I'?ll|I will|I'?d|I would|I can|I'm going to|I am going to|let me|we'?ll|we will|we can|we'?d|happy to)\b/i;

/** A later time or "after the call", which turns an action into a promise. */
const LATER =
  /\b(?:after (?:the|this|our) (?:call|meeting|interview|chat|session)|afterwards|later(?: today| on)?|tomorrow|tonight|by (?:the )?end of (?:the )?(?:day|week)|this week|next week|shortly|right after)\b/i;

/** An action handed to the other person later: sending, sharing or confirming something ("send it after the call"). */
const LATER_ACTION =
  /\b(?:send|email|share|forward|confirm|check|follow up|look (?:into|up)|find out|dig up|pull up)\b[^.!?\n]{0,60}?\b(?:it|them|that|this|those|these|you|over)\b/i;

/** Promises with no time named, but plainly to the other person. */
const PLAIN_PROMISES: readonly RegExp[] = [
  /\b(?:get|circle|come) back to you\b/i,
  // "follow up with you" only: "I'd follow up with the team weekly" is an approach, not a promise.
  /\bfollow[- ]?up with you\b|\bsend (?:you )?a follow[- ]?up\b/i,
  /\b(?:send|share|forward)\s+(?:it|them|that|this|those|these)\s+(?:over|across|your way|to you)\b/i,
  /\b(?:a|another|our next|a quick) (?:follow-up |second )?(?:call|meeting) (?:with you|to go over)\b/i,
];

/**
 * Whether a sentence commits the user to something later (sending, confirming, a follow-up, a call).
 *
 * @param sentence One sentence of an answer.
 * @returns True for a promise.
 * Called from: promiseSentences(), stripPromises(); tests
 */
export function isPromise(sentence: string): boolean {
  if (!SELF_FUTURE.test(sentence)) return false;
  if (LATER_ACTION.test(sentence) && LATER.test(sentence)) return true;
  return PLAIN_PROMISES.some((pattern) => pattern.test(sentence));
}

/** A sentence with what follows it: its words up to and including its end mark, then any spaces. */
const SENTENCE = /[^.!?\n]+(?:[.!?]+["'”’)]*|$)\s*/g;

/**
 * The promise sentences in an answer, as written.
 *
 * @param text The answer text.
 * @returns Each promise sentence, trimmed (none: []).
 * Called from: tests (the recorded sample outputs)
 */
export function promiseSentences(text: string): string[] {
  return text
    .split('\n')
    .flatMap((line) => line.match(SENTENCE) ?? [])
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '' && isPromise(sentence));
}

/**
 * Whether a sentence's words could still become a promise: it is the last, unfinished sentence and it already
 * opens like one ("I'll check", "Let me").
 *
 * @param sentence The unfinished sentence.
 * @returns True when it should be held back for now.
 */
function couldBecomePromise(sentence: string): boolean {
  return /^(?:[-*•]\s+)?(?:\*\*)?\s*(?:and\s+|so\s+)?(?:I'?ll|I will|I'?d|I would|let me|we'?ll|we will|happy to)\b/i.test(
    sentence.trim(),
  );
}

/**
 * Takes promise sentences out of an answer, line by line. A line that was only a promise goes whole. Nothing
 * is taken when every sentence of the answer is a promise (the card would be empty; the prompt makes that
 * rare). While the text streams, an unfinished last sentence that opens like a promise is held back.
 *
 * @param text     The answer text so far.
 * @param finished True when no more text will come.
 * @returns The text without promise sentences.
 * Called from: cleanLiveAnswer(); tests
 */
export function stripPromises(text: string, finished: boolean): string {
  const lines = text.split('\n');
  // A code block's lines are code, not words to say: never touched.
  let inCode = false;
  const out: string[] = [];
  lines.forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      out.push(line);
      return;
    }
    if (inCode) {
      out.push(line);
      return;
    }
    const lastLine = index === lines.length - 1;
    const sentences = line.match(SENTENCE) ?? [];
    if (sentences.length === 0) {
      out.push(line);
      return;
    }
    let kept = '';
    let removed = false;
    sentences.forEach((sentence, sentenceIndex) => {
      const unfinished =
        !finished &&
        lastLine &&
        sentenceIndex === sentences.length - 1 &&
        !/[.!?]["'”’)]*\s*$/.test(sentence);
      if (unfinished) {
        if (couldBecomePromise(sentence)) {
          removed = true;
          return;
        }
        kept += sentence;
        return;
      }
      if (isPromise(sentence)) {
        removed = true;
        return;
      }
      kept += sentence;
    });
    // Keep the line's bullet mark when its first sentence went and others stayed.
    const bullet = /^\s*[-*•]\s+/.exec(line)?.[0] ?? '';
    const body = kept.trim();
    if (!removed) out.push(line);
    else if (body !== '') out.push(body.startsWith(bullet.trim()) ? body : `${bullet}${body}`);
  });
  return out.join('\n');
}

/** Options for cleanLiveAnswer(). */
export interface CleanOptions {
  /** True when no more text will come (then nothing is held back). */
  finished: boolean;
  /**
   * True when the session's instructions or documents speak of follow-ups or sending things after a call
   * (promisesAllowed()): promise sentences are then left as they are.
   */
  keepPromises?: boolean;
}

/**
 * The text a live answer card shows and saves: Tip lines out, promise sentences out (unless the session allows
 * them), and never empty when the model wrote something other than a Tip (an answer that is only promises keeps
 * them rather than show an empty card).
 *
 * @param text    The answer text so far (hidden lines already taken out by the server).
 * @param options See CleanOptions.
 * @returns The cleaned text.
 * Called from: onText and onDone in src/features/live/useLiveAnswers.ts; tests
 */
export function cleanLiveAnswer(text: string, options: CleanOptions): string {
  const noTips = stripTipLines(text, options.finished);
  if (options.keepPromises) return noTips;
  const noPromises = stripPromises(noTips, options.finished);
  return noPromises.trim() === '' ? noTips : noPromises;
}

/** Words in the session's own instructions or documents that allow follow-up promises. */
const ALLOWS_PROMISES =
  /\b(?:after the call|follow[- ]?up|get back to (?:them|the client|you)|send (?:the|a) (?:proposal|quote|deck|summary))\b/i;

/**
 * Whether the session's own instructions or documents speak of follow-ups (then the promise guard is off: the
 * rule is "never commit the user to anything that is not in their documents or instructions").
 *
 * @param texts The session's instructions and document texts.
 * @returns True when any of them speaks of follow-ups.
 * Called from: src/features/live/useLiveAnswers.ts (once per answer); tests
 */
export function promisesAllowed(texts: readonly string[]): boolean {
  return texts.some((text) => ALLOWS_PROMISES.test(text));
}
