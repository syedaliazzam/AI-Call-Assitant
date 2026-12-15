/**
 * File: packages/shared/src/answer-meta.ts
 * Purpose: What Kite knows about an answer besides its words: the question type, who it is for
 *          (the call, or the user privately) and where its facts come from. Claude writes them in
 *          the same request, as one hidden first line ("[[coding|call|docs]]"), and the server
 *          removes that line before the first word reaches the browser. Since v1.0.2 (ADR-0037)
 *          Claude also ends the answer with a hidden last line holding the cleaned question
 *          ("[[question|…]]"), which the server takes out of the text the same way.
 * Used by: apps/web/src/server/answer-meta.ts, src/server/prompt.ts, src/server/validate.ts,
 *          src/core/answer, src/core/storage/types.ts, src/features (labels), scripts/eval-answers.ts
 * Depends on: ./moment.ts (the LiveMoment type only, ADR-0193); otherwise nothing (types, constants and pure helpers)
 * Architecture: docs/decisions/ADR-0030-ask-kite-and-adaptive-answers.md
 */
import type { LiveMoment } from './moment';

/**
 * What kind of question an answer is for; picks the answer's shape (server/prompt.ts).
 * - `behavioural`: "tell me about a time…".
 * - `concept`: a technical concept.
 * - `coding`: write or fix code.
 * - `design`: system design.
 * - `case`: a case or an estimate.
 * - `sales`: sales or client questions.
 * - `product`: product or demo questions.
 * - `smalltalk`: small talk or wrap-up.
 * - `unclear`: not clear what was asked.
 * - v1.1.0 (ADR-0043), what a screenshot shows: `codefix` (code with an error), `slide`, `table`
 *   (a table or chart), `document`, `webpage`, `unreadable` (nothing can be read, or nothing relevant).
 * - v1.1.0: `garbled`: the words make no sense even in context, so there is nothing to answer.
 * - v1.4 (ADR-0065): `none`: clear words that ask the user nothing (talk about the call itself, such
 *   as "can you repeat that?" or "can you hear me?", or a remark that needs no reply), so there is
 *   nothing to answer either.
 * - v1.2.0: `other`: Claude named a type Kite does not know. The prompt never offers it.
 * - ADR-0107: `task`, what a screenshot shows (not `question`, the hidden last line's tag): a question or task on the screen (a chat message that
 *   asks something, a quiz or multiple-choice question, a form question).
 */
export type AnswerType =
  | 'behavioural'
  | 'concept'
  | 'coding'
  | 'design'
  | 'case'
  | 'sales'
  | 'product'
  | 'smalltalk'
  | 'unclear'
  | 'codefix'
  | 'slide'
  | 'table'
  | 'document'
  | 'webpage'
  | 'unreadable'
  | 'task'
  | 'garbled'
  | 'none'
  | 'other';

/** The question types the answer card's menu offers, in its order. */
export const PICKABLE_ANSWER_TYPES: readonly AnswerType[] = [
  'behavioural',
  'concept',
  'coding',
  'design',
  'case',
  'sales',
  'product',
  'smalltalk',
  'unclear',
];

/** Every question type an answer can carry: what Claude can name, and `other` for anything else. */
export const ANSWER_TYPES: readonly AnswerType[] = [
  ...PICKABLE_ANSWER_TYPES,
  'codefix',
  'slide',
  'table',
  'document',
  'webpage',
  'unreadable',
  'task',
  'garbled',
  'none',
  'other',
];

/** The words on the answer card for each question type. */
export const ANSWER_TYPE_LABELS: Readonly<Record<AnswerType, string>> = {
  behavioural: 'Behavioural',
  concept: 'Technical concept',
  coding: 'Coding',
  design: 'System design',
  case: 'Case or estimate',
  sales: 'Sales or client',
  product: 'Product or demo',
  smalltalk: 'Small talk',
  unclear: 'Unclear',
  codefix: 'Code fix',
  slide: 'Slide',
  table: 'Table or chart',
  document: 'Document',
  webpage: 'Web page',
  unreadable: 'Unreadable',
  task: 'Question on screen',
  garbled: 'Not understood',
  none: 'Nothing to answer',
  other: 'Other',
};

