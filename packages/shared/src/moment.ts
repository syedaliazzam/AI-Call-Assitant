/**
 * File: packages/shared/src/moment.ts
 * Purpose: The live answer protocol v2 (ADR-0193, ADR-0194): the kinds of moment a key press can answer, the words
 *          the card shows for each, and how the reply's one trailing machine line, "[[meta|TYPE|SOURCE|SUMMARY]]",
 *          is read. In v2 the moment is decided before the answer (by code, or by a small classifier call on the
 *          server), so the model never labels it in visible text, and the card knows its layout before the first word.
 * Used by: apps/web/src/server/liveProtocol.ts, apps/web/src/server/moment.ts, apps/web/src/server/prompts/v2.ts,
 *          apps/web/src/core/answer/format.ts (the card's label), apps/web/src/features/answers/AnswerTags.tsx
 * Depends on: ./answer-meta.ts (AnswerType, AnswerSource, answerTypeOf)
 * Architecture: docs/decisions/ADR-0193-live-speaker-labels-and-protocol-plumbing.md,
 *               docs/decisions/ADR-0194-live-answer-protocol-v2.md;
 *               docs/investigations/2026-12-15-live-answer-quality.md §3, §4 (the owner's report)
 */
import { answerTypeOf, type AnswerSource, type AnswerType } from './answer-meta';

/**
 * What the newest moment of the call is, as the report's §3 names it:
 * - question: a direct question to the user;
 * - room: a question to the room or to someone else that the user can help with;
 * - invite: an invitation to ask or comment ("any questions?", "thoughts?");
 * - statement: an update, a proposal or a claim;
 * - smalltalk: greetings, thanks, wrap-up;
 * - calltalk: talk about the call itself ("can you hear me?", "can you see my screen?");
 * - unclear: a misheard or unfamiliar term the moment hinges on;
 * - garbled (16 Dec 2026, ADR-0194): noise, word salad or a fragment with nothing to respond to. It gets what
 *   production gives garbled audio: no answer, and the page's "could not make out" notice (ADR-0043).
 */
export type LiveMoment =
  'question' | 'room' | 'invite' | 'statement' | 'smalltalk' | 'calltalk' | 'unclear' | 'garbled';

/** Every moment, in the order the classifier's prompt lists them. */
export const LIVE_MOMENTS: readonly LiveMoment[] = [
  'question',
  'room',
  'invite',
  'statement',
  'smalltalk',
  'calltalk',
  'unclear',
  'garbled',
];

/**
 * The card's words for a moment: shown in place of the question when the reply has no summary (never a raw
 * fragment of the transcript), and in place of "Other" on the type chip.
 */
export const MOMENT_LABELS: Readonly<Record<LiveMoment, string>> = {
  question: 'Question',
  room: 'Question to the room',
  invite: 'Invitation to comment',
  statement: 'Statement',
  smalltalk: 'Small talk',
  calltalk: 'Call check',
  unclear: 'Unclear term',
  garbled: 'Not understood',
};

/**
 * Whether a value is a moment.
 *
 * @param value Any value.
 * @returns True for one of LIVE_MOMENTS.
 * Called from: apps/web/src/server/moment.ts (the classifier's reply); apps/web/src/server/validate.ts; tests
 */
export function isLiveMoment(value: unknown): value is LiveMoment {
  return typeof value === 'string' && (LIVE_MOMENTS as readonly string[]).includes(value);
}

/**
 * Whether the card's line is a question ("Question:") or the point the reply responds to ("Responding to:").
 *
 * @param moment The moment, when the reply had one (protocol v2).
 * @returns True for question and room, and for a reply without a moment (every card before v2).
 * Called from: questionLabel(); apps/web/src/core/answer/format.ts cardQuestion(); tests
 */
export function isQuestionMoment(moment: LiveMoment | undefined): boolean {
  return moment === undefined || moment === 'question' || moment === 'room';
}

/**
 * The small label before the card's line.
 *
 * @param moment The moment, when the reply had one.
 * @returns "Question:" or "Responding to:".
 * Called from: apps/web/src/features/live/AnswerPanel.tsx, overlay/OverlayAnswer.tsx; tests
 */
export function questionLabel(moment: LiveMoment | undefined): string {
  return isQuestionMoment(moment) ? 'Question:' : 'Responding to:';
}

/** The name of protocol v2's trailing machine line: "[[meta|TYPE|SOURCE|SUMMARY]]". */
export const META_LINE_NAME = 'meta';

/** The source words the v2 machine line may name. */
const SOURCES: readonly AnswerSource[] = ['docs', 'call', 'general', 'example'];

/** What the trailing machine line says. */
export interface MetaLineValues {
  /** The kind of question or screen (answerTypeOf(): an unknown word is 'other'). */
  type: AnswerType;
  /** Where the facts mainly come from ('general' when the line names no known source). */
  source: AnswerSource;
  /** What the reply responds to ('' when none). Never logged. */
  summary: string;
}

/**
 * Reads the value of a "[[meta|…]]" line (everything after "meta|"): TYPE, SOURCE, then SUMMARY, which may itself
 * hold a "|" (everything after the second "|" is the summary). A line with the fields out of order still gives a
 * type and a source when it names them.
 *
 * @param value The line's value, for example "concept|general|How does a vector database work?".
 * @returns The type, source and summary.
 * Called from: apps/web/src/server/liveProtocol.ts (withLiveProtocol); tests
 */
export function readMetaLine(value: string): MetaLineValues {
  const parts = value.split('|').map((part) => part.replace(/\s+/g, ' ').trim());
  const [typeWord = '', sourceWord = '', ...rest] = parts;
  const source = SOURCES.find((name) => name === sourceWord.toLowerCase());
  return {
    type: answerTypeOf(typeWord.toLowerCase()),
    source: source ?? 'general',
    summary: (source ? rest : [sourceWord, ...rest]).join(' | ').trim(),
  };
}

/**
 * The type the card shows before the trailing line arrives (and keeps when it never does): the moment's own type
 * where there is one, otherwise 'other', which the card shows as the moment's label (MOMENT_LABELS).
 *
 * @param moment The moment.
 * @returns The provisional type.
 * Called from: apps/web/src/server/liveProtocol.ts; tests
 */
export function provisionalType(moment: LiveMoment): AnswerType {
  if (moment === 'smalltalk' || moment === 'calltalk') return 'smalltalk';
  if (moment === 'unclear') return 'unclear';
  // Garbled is final from the first label: the page drops the entry and shows its notice before any text, as it
  // does for production's garbled hidden line (so nothing the model may still write is ever shown).
  if (moment === 'garbled') return 'garbled';
  return 'other';
}
