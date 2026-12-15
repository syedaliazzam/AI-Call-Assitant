/**
 * File: apps/web/src/server/answer-meta.ts
 * Purpose: Removes the hidden first line ("[[coding|call|docs]]") from a streaming Claude reply and
 *          hands it on as one item of its own, so the browser never sees it as answer text and the
 *          time to the first word counts from the first word the user can read. Since v1.0.2 it
 *          also removes the hidden last line ("[[question|…]]", ADR-0037) the same way. ADR-0089: a reply
 *          that breaks the app contract (no hidden first line, stray tags) is still shown cleanly. ADR-0189: short
 *          lines of self-talk about writing the reply ("Here's what I'd say.", "Wait, that was wrong; here is the
 *          correct reply:") before the answer's first line are dropped too (isSelfTalk()). ADR-0190: so is a
 *          leading line of reasoning about the hidden label's fields ("Hmm, wait — the type should be concept and
 *          for should be kite… Correcting:"), whatever its length (isLabelTalk()).
 * Used by: app/api/answer/route.ts; scripts/eval-answers.ts, scripts/measure-first-word.ts
 * Depends on: @kite/shared (splitMetaLine, AnswerMeta)
 * Architecture: docs/decisions/ADR-0030-ask-kite-and-adaptive-answers.md,
 *               docs/decisions/ADR-0089-global-prompts-with-locked-contract.md,
 *               docs/decisions/ADR-0189-live-answers-self-talk-and-empty-replies.md,
 *               docs/decisions/ADR-0190-live-answers-search-source-quality.md
 *
 * Nothing is held back once the line has passed: every later piece goes out as it arrives.
 */
import 'server-only';
import {
  ANSWER_TYPES,
  answerTypeOf,
  createQuestionLineFilter,
  isTemplateQuestion,
  leadingTemplateLine,
  MAX_QUESTION_LINE_CHARS,
  splitMetaLine,
  type AnswerMeta,
  type AnswerTarget,
} from '@kite/shared';

/** What the hidden first line said, as one item of a reply. */
export interface ReplyMeta {
  /** Its contents. */
  meta: AnswerMeta;
}

/** What the hidden last line said (v1.0.2, ADR-0037), as one item of a reply. */
export interface ReplyQuestion {
  /** The question the answer is for, cleaned up by Claude. Never logged. */
  question: string;
}

/** A reply's item: a piece of answer text, or what a hidden line said. */
export type ReplyItem = string | ReplyMeta | ReplyQuestion;

/**
 * ADR-0188: what the answer is waiting for before its first word ('checking': a web search), sent as a 'status'
 * event. Not answer text and not a hidden line: it is added around the reply (freshFacts.ts withFreshFacts()),
 * after the contract's wrappers, which never see it.
 */
export interface ReplyStatus {
  /** What the server is doing. */
  status: 'checking';
}

/**
 * ADR-0103: the most text held while a reply that did not open with its hidden line might still put
 * it on the next line. Measured stray openings were one line: a single word, a sentence of
 * self-correction, and 64 words of reasoning (about 380 characters). A longer first line is released
 * as answer text, so a reply with no hidden line at all is never held for long.
 */
export const MAX_LEADING_CHARS = 500;

/** ADR-0112: how withAnswerMeta() treats a reply that opens with a copied template. */
export interface AnswerMetaOptions<R> {
  /**
   * Live answers: when given, a reply whose leading text holds a copied template line
   * ("[[type|for|source]]", "[[question|…]]"; @kite/shared leadingTemplateLine()) ends at once, with no
   * item sent, and returns this result (the model's stream is stopped, so its own result never comes).
   * The browser then sees a reply with no text and asks again once (features/live/useLiveAnswers.ts).
   * Without it (the Ask AI page), the template line is dropped and the real line looked for after it.
   */
  stopOnTemplate?: () => R;
  /**
   * ADR-0143, live answers: instead of stopping on a copied template, read the reply's start tolerantly.
   * Every hidden-looking line before the answer is taken out (a copied template, the question line written
   * first, a cross of the two such as "[[question|When is it due?|call|docs]]", whose question and label are
   * kept), and so are lines of reasoning about the format ("Wait, the required format says…", "Hidden line:
   * …"). The answer is shown whenever any text is left; only a reply with no answer text at all ends empty, and
   * the page then asks again once (ADR-0112). The prompt is unchanged.
   */
  tolerant?: boolean;
  /**
   * ADR-0173 (with `tolerant`, the second try of an empty reply): when the reply's only text was taken for talk about
   * the format ("Question: …", "several things … to cover", which a person being played may really say), that text is
   * the answer after all. Talk about the hidden lines themselves stays out.
   */
  keepOnlyText?: boolean;
}