/**
 * Who an answer is for: `call` is a first-person answer the user can say; `kite` is a direct,
 * private answer for the user to read, on any topic.
 */
export type AnswerTarget = 'call' | 'kite';

/** The switch next to the chat box: let Claude decide, or fix who the answer is for. */
export type TargetChoice = 'auto' | AnswerTarget;

/** Where an answer's facts mainly come from. Shown only to the user, never copied or exported. */
export type AnswerSource = 'docs' | 'call' | 'general' | 'example';

/**
 * The private words for each source (`docs` and `example` depend on the session: sourceLabel()).
 */
const SOURCE_LABELS: Readonly<Record<Exclude<AnswerSource, 'docs' | 'example'>, string>> = {
  call: 'From the call',
  general: 'General knowledge',
};

/**
 * The private source tag's words. Documents read "From your CV" in an interview, where the
 * documents are the CV, and "From your documents" otherwise, where saying CV would be wrong.
 * An example story (only with the user's "Full example story" setting) is made up, not backed by the
 * CV, so its tag says so (ADR-0084): "Example — not from your CV" (or "your documents").
 *
 * @param source      The answer's source.
 * @param sessionType The session's type ('interview', 'regular', 'mock'), when there is one.
 * @returns The tag's words.
 * Called from: the answer cards; tests
 */
export function sourceLabel(source: AnswerSource, sessionType?: string): string {
  const documents = sessionType === 'regular' || sessionType === undefined;
  if (source === 'example') {
    return documents ? 'Example — not from your documents' : 'Example — not from your CV';
  }
  if (source !== 'docs') return SOURCE_LABELS[source];
  return documents ? 'From your documents' : 'From your CV';
}

/** What the hidden first line says (ADR-0193: in protocol v2, what the server and the trailing line say). */
export interface AnswerMeta {
  /** The question type. */
  type: AnswerType;
  /** Who the answer is for. */
  target: AnswerTarget;
  /** Where its facts mainly come from. */
  source: AnswerSource;
  /**
   * ADR-0193: protocol v2 only: the moment the reply answers (decided before the answer by code or the server's
   * classifier). The card then says "Responding to:" for a moment that is not a question, and never shows a raw
   * transcript fragment. Absent on every other reply (and every card saved before v2).
   */
  moment?: LiveMoment;
}

/** What to do when the session's documents have no real example to answer from. */
export type MissingInfoMode = 'approach' | 'story';

/** The languages an answer's code can be written in (Settings → Answers). */
export const CODING_LANGUAGES: readonly string[] = [
  'Python',
  'JavaScript',
  'TypeScript',
  'Java',
  'C++',
  'C#',
  'Go',
  'SQL',
];

/** The default coding language: a session on it sends nothing, so its prompt stays the same. */
export const DEFAULT_CODING_LANGUAGE = 'Python';

/** Longest meta line that can still be one: Claude's reply is passed through after this. */
export const MAX_META_LINE_CHARS = 60;

/**
 * The hidden first line, however many values it has and in whatever case: a real reply wrote
 * "[[calculation|for|kite|general]]", which the reader must not see. The first value must be
 * words, so text that only looks similar, such as the list "[[1, 2, 3]]", stays in the answer.
 */
const META_LINE = /^\s*\[\[\s*(\p{L}[\p{L}\p{N}_ -]*?)\s*((?:\|[^[\]\n]*)?)\]\]/u;

/** The source words Kite knows. */
const ANSWER_SOURCES: readonly string[] = ['docs', 'call', 'general', 'example'];

/**
 * ADR-0107: type words the model writes instead of a Kite type, mapped to the type they mean (measured in
 * screenshot replies: "code", "screen", "mcq"). Keys are lower case with spaces, hyphens and underscores
 * removed. Without this map each of them showed "Other" on the card.
 */
