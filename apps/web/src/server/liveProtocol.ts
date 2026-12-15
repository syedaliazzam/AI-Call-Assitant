/**
 * File: apps/web/src/server/liveProtocol.ts
 * Purpose: The live answer protocol v2 on the server (ADR-0193, ADR-0194), for the accounts in KITE_LIVE_PROTOCOL
 *          only: whether an account has it (liveProtocolFor()), what is decided before the answer (planLiveReply():
 *          who the answer is for and a key press's moment, by code or the classifier in server/moment.ts), and how
 *          the reply is read (withLiveProtocol()): the card's label is sent before the first word (the moment and the
 *          reader are known), the reply's one trailing machine line "[[meta|TYPE|SOURCE|SUMMARY]]" is taken out and
 *          becomes the final label and the card's line, and the shown text passes a narrow protocol-word backstop.
 *          With the flag off nothing here runs, and the route keeps today's path (server/answer-meta.ts).
 * Used by: app/api/answer/route.ts; scripts/eval-no-context.ts, scripts/eval-answers.ts, scripts/eval-press.ts
 * Depends on: @kite/shared (createMachineLineFilter, readMetaLine, provisionalType, isTemplateQuestion),
 *             src/server/answer-meta.ts (createTagFilter, isLeadingTalk, reasoningOpener: the old leading-line guards,
 *             kept for one release), src/server/moment.ts, src/server/prompt.ts (pressLinesV2, speakerLabel,
 *             themSpeaker)
 * Architecture: docs/decisions/ADR-0193-live-speaker-labels-and-protocol-plumbing.md,
 *               docs/decisions/ADR-0194-live-answer-protocol-v2.md
 *
 * Nothing here logs text: the route logs the moment's name, how it was decided, timings and counts.
 */
import 'server-only';
import {
  createMachineLineFilter,
  isTemplateQuestion,
  META_LINE_NAME,
  provisionalType,
  readMetaLine,
  type AnswerMeta,
  type AnswerRequest,
  type AnswerTarget,
  type LiveMoment,
} from '@kite/shared';
import { createTagFilter, isLeadingTalk, reasoningOpener, type ReplyItem } from './answer-meta';
import { decideMoment, decideReader, type ClassifyInput, type DecidedBy } from './moment';
import { pressLinesV2, speakerLabel, themSpeaker } from './prompt';

/**
 * Whether an account has protocol v2: KITE_LIVE_PROTOCOL lists account ids or sign-in emails, comma-separated, or
 * `*` for every account (the KITE_COMPASS_USERS pattern). Unset or empty: no one, so production keeps today's
 * protocol until an account is listed.
 *
 * @param user   The signed-in account.
 * @param source Variables to read (default process.env; tests pass their own).
 * @returns True when the account is listed.
 * Called from: app/api/answer/route.ts; tests
 */