/**
 * ADR-0173: talk about the hidden lines or the contract, which is never an answer. ADR-0175: "the contract" counts only
 * with words about the reply's format on the same line: a role-play about a deal says "the contract says…" (it was
 * never kept, so such a reply came back empty twice), and so may a real answer.
 */
const CONTRACT_TALK =
  /hidden (?:type |first |question |last |meta )?line|required format|the format (?:says|requires)|app (?:contract|reminder)|the contract\b[^\n]*\b(?:hidden|format|garbled|none|reminder|tag)\b|let me (?:produce|write|redo|fix|start over)|mapping:|(?:type|for|source)\s*=|final output:|\[\[/i;

/** ADR-0173: a visible label before an answer's own words. */
const VISIBLE_LABEL = /^\s*(?:\*\*)?question\s*(?:\*\*)?\s*:\s*/i;

/** A complete hidden question line at the very start of the text, with the line break after it. */
const LEADING_QUESTION_LINE = /^\[\[\s*question\s*\|([^[\]\n]*)\]\][ \t]*(?:\n|$)/i;

/** ADR-0143: a complete hidden question tag at the very start of the text, whatever follows it on the line. */
const LEADING_QUESTION_TAG = /^\[\[\s*question\s*\|([^[\]\n]*)\]\][ \t]*\n?/i;

/**
 * ADR-0143: a line of reasoning about the reply's format, which the model sometimes writes before the answer
 * after getting its hidden lines mixed up (measured: "Wait, the required format says start with hidden type
 * line. Let me produce:", "Hmm, I need to write the hidden type line exactly: …", "Hidden line: the app shows
 * the answer…", "— mapping: type=sales, for=call", "line: type sales, for call, source docs.", "Actually, this is a
 * question for the call…", "Per the app reminder…"). Only the format's own words count, so an answer's first line
 * is never taken for one. ADR-0157: also the reasoning the "since the last answer" window can bring before the
 * answer (a visible "Question: …" line, "They're really asking about…", an echo of the window's tag or of
 * "since your last answer", "They asked several things, so I'll cover…"). An answer is written in the first person
 * ("I", "we"), so these never open one.
 */
const FORMAT_TALK =
  /\b(?:hidden (?:type |first |question |last |meta )?line|required format|the format (?:says|requires)|app (?:contract|reminder)|the contract (?:requires|says)\b[^\n]*\b(?:hidden|format|garbled|none|reminder|tag)\b|let me (?:produce|write|redo|fix|start over)\b|mapping:|(?:type|for|source)\s*=|type \w+, for (?:call|kite)|(?:a|this) question for the call|answered for the call|for is (?:call|kite)|correct the classification|final output:)|\[\[\s*type\s*\||^\s*(?:\*\*)?question\s*(?:\*\*)?\s*:|<\/?since_last_answer>|\bsince (?:my|your|the) last answer\b|^\s*answer for the call\b|\b(?:the other person|they)(?:'re|’re| are| is)? (?:really |mainly |actually )?asking\b|\bseveral (?:things|questions)\b[^\n]*\b(?:cover|answer|address)/i;

/**
 * ADR-0194: whether a complete leading line is talk about the reply's format or self-talk (FORMAT_TALK, isSelfTalk()),
 * for protocol v2's leading-line guard (server/liveProtocol.ts). The same tests withAnswerMeta() applies.
 *
 * @param line One complete line of the reply's start.
 * @returns True when the line is to be dropped.
 * Called from: server/liveProtocol.ts; tests
 */
export function isLeadingTalk(line: string): boolean {
  return isSelfTalk(line) || FORMAT_TALK.test(line);
}

/**
 * ADR-0143: how a line of reasoning about the format opens (measured: "— mapping: …", "line: type sales…",
 * "Actually, this is a question for the call…", "Hmm, wait…", "Per the app reminder…", "The question is about
 * … Per the app reminder"). An answer line seldom opens this way, so only such a line is held to its end.
 */
const REASONING_OPENERS: readonly string[] = [
  '—',
  '-- ',
  'line:',
  'actually',
  'hmm',
  'wait',
  'per the',
  'the question is',
  'okay,',
  'ok,',
  'so the',
  'note to self',
  // ADR-0157: a press now sends everything said since the last answer, and the model works out what to answer.
  // Reasoning about that ("They're asking about…", "The other person is…", a visible "Question:" label, an echo
  // of the window) is held to its line's end, so FORMAT_TALK can drop it.
  "they're ",
  'they’re ',
  'they are ',
  'they asked',
  'the other person',
  'question:',
  '**question',
  '<since',
  'answer for the call',
  // ADR-0189: self-talk about writing the reply, measured on web-searched answers ("Here's what I'd say.", "Wait,
  // that was wrong; here is the correct reply:"). Each is held to its line's end, so SELF_TALK can drop it.
  "here's what i",
  'here is what i',
  "here's the correct",
  'here is the correct',
  "here's my corrected",
  'here is my corrected',
  'scratch that',
  'correction',
  // ADR-0190: a line announcing a correction of the hidden label is held to its end too, so isSelfTalk() can drop it.
  'correcting',
  'oops',
  'i need to format',
  "i'll write it",
  'i will write it',
];

/**
 * ADR-0189: self-talk about writing or redoing the reply, which is never an answer (measured on web-searched answers:
 * "Hmm, I need to format per contract.", "Here's what I'd say.", "Hmm, I'll write it properly now.", "Wait, that
 * was wrong; here is the correct reply:"). Narrow on purpose: an announcement ("here is the correct reply", "what
 * I'd say") or "scratch that" counts only when it ends the line, so "Here is the correct answer: Paris." stays an
 * answer.
 */
const SELF_TALK =
  /\bformat(?:ted)? (?:it )?per (?:the )?contract\b|\bi need to (?:format|follow the format|write (?:it|this|the (?:answer|reply)))\b|\b(?:i'll|i will|let me) (?:write|format|redo|rewrite|fix|try) (?:it|this|that|again|properly|the (?:answer|reply))\b|\b(?:write|format) it (?:properly|correctly|again)\b|\bhere(?:'s| is) (?:what i(?:'d| would) say|(?:the|my) (?:correct|corrected|right|proper|real|actual|fixed|better) (?:reply|answer|version|response))\s*[:.]?\s*$|\bscratch that\W*$|^\W*correction\W*$/i;

/**
 * ADR-0189: the longest line taken for self-talk, in characters. The measured lines were 20 to 50 characters; a longer
 * line is more likely to carry an answer after its first words, so it is shown.
 */
const SELF_TALK_MAX_CHARS = 100;

/**
 * ADR-0189: whether a complete leading line is self-talk about writing the reply: a short line that opens like
 * reasoning (reasoningOpener() says 'yes') and says something only a model writing its reply would say (SELF_TALK).
 *
 * @param line One complete line of the reply's start.
 * @returns True when the line is to be dropped.
 * Called from: withAnswerMeta() (tolerant); tests
 */
export function isSelfTalk(line: string): boolean {
  const text = line.replace(/[‘’]/g, "'").trim();
  // ADR-0190: talk about the hidden label's fields is dropped whatever its length.
  if (isLabelTalk(text, true)) return true;
  if (text.length > SELF_TALK_MAX_CHARS) return false;
  if (reasoningOpener(text) === 'yes' && SELF_TALK.test(text)) return true;
  return INTERJECTION.test(text) && SELF_REFERENCE.test(text);
}

/**
 * ADR-0189: an interjection that opens a line of self-talk ("Hmm,", "Wait,", "Oops."), with its punctuation, so
 * "Wait times fell…" is not one.
 */
const INTERJECTION = /^(?:hmm+|wait|oops)\s*[,.!…—–-]/i;

/**
 * ADR-0189: what a model says about its own work on the reply (measured: "Hmm, I'll check the web results for you.",
 * "Wait, let me correct that. The web search shows a clear answer, so here it is."). Only after an INTERJECTION:
 * "Hmm, I'll be honest: we missed the date." stays an answer.
 */
const SELF_REFERENCE =
  /\b(?:i'll|i will|let me|i need to|i should) (?:check|look|write|fix|redo|correct|rephrase|format|answer|try|start over)\b|\b(?:web|search) (?:results?|search)\b|\bhere it is\b|\bthat was wrong\b|\bthe (?:format|contract|reply)\b/i;

/**
 * ADR-0190: how a line of reasoning about the hidden label opens ("Hmm, wait —", "Correcting:", "Let me…", "I need
 * to…", "Actually,"). Words, not prefixes, so "Waiting lists…" and "Somewhere…" are not openers.
 */
const LABEL_TALK_OPENER =
  /^\W*(?:hmm+|wait|actually|okay|ok|so|correcting|correction|oops|let me|i need to|i should)\b/i;

/** ADR-0190: the hidden label's values (@kite/shared ANSWER_TYPES, AnswerTarget, AnswerSource). */
const LABEL_VALUES = `(?:${[...ANSWER_TYPES, 'call', 'kite', 'docs', 'general', 'example'].join('|')})`;

/**
 * ADR-0190: what a model says about the hidden label's fields while it decides them (measured on web-searched answers,
 * 14 Dec 2026: "the type should reflect the question", "source is general/web", "for should be kite", "type should
 * be concept, for kite, source general…", "so source docs?", "this is a typed question", "I'll use docs"). Each
 * counts once, by field. A field named with no label grammar ("the type of plan", "open source docs say…") is not
 * one.
 */
const LABEL_FIELDS: readonly RegExp[] = [
  // The type: "the type should…", "type = concept", "type is concept".
  new RegExp(
    `\\btype\\s*(?:should|must|would|needs? to|has to|=|:)|\\btype (?:is|be) ${LABEL_VALUES}\\b`,
    'i',
  ),
  // Who it is for: "for should be kite", "for = call", "for kite," (a list of values, not "for call centres").
  /\bfor\s*(?:should|must|would|=|:)\s*(?:be\s+)?(?:call|kite)\b|\bfor (?:is |be )?(?:call|kite)\s*(?:[,;.?!)/]|$)/i,
  // The source: "source is general/web", "source docs?", "source general…", "source should be docs".
  /\bsource\s*(?:should|must|would|=|:|is)\s*(?:be\s+)?(?:docs|call|general|example)\b|\bsource (?:docs|call|general|example)\s*(?:[,;.?!)/…]|$)/i,
  // The label itself, or the mode the question came in.
  /\b(?:the|my) (?:label|header|meta line|hidden line|first line)\b|\b(?:a|this is a) typed (?:\w+ )?question\b|\b(?:i'll|i will|let me|i should) use (?:docs|general|example)\b/i,
];

/** ADR-0190: a line that ends by announcing a correction ("… Correcting:"). */
const ENDS_CORRECTING = /\bcorrecting\W*$/i;

/**
 * ADR-0190: whether a leading line is reasoning about the hidden label: it opens like reasoning (LABEL_TALK_OPENER)
 * and names two of the label's fields with label grammar (LABEL_FIELDS), or names one and ends with "Correcting:".
 * Whatever its length: the measured lines were 150 to over 500 characters, past ADR-0189's limit.
 *
 * @param text     The line (curly apostrophes already made straight), or the start of one.
 * @param complete True when the line has ended; the "Correcting:" ending is only read then.
 * @returns True when the line is talk about the label.
 * Called from: isSelfTalk(); withAnswerMeta() (tolerant), to hold such a line past MAX_LEADING_CHARS
 */
function isLabelTalk(text: string, complete: boolean): boolean {
  if (!LABEL_TALK_OPENER.test(text)) return false;
  const fields = LABEL_FIELDS.filter((field) => field.test(text)).length;
  return fields >= 2 || (complete && fields === 1 && ENDS_CORRECTING.test(text));
}

/**
 * ADR-0143: whether text after the label opens like reasoning about the format.
 *
 * @param text The text so far (white space at the start removed).
 * @returns 'yes', 'maybe' (too short to tell yet) or 'no'.
 * Called from: withAnswerMeta() (tolerant); ADR-0194: server/liveProtocol.ts (protocol v2's leading-line guard)
 */
export function reasoningOpener(text: string): 'yes' | 'maybe' | 'no' {
  // ADR-0189: curly apostrophes made straight ("Here’s what I’d say"), so one opener covers both.
  const start = text.toLowerCase().replace(/[‘’]/g, "'");
  if (REASONING_OPENERS.some((opener) => start.startsWith(opener))) return 'yes';
  return REASONING_OPENERS.some((opener) => opener.startsWith(start)) ? 'maybe' : 'no';
}

/** ADR-0143: the most text taken out before the answer, in characters (then the rest is shown as it is). */
const MAX_DROPPED_CHARS = 1_200;

/** ADR-0143: the words that name a hidden line's slots instead of filling them. */
const SLOT_WORDS: ReadonlySet<string> = new Set(['type', 'for', 'source', 'question', '…', '...']);

/**
 * ADR-0143: reads a hidden question line that also holds other values ("[[question|When is it due?|call|docs]]",
 * "[[question|for|source]]"): its question, when the first value is one, and a label from the other values,
 * when they name a reader or a source.
 *
 * @param values The line's values after "question", trimmed.
 * @returns The question (or null) and the label (or null).
 * Called from: withAnswerMeta() (tolerant)
 */
export function mergedQuestionLine(values: readonly string[]): {
  question: string | null;
  meta: AnswerMeta | null;
} {
  const [first = '', ...rest] = values;
  const question =
    first !== '' && !SLOT_WORDS.has(first.toLowerCase()) && !isTemplateQuestion(first)
      ? first.replace(/\s+/g, ' ')
      : null;
  const words = rest.map((value) => value.toLowerCase()).filter((value) => !SLOT_WORDS.has(value));
  const named = words.some((value) =>
    ['call', 'kite', 'docs', 'general', 'example'].includes(value),
  );
  if (!named) return { question, meta: null };
  // The type is the first value when it is one; otherwise the label has no type ("other").
  const typed = words[0] && answerTypeOf(words[0]) !== 'other' ? words : ['other', ...words];
  const split = splitMetaLine(`[[${typed.join('|')}]]`);
  return { question, meta: split.state === 'found' ? split.meta : null };
}

/** What leadingText() decides about text that did not open with the hidden first line. */
type LeadingDecision =
  | {
      /** Not enough text yet to tell: keep holding. */
      kind: 'wait';
    }
  | {
      /** No hidden first line is coming next: show the text as the answer (today's fallback). */
      kind: 'release';
    }
  | {
      /** A leading hidden question line: taken out; keep looking after it. */
      kind: 'question';
      /** The question, or null when the line was malformed ("[[question|for|source]]"). */
      question: string | null;
      /** The text after the line. */
      rest: string;
    }
  | {
      /** Stray text, then the hidden first line on the next line: the stray text is dropped. */
      kind: 'drop';
      /** The text from the hidden first line on. */
      rest: string;
    };

/**
 * ADR-0103: decides what to do with the start of a reply that did not open with its hidden first line
 * (splitMetaLine() said 'none'). A leading "[[question|…]]" line is taken out (the model sometimes
 * writes the last hidden line first); a first line of stray text (a word, a self-correction, reasoning)
 * is dropped when the hidden first line follows on the next line. Anything else is the answer.
 *
 * @param text The reply so far (white space at the start already removed).
 * @param ended True when no more text will come.
 * @returns See LeadingDecision.
 * Called from: withAnswerMeta()
 */
function leadingText(text: string, ended: boolean): LeadingDecision {
  if (/^\[\[\s*question\s*\|/i.test(text)) {
    const line = LEADING_QUESTION_LINE.exec(text);
    if (line) {
      const value = line[1]!.replace(/\s+/g, ' ').trim();
      // A "|" means the model filled the first line's slots into the question line
      // ("[[question|for|source]]"): not a question, never shown.
      return {
        kind: 'question',
        question: value === '' || value.includes('|') ? null : value,
        rest: text.slice(line[0].length).trimStart(),
      };
    }
    // Still arriving: hold it, within the question line's own limit.
    const open = !text.includes('\n') && !ended && text.length <= MAX_QUESTION_LINE_CHARS;
    return open ? { kind: 'wait' } : { kind: 'release' };
  }
  const lineBreak = text.indexOf('\n');
  if (lineBreak === -1) {
    return !ended && text.length <= MAX_LEADING_CHARS ? { kind: 'wait' } : { kind: 'release' };
  }
  const next = text.slice(lineBreak + 1).trimStart();
  if (next === '') return ended ? { kind: 'release' } : { kind: 'wait' };
  const split = splitMetaLine(next);
  if (split.state === 'found') return { kind: 'drop', rest: next };
  return split.state === 'waiting' && !ended ? { kind: 'wait' } : { kind: 'release' };
}

/**
 * Wraps a reply, moving its hidden first line and its hidden last line out of the text. A reply
 * without them is passed through whole, so an odd reply is never lost; a hidden line that breaks
 * is dropped rather than shown (createQuestionLineFilter()).
 *
 * ADR-0103: nothing written before the hidden first line is shown. A reply that opens with it is
 * passed on exactly as before (no added wait). One that does not is held for its first line only
 * (at most MAX_LEADING_CHARS): when the hidden first line follows, the stray line is dropped and the
 * real meta is used; a copied placeholder first line ("[[type|for|source]]") is dropped and the real
 * line looked for after it; a leading "[[question|…]]" line is taken out (a malformed one,
 * "[[question|for|source]]", never becomes the card's question); otherwise the text is the answer.
 *
 * ADR-0112: with `options.stopOnTemplate` (live answers), a copied template line in the leading text
 * ends the reply at once instead (see AnswerMetaOptions). A hidden last line holding a placeholder
 * ("[[question|…]]") is taken out but never becomes the card's question.
 *
 * @param source  The reply's text pieces, finishing with its result.
 * @param stats   Optional: `droppedLeadingText` is set when stray text before the hidden line was
 *                dropped; ADR-0112: `templatedReply` when the reply was stopped on a copied template
 *                (the route logs both; flags only, never the text).
 * @param options Optional: see AnswerMetaOptions.
 * @returns The same reply, with `{ meta }` as an item before the first word and `{ question }`
 *          where the last line completes.
 * Called from: POST handler in app/api/answer/route.ts; scripts; tests
 */
export async function* withAnswerMeta<R>(
  source: AsyncGenerator<string, R, undefined>,
  stats?: Pick<ContractStats, 'droppedLeadingText' | 'templatedReply'>,
  options: AnswerMetaOptions<R> = {},
): AsyncGenerator<ReplyItem, R, undefined> {
  // 'looking' for the line; 'trimming' the white space after it, which can arrive in later
  // pieces; 'passing' everything else on as it comes.
  let state: 'looking' | 'trimming' | 'passing' = 'looking';
  let held = '';
  // Every piece of answer text goes through this, so the hidden last line never reaches the
  // browser; text without "[" passes straight through, so nothing is delayed.
  const lastLine = createQuestionLineFilter();
  /**
   * The items for one piece of answer text, after the last-line filter.
   *
   * @param piece The text.
   * @returns Zero, one or two items (text, then the question).
   */
  const filtered = (piece: string): ReplyItem[] => {
    const { text, question } = lastLine.push(piece);
    sentText ||= text.trim() !== '';
    // ADR-0112: a placeholder last line ("[[question|…]]") is no question: the page keeps its own.
    const real = question && !isTemplateQuestion(question) ? question : undefined;
    return [...(text ? [text] : []), ...(real ? [{ question: real }] : [])];
  };
  // ADR-0112: set when the leading text held a copied template and the reply is to stop.
  let templated = false;
  // ADR-0143 (tolerant): how much was taken out before the answer, and whether a label was already sent.
  let dropped = 0;
  let sawMeta = false;
  // ADR-0173: the lines taken for talk about the format, kept in case they were all the reply had.
  const talk: string[] = [];
  let sentText = false;
  // try/finally: when the browser disconnects, the wrapped reply must stop too, or Claude keeps
  // writing (and billing) an answer nobody reads.
  /**
   * ADR-0103: the 'looking' step. Finds the hidden first line, or decides what the text before it is.
   *
   * @param ended True when no more text will come.
   * @returns The items to send now, and whether to keep looking.
   */
  const look = (ended: boolean): { items: ReplyItem[]; looking: boolean } => {
    const items: ReplyItem[] = [];
    for (;;) {
      held = held.trimStart();
      if (options.tolerant && dropped < MAX_DROPPED_CHARS) {
        // ADR-0143: a question tag written first (alone, with other values, or with chatter after it on the same
        // line): its question and any label are kept, the tag goes, and what follows is read like any other start.
        const merged = LEADING_QUESTION_TAG.exec(held);
        if (merged) {
          const read = mergedQuestionLine(merged[1]!.split('|').map((value) => value.trim()));
          if (read.question) items.push({ question: read.question });
          if (read.meta && !sawMeta) {
            sawMeta = true;
            items.push({ meta: read.meta });
          }
          dropped += merged[0].length;
          held = held.slice(merged[0].length);
          if (stats) stats.droppedLeadingText = true;
          continue;
        }
        // ADR-0143: a line of reasoning about the format before the answer goes too.
        const lineBreak = held.indexOf('\n');
        const firstLine = lineBreak === -1 ? held : held.slice(0, lineBreak);
        const complete = lineBreak !== -1 || ended;
        if (!held.startsWith('[')) {
          // ADR-0189: self-talk about writing the reply goes too, and is never kept as a last-resort answer.
          const selfTalk = complete && isSelfTalk(firstLine);
          if (complete && (selfTalk || FORMAT_TALK.test(firstLine))) {
            dropped += firstLine.length;
            if (!selfTalk && !CONTRACT_TALK.test(firstLine)) talk.push(firstLine.trim());
            held = lineBreak === -1 ? '' : held.slice(lineBreak + 1);
            if (stats) stats.droppedLeadingText = true;
            continue;
          }
          // ADR-0190: a line already seen to be talk about the hidden label is held to its end, past
          // MAX_LEADING_CHARS (it can run over 500 characters), so the check above can drop it.
          if (
            !complete &&
            held.length <= MAX_DROPPED_CHARS &&
            isLabelTalk(firstLine.replace(/[‘’]/g, "'"), false)
          ) {
            return { items, looking: true };
          }
          if (sawMeta) {
            // After the label, words go out at once unless the line opens like reasoning; such a line is held
            // until it ends (at most MAX_LEADING_CHARS), so the check above can drop it.
            const opener = reasoningOpener(held);
            if (opener === 'no' || complete || held.length > MAX_LEADING_CHARS) {
              return { items, looking: false };
            }
            return { items, looking: true };
          }
        }
      }
      const template = leadingTemplateLine(held);
      if (template) {
        // ADR-0112: live answers stop here (the browser asks again); nothing of this reply is shown.
        if (options.stopOnTemplate) {
          templated = true;
          return { items: [], looking: false };
        }
        // The copied placeholder is not a meta line: drop it and keep looking.
        held = held.slice(template.length);
        if (stats) stats.droppedLeadingText = true;
        continue;
      }
      const split = splitMetaLine(held);
      if (split.state === 'found' && options.tolerant) {
        // ADR-0143: a label read from a crossed question line comes first; a later line is only taken out, and
        // so is a copied "[[type|…]]" that is not a whole line of its own. Then keep reading: format chatter
        // can follow the label.
        if (!sawMeta && !/^\[\[\s*type\s*\|/i.test(held)) {
          items.push({ meta: split.meta });
          sawMeta = true;
        }
        held = split.rest;
        continue;
      }
      if (split.state === 'found') {
        items.push({ meta: split.meta });
        held = split.rest;
        return { items, looking: false };
      }
      if (split.state === 'waiting' && !ended) return { items, looking: true };
      if (held === '') return { items, looking: !ended };
      const decision = leadingText(held, ended);
      if (decision.kind === 'wait') return { items, looking: true };
      if (decision.kind === 'release') return { items, looking: false };
      if (decision.kind === 'question' && decision.question) {
        items.push({ question: decision.question });
      }
      if (decision.kind === 'drop' && stats) stats.droppedLeadingText = true;
      held = decision.rest;
    }
  };
  try {
    for (;;) {
      const next = await source.next();
      if (next.done) {
        // The reply ended while it could still have been the line: what was held is the answer.
        if (state === 'looking') {
          const { items } = look(true);
          // ADR-0112: a copied template that only completed at the very end: nothing is shown.
          if (templated) {
            if (stats) stats.templatedReply = true;
            return next.value;
          }
          yield* items;
          if (held.trim() !== '') yield* filtered(held.trim());
        }
        const { text, question } = lastLine.end();
        if (text) {
          sentText ||= text.trim() !== '';
          yield text;
        }
        if (options.keepOnlyText && !sentText && talk.length > 0) {
          const only = talk.join('\n').replace(VISIBLE_LABEL, '').trim();
          if (only !== '') yield only;
        }
        if (question && !isTemplateQuestion(question)) yield { question };
        return next.value;
      }
      if (state === 'passing') {
        yield* filtered(next.value);
        continue;
      }
      held += next.value;
      if (state === 'looking') {
        const { items, looking } = look(false);
        // ADR-0112: stop on a copied template; `finally` below stops the model's stream too.
        if (templated && options.stopOnTemplate) {
          if (stats) stats.templatedReply = true;
          return options.stopOnTemplate();
        }
        yield* items;
        if (looking) continue;
        state = 'trimming';
      }
      held = held.trimStart();
      if (held === '') continue;
      state = 'passing';
      yield* filtered(held);
    }
  } finally {
    await source.return(undefined as R);
  }
}

/** ADR-0089: what the contract fallback saw in one reply (counts and flags only, for the log). */
export interface ContractStats {
  /** True when the reply had no hidden first line (the default meta was sent instead). */
  missingMeta: boolean;
  /** True when the reply had no hidden last line (the page uses the transcript's question). */
  missingQuestion: boolean;
  /** How many stray [[…]] tags were taken out of the answer text. */
  strippedTags: number;
  /**
   * ADR-0103: true when text the model wrote before its hidden first line was dropped (set by
   * withAnswerMeta(); absent otherwise).
   */
  droppedLeadingText?: boolean;
  /**
   * ADR-0112: true when a live reply opened with a copied template line and was stopped there, so
   * nothing of it was shown (set by withAnswerMeta(); absent otherwise).
   */
  templatedReply?: boolean;
}

/** Longest stray tag held back while looking for its end ("[[" … "]]"). */
const MAX_TAG_CHARS = 300;

/**
 * The start of a hidden line: "[[", a first value, then "|". ADR-0103: the first value may be any
 * words, not only one: a reply wrote its last line as "[[Tell me about a time…|]]" (the question in the
 * wrong slot), which reached the card. Brackets, "|" and line breaks end the value, so code such as
 * "[[1, 2], [3, 4]]" never matches.
 */
const TAG_START = /^\[\[[^[\]|\n]{1,240}\|/;

/** Text that could still become TAG_START once more arrives ("[[", "[[cod", "[[Tell me", …). */
const TAG_PREFIX = /^\[\[[^[\]|\n]{0,240}$/;

/**
 * Takes complete "[[…]]" tags out of streamed text, so a hidden line the model put in the wrong place
 * never shows. Text without "[[" passes straight through; a "[[" is held until its "]]", a line break or
 * MAX_TAG_CHARS, whichever comes first (then it was not a tag and is passed on as it is).
 *
 * @returns push() for each piece and end() for what is held at the end; both return the text to show
 *          and how many tags were removed.
 * Called from: withContractFallback(); tests
 */
export function createTagFilter(): {
  push: (piece: string) => { text: string; removed: number };
  end: () => { text: string; removed: number };
} {
  let held = '';
  const run = (input: string, ended: boolean) => {
    let text = input;
    let out = '';
    let removed = 0;
    for (;;) {
      const start = text.indexOf('[[');
      if (start === -1) {
        // A single "[" at the very end may be the start of a tag: hold it for the next piece.
        if (!ended && text.endsWith('[')) {
          out += text.slice(0, -1);
          held = '[';
        } else out += text;
        break;
      }
      out += text.slice(0, start);
      const rest = text.slice(start);
      // Only the hidden lines' shape is a tag ("[[type|…]]", "[[question|…]]"): code such as
      // "[[1, 2], [3, 4]]" must pass untouched. Too short to tell yet: hold it for the next piece.
      if (!TAG_START.test(rest)) {
        if (!ended && TAG_PREFIX.test(rest)) {
          held = rest;
          break;
        }
        out += '[[';
        text = rest.slice(2);
        continue;
      }
      const close = rest.indexOf(']]');
      const lineBreak = rest.indexOf('\n');
      if (close !== -1 && (lineBreak === -1 || close < lineBreak) && close <= MAX_TAG_CHARS) {
        removed += 1;
        text = rest.slice(close + 2);
        continue;
      }
      if (!ended && close === -1 && lineBreak === -1 && rest.length <= MAX_TAG_CHARS) {
        held = rest;
        break;
      }
      // Not a tag: pass the brackets on and keep looking after them.
      out += '[[';
      text = rest.slice(2);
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
      return run(input, true);
    },
  };
}

/**
 * ADR-0089's server fallback, around withAnswerMeta(): a reply that breaks the app contract is still
 * shown cleanly. When no hidden first line came before the first words, `fallback` is sent as the meta
 * (the page then shows the default type); stray "[[…]]" tags are taken out of the text; a missing hidden
 * last line is only counted (the page already falls back to the transcript's question). Nothing is
 * logged here: `stats` is filled for the route's own log line.
 *
 * @param source   The reply from withAnswerMeta().
 * @param fallback The meta to send when the reply has none.
 * @param stats    Filled with what was missing (the caller logs it).
 * @returns The same reply, cleaned.
 * Called from: POST handler in app/api/answer/route.ts; tests
 */
export async function* withContractFallback<R>(
  source: AsyncGenerator<ReplyItem, R, undefined>,
  fallback: AnswerMeta,
  stats: ContractStats,
): AsyncGenerator<ReplyItem, R, undefined> {
  const tags = createTagFilter();
  let sawMeta = false;
  let sawQuestion = false;
  /**
   * The items for a piece of shown text: the fallback meta first when none came yet.
   *
   * @param text The cleaned text.
   * @returns The items to send.
   */
  const shown = (text: string): ReplyItem[] => {
    if (text === '') return [];
    if (sawMeta) return [text];
    sawMeta = true;
    stats.missingMeta = true;
    return [{ meta: fallback }, text];
  };
  try {
    for (;;) {
      const next = await source.next();
      if (next.done) {
        const rest = tags.end();
        stats.strippedTags += rest.removed;
        yield* shown(rest.text);
        if (!sawQuestion) stats.missingQuestion = true;
        return next.value;
      }
      const item = next.value;
      if (typeof item !== 'string') {
        if ('meta' in item) {
          // A real meta that arrives after the fallback was sent is dropped (the card shows one).
          if (sawMeta) continue;
          sawMeta = true;
        } else sawQuestion = true;
        yield item;
        continue;
      }
      const cleaned = tags.push(item);
      stats.strippedTags += cleaned.removed;
      yield* shown(cleaned.text);
    }
  } finally {
    await source.return(undefined as R);
  }
}

/**
 * ADR-0107: the user's own choice of who an answer is for (the chat switch, or a screen-only screenshot's
 * private default) decides the card's reader, whatever the model wrote in its hidden line. Measured: with
 * "The user chose: this is a private answer" in the request, Claude Haiku still wrote `call` in 5 of 14
 * screen-only replies. Text and questions pass through unchanged.
 *
 * @param source The reply's items (after withContractFallback()).
 * @param target The user's choice.
 * @returns The same items, each meta with the chosen reader.
 * Called from: app/api/answer/route.ts (when the request names a target); tests
 */
export async function* withChosenTarget<R>(
  source: AsyncGenerator<ReplyItem, R, undefined>,
  target: AnswerTarget,
): AsyncGenerator<ReplyItem, R, undefined> {
  try {
    let next = await source.next();
    while (!next.done) {
      const item = next.value;
      yield typeof item === 'object' && 'meta' in item ? { meta: { ...item.meta, target } } : item;
      next = await source.next();
    }
    return next.value;
  } finally {
    await source.return(undefined as R);
  }
}