export const ANSWER_TYPE_ALIASES: Readonly<Record<string, AnswerType>> = {
  code: 'coding',
  codingproblem: 'coding',
  programming: 'coding',
  algorithm: 'coding',
  bug: 'codefix',
  error: 'codefix',
  debug: 'codefix',
  codeerror: 'codefix',
  mcq: 'task',
  quiz: 'task',
  multiplechoice: 'task',
  chat: 'task',
  message: 'task',
  form: 'task',
  question: 'task',
  onscreenquestion: 'task',
  chart: 'table',
  graph: 'table',
  dashboard: 'table',
  presentation: 'slide',
  doc: 'document',
  pdf: 'document',
  page: 'webpage',
  website: 'webpage',
  site: 'webpage',
  web: 'webpage',
  screen: 'webpage',
  screenshot: 'webpage',
};

/**
 * ADR-0107: a type word as Kite reads it: a known type as it is, a known near-miss as the type it means,
 * anything else as `other`.
 *
 * @param word The first value of the hidden line, cleaned up.
 * @returns The type.
 * Called from: metaFrom(); tests
 */
export function answerTypeOf(word: string): AnswerType {
  if ((ANSWER_TYPES as readonly string[]).includes(word)) return word as AnswerType;
  return ANSWER_TYPE_ALIASES[word.toLowerCase().replace(/[\s_-]+/g, '')] ?? 'other';
}

/**
 * Reads the hidden first line's values. Each unknown value falls back on its own, so one odd word
 * costs one label and not the whole answer. The answer's reader is looked for among all the values
 * after the type, and its source among those after that, so a line with an extra value still
 * marks a private answer as private.
 *
 * @param values The line's values, cleaned up, the type first.
 * @returns The meta.
 * Called from: splitMetaLine()
 */
function metaFrom(values: readonly string[]): AnswerMeta {
  const [type = '', ...rest] = values;
  const source = rest
    .slice(1)
    .filter((value) => ANSWER_SOURCES.includes(value))
    .at(-1);
  return {
    type: answerTypeOf(type),
    target: rest.includes('kite') ? 'kite' : 'call',
    source: (source as AnswerSource | undefined) ?? 'general',
  };
}

/** What splitMetaLine() finds. */
export type MetaSplit =
  | {
      /** Not enough text yet to tell: keep reading. */
      state: 'waiting';
    }
  | {
      /** The text has no meta line: all of it is the answer. */
      state: 'none';
    }
  | {
      /** The meta line was found. */
      state: 'found';
      /** What it says. */
      meta: AnswerMeta;
      /** The text after it, without the white space that follows the line. */
      rest: string;
    };

/**
 * Looks for the hidden first line at the start of a reply, which may still be arriving.
 *
 * @param text The reply so far.
 * @returns See MetaSplit.
 * Called from: apps/web/src/server/answer-meta.ts; scripts/eval-answers.ts; tests
 */
export function splitMetaLine(text: string): MetaSplit {
  const trimmed = text.trimStart();
  if (trimmed === '') return { state: 'waiting' };
  const match = META_LINE.exec(trimmed);
  const values = match
    ? `${match[1]!}${match[2]!}`.split('|').map((value) => value.trim().toLowerCase())
    : [];
  // A reply that opens with the hidden question line is left to the question filter, which keeps
  // the question.
  if (match && values[0] !== 'question') {
    return {
      state: 'found',
      meta: metaFrom(values),
      rest: trimmed.slice(match[0].length).trimStart(),
    };
  }
  // Could this still become a meta line? "[", "[[", or an unfinished "[[coding|ca".
  const couldBe = trimmed.startsWith('[[') || trimmed === '[';
  return couldBe && trimmed.length < MAX_META_LINE_CHARS && !trimmed.includes('\n')
    ? { state: 'waiting' }
    : { state: 'none' };
}

/**
 * The start of the hidden LAST line (v1.0.2, ADR-0037): "[[question|<the question, cleaned>]]".
 * It comes after the answer, so the first word is never delayed by it; the card shows the raw
 * question until it arrives. Rules from before v1.0.2 (the v-previous rollback) never write it.
 */
export const QUESTION_LINE_PREFIX = '[[question|';

/** Longest hidden question line: anything longer is treated as broken and dropped, not shown. */
export const MAX_QUESTION_LINE_CHARS = 240;