export function liveProtocolFor(
  user: { id: string; email?: string | null },
  source: Record<string, string | undefined> = process.env,
): boolean {
  const entries = (source.KITE_LIVE_PROTOCOL ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
  if (entries.length === 0) return false;
  if (entries.includes('*')) return true;
  return (
    entries.includes(String(user.id).toLowerCase()) ||
    (typeof user.email === 'string' && entries.includes(user.email.toLowerCase()))
  );
}

/** What planLiveReply() decided (names and timings only are logged). */
export interface LivePlan {
  /** Who the answer is for. */
  target: AnswerTarget;
  /** The moment: a key press's, decided before the answer; 'question' for a typed or screenshot question. */
  moment?: LiveMoment;
  /** How the moment (key press) or the reader (typed or screenshot question) was decided. */
  by: DecidedBy | 'chosen';
  /** The classifier's time, ms (0 when it did not run). */
  ms: number;
  /** Why the rules-based fallback decided, when it did. */
  fallback?: 'timeout' | 'error' | 'unknown';
}

/**
 * Decides, before the answer, what protocol v2's prompt states as facts: who the answer is for (the user's switch;
 * else a key press is for the call, a screen-only screenshot is private, and a typed or screenshot question goes to
 * decideReader()), and a key press's moment (decideMoment() on the voice-split window; a press with no window reads
 * its question as the window).
 *
 * @param request A validated 'answer', 'chat' or 'screenshot' request with a session.
 * @param input   The fast model, the request's signal (and a test seam).
 * @returns The plan.
 * Called from: app/api/answer/route.ts; scripts/eval-*.ts; tests
 */
export async function planLiveReply(
  request: AnswerRequest,
  input: ClassifyInput,
): Promise<LivePlan> {
  const them = themSpeaker(request.session);
  const label = (line: Parameters<typeof speakerLabel>[0]) => speakerLabel(line, them);
  if (request.mode === 'answer') {
    const window = pressLinesV2(request);
    const question = request.question?.trim() ?? '';
    const lines =
      window.length > 0
        ? window
        : question
          ? [{ speaker: 'them' as const, at: 0, text: question }]
          : [];
    const decided = await decideMoment(lines, label, input);
    return {
      target: request.target ?? 'call',
      moment: decided.moment,
      by: decided.by,
      ms: decided.ms,
      ...(decided.fallback ? { fallback: decided.fallback } : {}),
    };
  }
  // A typed or screenshot question is a question (code decides; the card's label then says so before the first word).
  if (request.target) return { target: request.target, moment: 'question', by: 'chosen', ms: 0 };
  if (request.mode === 'screenshot' && request.screenOnly) {
    return { target: 'kite', moment: 'question', by: 'code', ms: 0 };
  }
  const decided = await decideReader(
    request.question ?? '',
    request.tail ?? [],
    request.mustReply === true,
    label,
    input,
  );
  return {
    target: decided.target,
    moment: 'question',
    by: decided.by,
    ms: decided.ms,
    ...(decided.fallback ? { fallback: decided.fallback } : {}),
  };
}

/** What withLiveProtocol() saw in one reply (flags and counts only, for the route's log line). */
export interface ProtocolStats {
  /** True when the reply ended with its machine line. */
  metaLine: boolean;
  /** How many protocol phrases the backstop took out of the shown text. */
  protocolWords: number;
  /** How many stray "[[…]]" tags were taken out. */
  strippedTags: number;
  /** True when a leading line of talk about the format was dropped (the old guards, kept for one release). */
  droppedLeadingText: boolean;
}

/**
 * A new, empty ProtocolStats.
 *
 * @returns The stats, all off and zero.
 * Called from: app/api/answer/route.ts; scripts; tests
 */
export function emptyProtocolStats(): ProtocolStats {
  return { metaLine: false, protocolWords: 0, strippedTags: 0, droppedLeadingText: false };
}

/**
 * The phrases the backstop takes out of shown text (the owner's narrow list): the machine-line names, "hidden line",
 * "hidden type line", "the user typed" and "[[". Never "the contract", "the app's" or "the reminder", which a real
 * answer may say. Lower case.
 */
export const PROTOCOL_PHRASES: readonly string[] = [
  '[[',
  'hidden line',
  'hidden type line',
  'hidden question line',
  'hidden first line',
  'hidden last line',
  'type line',
  'question line',
  'meta line',
  'machine line',
  'the user typed',
];

/**
 * Whether a character is part of a word (so a phrase must start after one that is not).
 *
 * @param char One character ('' at the start).
 * @returns True for a letter or digit.
 */
function wordChar(char: string): boolean {
  return /[\p{L}\p{N}]/u.test(char);
}

/**
 * Whether a protocol phrase starts a line's rest: a whole phrase (a plural "s" allowed) followed by a word boundary;
 * "[[" anywhere. At the end of a line still arriving, a whole phrase waits for the next character ("hidden line" may
 * become "hidden lineup").
 *
 * @param rest     The line from a word boundary on, lower case.
 * @param complete True when the line is complete (its end is a boundary).
 * @returns 'yes', 'no', or 'wait' for more text.
 * Called from: createProtocolFilter()
 */
function phraseAt(rest: string, complete: boolean): 'yes' | 'no' | 'wait' {
  for (const phrase of PROTOCOL_PHRASES) {
    if (!rest.startsWith(phrase)) continue;
    if (phrase === '[[') return 'yes';
    let after = rest.slice(phrase.length);
    if (after.startsWith('s')) after = after.slice(1);
    if (after === '') return complete ? 'yes' : 'wait';
    if (!wordChar(after.charAt(0))) return 'yes';
  }
  return 'no';
}

/**
 * ADR-0194's narrow backstop (the owner's adjustment c): a streaming filter that takes a protocol phrase
 * (PROTOCOL_PHRASES) out of the shown text with the rest of its line. Text passes at once; only from a word that could
 * start a phrase is it held, and only until the phrase is clear (a few characters). A fenced code block passes as it
 * is (code may hold "[[").
 *
 * @returns push() for each piece, end() at the end; both return the text to show and how many phrases went.
 * Called from: withLiveProtocol(); tests
 */
export function createProtocolFilter(): {
  push: (piece: string) => { text: string; removed: number };
  end: () => { text: string; removed: number };
} {
  let held = '';
  let dropping = false;
  let inCode = false;
  // The last character shown (for the word boundary) and the current line so far (for code fences).
  let last = '\n';
  let line = '';
  /**
   * Emits text: tracks the word boundary and the code fences.
   *
   * @param text The text to show.
   * @returns The same text.
   */
  const emit = (text: string): string => {
    for (const char of text) {
      if (char === '\n') {
        if (/^\s*```/.test(line)) inCode = !inCode;
        line = '';
      } else line += char;
      last = char;
    }
    return text;
  };
  const run = (input: string, ended: boolean) => {
    let text = input;
    let out = '';
    let removed = 0;
    while (text !== '') {
      if (dropping) {
        const lineBreak = text.indexOf('\n');
        if (lineBreak === -1) return { text: out, removed };
        text = text.slice(lineBreak);
        dropping = false;
        continue;
      }
      // Inside a code block (or on a fence line), whole lines pass untouched.
      if (inCode || /^\s*```/.test(line + text.slice(0, 3))) {
        const lineBreak = text.indexOf('\n');
        if (lineBreak === -1) {
          out += emit(text);
          return { text: out, removed };
        }
        out += emit(text.slice(0, lineBreak + 1));
        text = text.slice(lineBreak + 1);
        continue;
      }
      const lineBreak = text.indexOf('\n');
      const segment = lineBreak === -1 ? text : text.slice(0, lineBreak);
      let decided = false;
      for (let index = 0; index < segment.length; index += 1) {
        const before = index === 0 ? last : segment[index - 1]!;
        const rest = segment.slice(index).toLowerCase();
        if (!rest.startsWith('[') && wordChar(before)) continue;
        const found = phraseAt(rest, lineBreak !== -1 || ended);
        if (found === 'yes') {
          out += emit(segment.slice(0, index));
          removed += 1;
          dropping = true;
          text = text.slice(index);
          decided = true;
          break;
        }
        if (
          found === 'wait' ||
          (lineBreak === -1 && !ended && PROTOCOL_PHRASES.some((phrase) => phrase.startsWith(rest)))
        ) {
          out += emit(segment.slice(0, index));
          held = text.slice(index);
          return { text: out, removed };
        }
      }
      if (decided) continue;
      if (lineBreak === -1) {
        out += emit(text);
        text = '';
      } else {
        out += emit(text.slice(0, lineBreak + 1));
        text = text.slice(lineBreak + 1);
      }
    }
    return { text: out, removed };
  };
  return {
    push(piece) {
      const input = held + piece;
      held = '';
      return run(input, false);
    },
    end() {
      const input = held;
      held = '';
      const result = run(input, true);
      dropping = false;
      return result;
    },
  };
}

/** The most text the leading-line guard holds or drops before it lets the reply through as it is. */
const MAX_LEADING_CHARS = 500;
const MAX_DROPPED_CHARS = 1_200;

/** A filler the model opens with when it thinks aloud ("Hmm, ", "Um. "), taken off the first line. */
const LEADING_FILLER = /^(?:hmm+|umm*|uhh*|erm+)(?:[,.!…:-]+\s*|\s+)/i;

/** Protocol v2's own leading talk: naming the moment ("The moment is a statement…", "Moment: invite"). */
const MOMENT_TALK =
  /^\W*(?:the )?moment(?: to answer)?(?: now)?\s*(?:is|:|=)[^\n]*\b(?:question|room|invite|invitation|statement|smalltalk|small talk|calltalk|unclear|garbled)\b/i;

/**
 * Whether a complete leading line is talk, not the answer: the old guards' tests (isLeadingTalk()) or v2's own
 * (MOMENT_TALK).
 *
 * @param line One complete line.
 * @returns True when it is dropped.
 */
function leadingTalk(line: string): boolean {
  return isLeadingTalk(line) || MOMENT_TALK.test(line.trim());
}

/**
 * Whether the start of a line may still turn out to be talk (so it is held to its end).
 *
 * @param text The line so far (white space at the start removed).
 * @returns True to hold it.
 */
function mayBeTalk(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    reasoningOpener(text) !== 'no' ||
    lower.startsWith('the moment') ||
    lower.startsWith('moment') ||
    'the moment'.startsWith(lower) ||
    'moment:'.startsWith(lower)
  );
}

/**
 * Protocol v2's reply reader, around the model's text stream (after any first-token fallback). In order:
 * 1. the card's label first, before any text: the moment's provisional type, the reader and the moment (so the card's
 *    layout is known before the first word);
 * 2. the text: a leading line of talk about the format is dropped (the old guards, for one release), the machine lines
 *    ("[[meta|…]]", and a "[[question|…]]" out of old habit) are taken out, stray "[[…]]" tags too, and the
 *    protocol-word backstop runs on every line;
 * 3. at the end, from the machine line: the final label (its TYPE and SOURCE; garbled only when no text was shown or
 *    the moment was garbled, and never "none") and the card's line (its SUMMARY).
 *
 * @param source The model's text pieces, finishing with its result.
 * @param plan   What was decided before the answer.
 * @param stats  Filled for the route's log line.
 * @returns The reply's items.
 * Called from: app/api/answer/route.ts; scripts; tests
 */
export async function* withLiveProtocol<R>(
  source: AsyncGenerator<string, R, undefined>,
  plan: Pick<LivePlan, 'target' | 'moment'>,
  stats: ProtocolStats,
): AsyncGenerator<ReplyItem, R, undefined> {
  const type = plan.moment ? provisionalType(plan.moment) : 'other';
  const first: AnswerMeta = {
    type,
    target: plan.target,
    source: 'general',
    ...(plan.moment ? { moment: plan.moment } : {}),
  };
  yield { meta: first };
  const machine = createMachineLineFilter([META_LINE_NAME, 'question']);
  const tags = createTagFilter();
  const words = createProtocolFilter();
  let leading = true;
  let held = '';
  let dropped = 0;
  let started = false;
  let metaValue: string | null = null;
  let questionValue: string | null = null;
  /**
   * The shown text of a piece, after the machine lines, the tags and the backstop.
   *
   * @param piece Raw text.
   * @param ended True at the end.
   * @returns The text to show.
   */
  const clean = (piece: string, ended: boolean): string => {
    const pushed = machine.push(piece);
    const fromEnd = ended ? machine.end() : { text: '', lines: [] };
    for (const found of [...pushed.lines, ...fromEnd.lines]) {
      if (found.name === META_LINE_NAME) metaValue = found.value;
      else questionValue = found.value;
    }
    const b = tags.push(pushed.text + fromEnd.text);
    stats.strippedTags += b.removed;
    let shown = b.text;
    if (ended) {
      const rest = tags.end();
      stats.strippedTags += rest.removed;
      shown += rest.text;
    }
    const c = words.push(shown);
    stats.protocolWords += c.removed;
    let out = c.text;
    if (ended) {
      const rest = words.end();
      stats.protocolWords += rest.removed;
      out += rest.text;
    }
    // White space before the first word is never shown.
    if (!started) {
      out = out.trimStart();
      if (out !== '') started = true;
    }
    return out;
  };
  /**
   * The leading-line guard: what of the held start can go on now.
   *
   * @param ended True at the end.
   * @returns The text released ('' while held).
   */
  const lead = (ended: boolean): string => {
    for (;;) {
      held = held.trimStart();
      if (held === '' || dropped > MAX_DROPPED_CHARS || held.startsWith('[')) {
        leading = held === '' && !ended;
        if (!leading) {
          const out = held;
          held = '';
          return out;
        }
        return '';
      }
      const lineBreak = held.indexOf('\n');
      const complete = lineBreak !== -1 || ended;
      const firstLine = lineBreak === -1 ? held : held.slice(0, lineBreak);
      if (complete && leadingTalk(firstLine)) {
        dropped += firstLine.length;
        stats.droppedLeadingText = true;
        held = lineBreak === -1 ? '' : held.slice(lineBreak + 1);
        continue;
      }
      if (!complete && mayBeTalk(held) && held.length <= MAX_LEADING_CHARS) return '';
      leading = false;
      // A spoken filler before the first word ("Hmm, …") is not the user's words: the rest of the line stays.
      const stripped = held.replace(LEADING_FILLER, '');
      const out = stripped === held ? held : stripped.charAt(0).toUpperCase() + stripped.slice(1);
      held = '';
      return out;
    }
  };
  let sent = false;
  try {
    for (;;) {
      const next = await source.next();
      if (next.done) {
        const text = clean(leading ? lead(true) : '', true);
        if (text !== '') {
          sent = true;
          yield text;
        }
        if (metaValue !== null) {
          stats.metaLine = true;
          const read = readMetaLine(metaValue);
          // Garbled only when nothing was shown; "none" never (a press always gets words, or the page asks again).
          // A garbled moment stays garbled whatever the line says: the page hid any text under the first label
          // and must end on its notice, never on an empty card (16 Dec 2026).
          const finalType =
            plan.moment === 'garbled' || read.type === 'none' || (read.type === 'garbled' && sent)
              ? type
              : read.type === 'other' && plan.moment
                ? type
                : read.type;
          yield { meta: { ...first, type: finalType, source: read.source } };
          const summary = read.summary;
          if (finalType !== 'garbled' && summary && !isTemplateQuestion(summary)) {
            yield { question: summary };
          }
        } else if (questionValue && !isTemplateQuestion(questionValue)) {
          yield { question: questionValue };
        }
        return next.value;
      }
      let piece = next.value;
      if (leading) {
        held += piece;
        piece = lead(false);
        if (piece === '') continue;
      }
      const text = clean(piece, false);
      if (text !== '') {
        sent = true;
        yield text;
      }
    }
  } finally {
    await source.return(undefined as R);
  }
}