/**
 * ADR-0193: the start of a machine line ("[[question|", and in protocol v2 "[[meta|"), with any white space Claude put
 * inside it, for a complete line; the name is the first group.
 *
 * @param names The machine lines' names, lower case.
 * @returns The pattern.
 * Called from: createMachineLineFilter()
 */
function machineLineStart(names: readonly string[]): RegExp {
  return new RegExp(`^\\[\\[\\s*(${names.join('|')})\\s*\\|`, 'i');
}

/** What one look at text that starts with "[" finds. */
type MachineLineCheck =
  | {
      /** Not a machine line: the "[" is answer text. */
      kind: 'no';
    }
  | {
      /** Could still become one: hold the text until more arrives. */
      kind: 'maybe';
    }
  | {
      /** A complete machine line. */
      kind: 'found';
      /** ADR-0193: which line it is (its name, lower case). */
      name: string;
      /** Its cleaned value ('' when Claude left it empty). */
      question: string;
      /** The text after the line, without the line break that ends it. */
      rest: string;
    }
  | {
      /** A machine line that broke (a line break before "]]"): dropped, never shown. */
      kind: 'broken';
      /** The text after the line break. */
      rest: string;
    }
  | {
      /** A machine line longer than the limit with no end yet: drop it up to its line break. */
      kind: 'overflow';
    };

/**
 * Looks at text that starts with "[" and says whether it is (or may become) one of the machine lines (the hidden
 * question line; ADR-0193: also protocol v2's meta line).
 *
 * @param text  Text starting with "[".
 * @param ended True when no more text will come (the reply finished).
 * @param names The machine lines' names, lower case.
 * @param start machineLineStart(names).
 * @returns See MachineLineCheck.
 * Called from: createMachineLineFilter()
 */
function checkMachineLine(
  text: string,
  ended: boolean,
  names: readonly string[],
  start: RegExp,
): MachineLineCheck {
  const found = start.exec(text);
  if (!found) {
    // Too short to tell yet? Compare without white space, so "[[ quest" still counts.
    const compact = text.replace(/\s+/g, '').toLowerCase();
    const couldBe =
      !text.includes('\n') &&
      names.some((name) => {
        const prefix = `[[${name}|`;
        return compact.length < prefix.length && prefix.startsWith(compact);
      });
    return couldBe && !ended ? { kind: 'maybe' } : { kind: 'no' };
  }
  const close = text.indexOf(']]', found[0].length);
  const lineBreak = text.indexOf('\n');
  if (close !== -1 && (lineBreak === -1 || close < lineBreak)) {
    const question = text.slice(found[0].length, close).replace(/\s+/g, ' ').trim();
    // The line's own line break goes with it.
    const rest = text.slice(close + 2).replace(/^[ \t]*\n/, '');
    return { kind: 'found', name: found[1]!.toLowerCase(), question, rest };
  }
  if (lineBreak !== -1) return { kind: 'broken', rest: text.slice(lineBreak + 1) };
  if (ended || text.length > MAX_QUESTION_LINE_CHARS) return { kind: 'overflow' };
  return { kind: 'maybe' };
}

/** What a question-line filter hands back for each piece. */
export interface QuestionLineOutput {
  /** Answer text that can be shown now ('' when everything is held or dropped). */
  text: string;
  /** The cleaned question, when its hidden line completed in this piece. */
  question?: string;
}

/** A streaming filter that takes the hidden question line out of an answer's text. */
export interface QuestionLineFilter {
  /**
   * Feeds the next piece of answer text.
   *
   * @param piece The piece.
   * @returns The text that can be shown now, and the question if its line completed.
   */
  push(piece: string): QuestionLineOutput;
  /**
   * The reply finished: releases held text that turned out to be answer text. A hidden line that
   * never closed is dropped (fail-safe: "[[" never reaches the card).
   *
   * @returns The rest of the text, and the question if its line completed only now.
   */
  end(): QuestionLineOutput;
}

/** ADR-0193: one complete machine line a filter took out. */
export interface MachineLine {
  /** Its name, lower case ('question' or 'meta'). */
  name: string;
  /** Its value after "[[name|", white space collapsed. Never logged. */
  value: string;
}

/** ADR-0193: what a machine-line filter hands back for each piece. */
export interface MachineLineOutput {
  /** Answer text that can be shown now ('' when everything is held or dropped). */
  text: string;
  /** The machine lines that completed in this piece, in order. */
  lines: MachineLine[];
}

/** ADR-0193: a streaming filter that takes machine lines out of an answer's text. */
export interface MachineLineFilter {
  /**
   * Feeds the next piece of answer text.
   *
   * @param piece The piece.
   * @returns The text that can be shown now, and the lines that completed.
   */
  push(piece: string): MachineLineOutput;
  /**
   * The reply finished: releases held text that turned out to be answer text. A machine line that never closed is
   * dropped (fail-safe: "[[" never reaches the card).
   *
   * @returns The rest of the text, and the lines that completed only now.
   */
  end(): MachineLineOutput;
}

/**
 * ADR-0193: creates a filter that removes the named machine lines from a streaming answer, wherever they are. Text
 * without "[" passes straight through; only from a "[" that could start a line is text held, and only until it is
 * clear (a different character, a line break, the length limit or the end). So the answer is never held back, and
 * a malformed line is dropped rather than shown. The generalisation of the hidden question line's filter (which is
 * this filter with the one name 'question').
 *
 * @param names The lines' names, lower case, for example ['meta', 'question'].
 * @returns The filter.
 * Called from: createQuestionLineFilter(); apps/web/src/server/liveProtocol.ts (withLiveProtocol); tests
 */
export function createMachineLineFilter(names: readonly string[]): MachineLineFilter {
  const start = machineLineStart(names);
  let held = '';
  // Dropping the rest of an over-long machine line, up to its line break.
  let skipping = false;

  const run = (input: string, ended: boolean): MachineLineOutput => {
    let text = input;
    let out = '';
    const lines: MachineLine[] = [];
    while (text !== '') {
      if (skipping) {
        const lineBreak = text.indexOf('\n');
        if (lineBreak === -1) return { text: out, lines };
        text = text.slice(lineBreak + 1);
        skipping = false;
        continue;
      }
      const bracket = text.indexOf('[');
      if (bracket === -1) {
        out += text;
        break;
      }
      out += text.slice(0, bracket);
      text = text.slice(bracket);
      const check = checkMachineLine(text, ended, names, start);
      if (check.kind === 'maybe') {
        held = text;
        break;
      }
      if (check.kind === 'no') {
        out += '[';
        text = text.slice(1);
      } else if (check.kind === 'found') {
        lines.push({ name: check.name, value: check.question });
        text = check.rest;
      } else if (check.kind === 'broken') {
        text = check.rest;
      } else {
        skipping = true;
        text = '';
      }
    }
    return { text: out, lines };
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
      skipping = false;
      return result;
    },
  };
}

/**
 * The newest question line among a filter's lines, as the question filter hands it back.
 *
 * @param output What the machine-line filter returned.
 * @returns The text, and the question when a line completed.
 * Called from: createQuestionLineFilter()
 */
function asQuestionOutput(output: MachineLineOutput): QuestionLineOutput {
  const question = output.lines.at(-1)?.value;
  return { text: output.text, ...(question !== undefined ? { question } : {}) };
}

/**
 * Creates the filter that removes the hidden question line from a streaming answer. Text without
 * "[" passes straight through; only from a "[" that could start the line is text held, and only
 * until it is clear (a different character, a line break, the length limit or the end). So the
 * answer is never held back, and a malformed line is dropped rather than shown. ADR-0193: the machine-line filter
 * with the one name 'question' (the same behaviour as before).
 *
 * @returns The filter.
 * Called from: apps/web/src/server/answer-meta.ts (withAnswerMeta); scripts; tests
 */
export function createQuestionLineFilter(): QuestionLineFilter {
  const filter = createMachineLineFilter(['question']);
  return {
    push: (piece) => asQuestionOutput(filter.push(piece)),
    end: () => asQuestionOutput(filter.end()),
  };
}

/**
 * ADR-0112: the words that name a hidden line's slots instead of filling them. No real hidden first
 * line holds one: types, readers (call, kite) and sources (docs, call, general, example) never use
 * them. A line with one was copied from the contract's own template ("[[type|for|source]]").
 */
const TEMPLATE_SLOT_WORDS: ReadonlySet<string> = new Set(['type', 'for', 'source']);

/**
 * ADR-0112: the real reader and source values. A line that names a slot but also holds one of these
 * was filled in, only oddly ("[[calculation|for|kite|general]]", a real reply): metaFrom() reads it.
 */
const FILLED_VALUES: ReadonlySet<string> = new Set(['call', 'kite', ...ANSWER_SOURCES]);

/**
 * ADR-0112: values of a hidden question line that are a copied placeholder, not a question
 * ("[[question|…]]", "[[question|the question you answered]]").
 */
const TEMPLATE_QUESTIONS: ReadonlySet<string> = new Set([
  '…',
  '...',
  'the question you answered',
  'the question',
]);

/**
 * ADR-0112: a whole hidden-looking line at the start of the text: "[[", any values, "]]", then the end
 * of the line (or of the text so far).
 */
const BRACKET_LINE_AT_START = /^\[\[([^[\]\n]*)\]\][ \t]*(?:\n|$)/;

/** ADR-0112: every "[[…]]" in a text, for containsTemplateLine(). */
const BRACKET_TAGS = /\[\[([^[\]\n]*)\]\]/g;

/**
 * ADR-0112: whether the inside of a "[[…]]" tag is a copied template rather than a real hidden line.
 * A first-line shape is a template when its type is the word "type", or when it names a slot ("for",
 * "source") and fills neither the reader nor the source ("[[concept|for|source]]"); a question line is
 * one when its value is a placeholder ("…", "the question you answered") or holds more values
 * ("[[question|for|source]]").
 *
 * @param inside The text between "[[" and "]]".
 * @returns True for a copied template.
 * Called from: leadingTemplateLine(), containsTemplateLine()
 */
function isTemplateInside(inside: string): boolean {
  const values = inside.split('|').map((value) => value.replace(/\s+/g, ' ').trim().toLowerCase());
  if (values.length < 2) return false;
  if (values[0] === 'question') {
    return values.length > 2 || TEMPLATE_QUESTIONS.has(values[1]!);
  }
  if (values[0] === 'type') return true;
  const rest = values.slice(1);
  return (
    rest.some((value) => TEMPLATE_SLOT_WORDS.has(value)) &&
    !rest.some((value) => FILLED_VALUES.has(value))
  );
}

/**
 * ADR-0112: whether a hidden question line's value is a copied placeholder ("…", "the question you
 * answered"), so it is never shown as the card's question.
 *
 * @param question The question line's value.
 * @returns True for a placeholder.
 * Called from: apps/web/src/server/answer-meta.ts (withAnswerMeta()); tests
 */
export function isTemplateQuestion(question: string): boolean {
  return TEMPLATE_QUESTIONS.has(question.replace(/\s+/g, ' ').trim().toLowerCase());
}

/**
 * ADR-0112: the copied template line a reply opens with ("[[type|for|source]]", "[[concept|for|source]]",
 * "[[question|…]]"), when its first line is one.
 *
 * @param text The reply so far (white space at the start is ignored).
 * @returns The template line with the line break after it, or null when the reply does not open with
 *          a complete template line.
 * Called from: apps/web/src/server/answer-meta.ts (withAnswerMeta()); scripts/eval-answers.ts; tests
 */
export function leadingTemplateLine(text: string): string | null {
  const match = BRACKET_LINE_AT_START.exec(text.trimStart());
  return match && isTemplateInside(match[1]!) ? match[0] : null;
}

/**
 * ADR-0112: whether a reply holds a copied template anywhere (first line, last line or between).
 *
 * @param text The whole reply.
 * @returns True when any "[[…]]" in it is a template.
 * Called from: scripts/eval-answers.ts; tests
 */
export function containsTemplateLine(text: string): boolean {
  for (const match of text.matchAll(BRACKET_TAGS)) {
    if (isTemplateInside(match[1]!)) return true;
  }
  return false;
}
