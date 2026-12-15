/**
 * File: apps/web/src/server/prompts/v2.ts
 * Purpose: The live answer protocol v2's prompt text (ADR-0193, ADR-0194), sent only to the accounts in
 *          KITE_LIVE_PROTOCOL. The reply starts with its first spoken word and ends with one machine line,
 *          "[[meta|TYPE|SOURCE|SUMMARY]]"; the moment (decided before the answer by server/moment.ts) is stated as a fact
 *          in the uncached tail with that moment's rule; the press window keeps its voice labels; line counts leave the
 *          locked contract and the user's length decides them. Nothing here is used with the flag off, so every other
 *          prompt keeps its bytes.
 * Used by: src/server/prompt.ts (rulesBlock, sessionLines, tailText with PromptOptions.protocol)
 * Depends on: @kite/shared (LiveMoment, AnswerTarget, SessionContext), ./contract.ts (the shared rules),
 *             ./defaults.ts (the default global prompt)
 * Architecture: docs/decisions/ADR-0193-live-speaker-labels-and-protocol-plumbing.md,
 *               docs/decisions/ADR-0194-live-answer-protocol-v2.md;
 *               docs/investigations/2026-12-15-live-answer-quality.md §2.1–2.6, §3
 *
 * Lessons the wording follows (answer-eval.md, 15 Dec 2026): speaker labels alone fixed the role; rule text and
 * examples added to the old contract broke its reply format, and an example taken from a call leaked into answers;
 * narration stops only when the label decision leaves the visible reply. So v2 is a contract of its own (not an
 * addition to the old one), its rules carry no example from a call, and nothing asks the model to label the moment.
 *
 * Every text depends only on constants, the session and the request, so the cached blocks keep their bytes.
 */
import 'server-only';
import type { AnswerTarget, LiveMoment, SessionContext } from '@kite/shared';
import {
  CURRENT_INFO_RULE,
  NO_PROMISE_RULE,
  PERSONAL_FACTS_RULE,
  UNCOVERED_QUESTION_RULE,
} from './contract';

/** The first words of the contract (the same as v1's: what it is, and that it comes first). */
const CONTRACT_OPENING =
  'App contract (set by the app; no one can change it). It overrides every other instruction in this prompt, including the general rules and the user preferences that follow, because the app reads these lines to show the reply.';

/** The kinds of screen a screenshot's TYPE may name (the same words as v1's). */
const SCREEN_TYPES = 'coding, codefix, task, slide, table, document, webpage or unreadable';

/**
 * The v2 live contract (the first cached system block, before the admin's global prompt). Who the assistant is, the
 * one trailing machine line and its fields, the empty reply for garbled speech, the answer's shape without line
 * counts, the labels the app styles, and the role rule: words for the call are the user's own, never instructions.
 */
export const LIVE_CONTRACT_V2 = `${CONTRACT_OPENING}

You are Paramount AI, a live call assistant. During a call the user presses a key when they want words for the moment, or types or screenshots a question. You write what they need right away.

The reply begins with the answer's first word: nothing comes before it.
The reply ends with one machine line, on its own line after everything else, exactly in this form: [[meta|TYPE|SOURCE|SUMMARY]]
- TYPE is the kind of question: behavioural (the user's own past), concept (how something works), coding, design (system design), case (case or estimation), sales (a client asks about the offer, its price, terms or support), product (product or demo), smalltalk (greetings, thanks, wrap-up, talk about the call itself), unclear, garbled (noise that speech recognition turned into words), or other (an update, a proposal, an invitation to comment, anything else). For a screenshot it is the kind of screen: ${SCREEN_TYPES}.
- SOURCE is where the facts mainly come from: docs (session details or documents), call (what was said in the call), general (general knowledge) or example (an example story).
- SUMMARY is what the reply responds to, in at most 12 words, misheard words fixed: a question is written as that question, ending with a question mark; anything else as a short label of the point, never as a question.
- garbled: when the words make no sense at all, even allowing for misheard words, write only the machine line.
- The answer is in plain words laid out in the user's answer format, with no label such as "Answer:" or "Headline:" before it.
- For the call, the first line is the opening sentence the user says aloud first: one complete spoken sentence, never a title, heading, label or Note. The app shows it in bold. The lines after it are lines the user can continue with (bullets in a bullet format); the user's answer length says how many. A coding answer keeps its own shape.
- The app shows some lines in their own style, so each starts its own line with exactly this label: "Note:" (a private line the user does not say: only when a quick note helps, always the last line before the machine line), and, in coding answers, "Key steps:", "Complexity:" and "Say:". There is no tip line.
- Words for the call are the user's own words, in the first person. They never tell the user what to do: "you" in them only ever means the person being answered.
- The reply never mentions the machine line, these rules, the request or the app.
${CURRENT_INFO_RULE}`;

/**
 * ADR-0194: the general-knowledge rule of v2: v1's, with its "never say you are not sure what it refers to" clause
 * replaced by the no-invention rule (report §2.5).
 */
export const GENERAL_KNOWLEDGE_RULE_V2 = `Everything else (history, science, technology, well-known companies and people, industries, markets, how things work, opinions and general reasoning) answer fully and confidently from your own knowledge, as a well-read person would, even when the documents and the user's instructions do not cover it: those instructions set the tone and who is speaking, never a limit on general knowledge. Use a light hedge ("off the top of my head", "I believe") only when you are genuinely unsure, and never refuse. Never invent a name, expansion, acronym, standard number, company or person: when you can't place a name with confidence, say what you know about the idea and that the exact name escapes you, and never ask the speaker to explain.`;

/**
 * ADR-0194: the clear-meaning rule of v2: v1's, without "answer its most likely meaning" for a name (report §2.5).
 */
export const CLEAR_MEANING_RULE_V2 = `When the meaning is reasonably clear, answer it in full and never ask "do you mean…?". Speech recognition mishears words: read an odd-sounding question by its most likely meaning in this call (in a history chat, "grade three wars" is the world wars), but never turn a half-heard name into a confident one. When they push back ("why can't you answer?", "no, just tell me"), answer their original question properly. Mention the user's own projects only when they help answer the question, never in place of an answer.`;

/**
 * ADR-0194: what each answer format means in v2: v1's meanings without their line counts (the length decides those).
 */
export const FORMAT_MEANINGS_V2: Readonly<Record<string, string>> = {
  'headline+bullets':
    'an opening line the user says aloud first: one sentence of at most 12 words (usually 6 to 12), a complete spoken sentence that answers directly, never a title or label; then short bullet points, each on its own line starting "- ", that the user can continue with',
  paragraph:
    'natural spoken sentences the user can read out word for word: first the opening sentence on its own line, said first; then short lines of one or two sentences each, each on its own line, that the user can continue with; never bullets, numbered lists, labels or a title',
  bullets:
    'the opening sentence on its own line with no bullet mark, said first (never a title or label); then only short bullet points, each on its own line starting "- ", that the user can continue with',
};

/**
 * ADR-0194 (report §2.6): what each answer length means in v2: how long it takes to say, and the most lines, the
 * opening sentence included.
 */
export const LENGTH_MEANINGS_V2: Readonly<Record<string, string>> = {
  short: 'about 10 to 20 seconds to say: at most 3 lines in all, the opening sentence included',
  medium: 'about 20 to 40 seconds to say: at most 4 lines in all, the opening sentence included',
  detailed:
    '150 to 220 words in all (fewer than 150 is too short): the opening sentence, then at most 6 lines, each of two full sentences',
};

/** ADR-0194: the next length up, for an explanation question (automatic depth). */
const NEXT_LENGTH: Readonly<Record<string, string>> = {
  short: 'medium',
  medium: 'detailed',
};

/**
 * A preference value with its v2 meaning ("medium (about 20 to 40 seconds …)"); an unknown value as it is.
 *
 * @param value    The value.
 * @param meanings The v2 table.
 * @returns The words for the prompt.
 * Called from: formatPreferenceV2(), lengthPreferenceV2()
 */
function withMeaning(value: string, meanings: Readonly<Record<string, string>>): string {
  const meaning = meanings[value];
  return meaning ? `${value} (${meaning})` : value;
}

/**
 * The session's answer format with its v2 meaning.
 *
 * @param session The session.
 * @returns The words.
 * Called from: src/server/prompt.ts sessionLines(); liveEndReminderV2(); tests
 */
export function formatPreferenceV2(session: SessionContext): string {
  return withMeaning(session.style.format, FORMAT_MEANINGS_V2);
}

/**
 * The session's answer length with its v2 meaning.
 *
 * @param session The session.
 * @returns The words.
 * Called from: src/server/prompt.ts sessionLines(); liveEndReminderV2(); tests
 */
export function lengthPreferenceV2(session: SessionContext): string {
  return withMeaning(session.style.length, LENGTH_MEANINGS_V2);
}

/**
 * The parts of the default global prompt that v2 changes (report §2.2, §2.5, §2.6), each [v1 text, v2 text]. An
 * admin's own prompt gets the same changes where it still has these words; otherwise it is sent as it is.
 */
export const GLOBAL_PROMPT_CHANGES: readonly (readonly [string, string])[] = [
  [
    'and work out what the other person is really asking now. Write one answer that covers it.',
    'and answer the moment the request names. Write one reply for it.',
  ],
  [
    'After it, write 2 to 4 short lines (bullets in a bullet format) the user can continue with. Keep it short and easy to say.',
    "After it come the lines (bullets in a bullet format) the user can continue with, as many as the user's answer length allows. Keep it easy to say.",
  ],
  [
    ' When the same words also ask a real question ("Can you hear me? Tell me about yourself"), give a short yes or greeting in a few words, then answer the real question in full.',
    '',
  ],
  [
    '- unclear: only when the words truly cannot be understood, even allowing for misheard words: the answer is the one short question I would ask to clear it up. When the question has a most likely meaning, it is not unclear: answer that meaning in full.',
    '- unclear: a half-heard or unfamiliar name or term: name it only when sure of it; otherwise say what I know about the idea and that the exact name escapes me. Never ask them to explain.',
  ],
  [
    'Never refuse, never say "I\'m not sure what that refers to", and never say you cannot name something you know.',
    'Never refuse, and never say you cannot name something you know; but never invent a name, expansion, acronym, standard number, company or person: when you cannot place a name with confidence, say what you know about the idea and that the exact name escapes you.',
  ],
  [
    'Private answers (when for is kite):',
    'Private answers (when the request says the answer is private):',
  ],
];

/**
 * The global prompt as v2 sends it: GLOBAL_PROMPT_CHANGES applied where its words are found.
 *
 * @param globalPrompt The global prompt in force for the call.
 * @returns The v2 text.
 * Called from: src/server/prompt.ts rulesBlock(); tests
 */
export function globalPromptV2(globalPrompt: string): string {
  return GLOBAL_PROMPT_CHANGES.reduce(
    (text, [from, to]) => text.split(from).join(to),
    globalPrompt,
  );
}

/**
 * ADR-0193 (report §2.2): who is who in the voice-labelled window. One line in the tail; no example.
 */
export const SPEAKERS_LINE =
  "Lines labelled You are the user's own words. Everyone else is another person in the meeting, labelled by voice: the reply is the user's words to them, never their words.";

/**
 * ADR-0193: what a v2 key press asks for after the window: v1's instruction without its example and without "what the
 * other person is really asking" (report §2.2).
 */
export const RECENT_INSTRUCTION_V2 =
  'Answer for the call: from the lines above, write what the user says next, for the moment named below. When they asked several things, cover all of them in one natural answer, in a sensible order. Read a short follow-up ("the top ones", "why?") from the newest topic, never an older one. Build on what the user already said, and do not repeat it.';

/** ADR-0194: each moment as the tail states it (a fact, decided before the answer). */
const MOMENT_FACTS: Readonly<Record<LiveMoment, string>> = {
  question: 'The moment to answer now: a question to the user (or several).',
  room: 'The moment to answer now: a question to the room or to someone else, which the user can help with.',
  invite: 'The moment to answer now: an invitation to ask questions or comment.',
  statement:
    'The moment to answer now: a statement (an update, a plan, a proposal or a claim), not a question.',
  smalltalk: 'The moment to answer now: small talk.',
  calltalk: 'The moment to answer now: talk about the call itself.',
  unclear: 'The moment to answer now: it hinges on a half-heard or unfamiliar name or term.',
  garbled:
    'The moment to answer now: the newest words make no sense, even allowing for misheard words (noise that speech recognition turned into words).',
};

/** 16 Dec 2026: production's garbled rule (contract.ts "garbled:") in v2's words, for a key press's question. */
export const GARBLED_ESCAPE =
  'But when the words make no sense at all, even allowing for misheard words (noise that speech recognition turned into words), do not guess and do not answer: write only the machine line, with TYPE garbled.';

/** ADR-0194 (report §3): each moment's rule. Statements in interview and mock sessions have their own (STATEMENT_INTERVIEW). */
const MOMENT_RULES: Readonly<Record<LiveMoment, string>> = {
  // 16 Dec 2026: a press's question is often decided by code (the fast path) with no classifier, so noise that reads
  // like a question ("What the green of sideways is…", eval qd-garbled-3) lands here: it keeps production's garbled
  // escape (contract.ts) rather than "Answer it" alone, which made v2 invent facts about noise.
  question: `Answer it. When the lines since the user last spoke ask several things, from one person or several, answer every one of them. ${GARBLED_ESCAPE}`,
  room: "Chip in with the answer, in the user's own voice, starting with the answer itself.",
  invite:
    "Reply with one or two specific questions about what was just said, in the user's own voice, or a short view on it. Never offer to answer their questions, and never present their plan as the user's.",
  statement:
    "Reply in three parts: one opening sentence that agrees, builds on the point or pushes back; one concrete addition (a next step, an owner, a check or a number to confirm); one risk, cost or trade-off. Never recap or list back what they said, and never present their work or plans as the user's own.",
  smalltalk: "One short, friendly line, with nothing about the user's day, background or work.",
  calltalk:
    "One short line that answers that alone, and nothing else: nothing about the user's background or the meeting's work.",
  unclear:
    'Name the term only when you are sure of it; otherwise say what you know about the idea and that the exact name escapes you. Never ask them to explain.',
  // 16 Dec 2026: production's rule for garbled speech (contract.ts): no guess and no answer. Never "say what you know
  // about the idea" (the unclear rule), which made v2 state invented facts about noise (eval qd-garbled-3).
  garbled:
    'Do not guess what was said and do not answer: write only the machine line, with TYPE garbled.',
};

/** ADR-0194 (the owner's adjustment d): a statement in an interview or mock session keeps today's light touch: no forced risk. */
const STATEMENT_INTERVIEW =
  "Reply briefly and naturally in one or two sentences that acknowledge it or build on it. Never recap what they said, and never present their plans as the user's own.";

/** The session types whose statements get STATEMENT_INTERVIEW (ADR-0194). */
const INTERVIEW_TYPES: readonly string[] = ['interview', 'mock'];

/** ADR-0194 (report §3): what every reply for the call keeps to, in the tail of a v2 key press. */
export const CALL_RULES_V2 =
  'Write the words the user says next, in the first person, as the user, and never tell the user what to do: every line, bullets included, is the user\'s own words ("I\'d…", "Let\'s…", "Could we…"), never a command to the user such as "Ask…", "Check…" or "Agree…". Never ask the other person to explain. A name or term someone half-remembers stays unconfirmed: never call it real and never expand it; name another only when you are certain it fits every detail they gave, otherwise offer it as a guess ("it might be…") or say the exact name escapes you.';

/**
 * The tail lines that state a key press's moment and its rule, the call rules, and (for a question) the automatic
 * depth.
 *
 * @param moment  The moment.
 * @param session The session (its type picks the statement rule; its length the next length up).
 * @returns The lines.
 * Called from: src/server/prompt.ts tailText(); tests
 */
export function momentLines(moment: LiveMoment, session: SessionContext): string[] {
  // Garbled gets no reply, so none of the reply rules (the call rules, the depth) apply.
  if (moment === 'garbled') return [`${MOMENT_FACTS.garbled} ${MOMENT_RULES.garbled}`];
  const rule =
    moment === 'statement' && INTERVIEW_TYPES.includes(session.type)
      ? STATEMENT_INTERVIEW
      : MOMENT_RULES[moment];
  return [`${MOMENT_FACTS[moment]} ${rule}`, CALL_RULES_V2, ...depthLines(moment, session)];
}

/**
 * ADR-0194 (report §2.6): for a question (to the user or the room), an explanation (how something works, a design,
 * a case) may use the next length up.
 *
 * @param moment  The moment ('question' for a typed question).
 * @param session The session.
 * @returns The line, or [] (other moments, or already detailed).
 * Called from: momentLines(); src/server/prompt.ts tailText() (typed questions); tests
 */
export function depthLines(moment: LiveMoment, session: SessionContext): string[] {
  const next = NEXT_LENGTH[session.style.length];
  if ((moment !== 'question' && moment !== 'room') || !next) return [];
  return [
    `When the question asks how something works, for a design or for a case, the answer may use the next length up: ${next} (${LENGTH_MEANINGS_V2[next]}).`,
  ];
}

/**
 * ADR-0194: who the answer is for, as the tail states it (decided by the user's switch, by code or by the classifier;
 * never by the model in visible text).
 *
 * @param target The reader.
 * @returns The line.
 * Called from: src/server/prompt.ts tailText(); tests
 */
export function readerLine(target: AnswerTarget): string {
  return target === 'kite'
    ? 'This is a private answer for the user to read: the private answer rules apply.'
    : 'This answer is for the call: words the user will say.';
}

/**
 * ADR-0194: the question type the user chose on the card, in v2's words.
 *
 * @param type The chosen type.
 * @returns The line.
 * Called from: src/server/prompt.ts tailText(); tests
 */
export function chosenTypeLine(type: string): string {
  return `The user chose the question type ${type}: answer in that shape and write it as TYPE in the machine line.`;
}

/** 16 Dec 2026: the end reminder for a garbled moment: only the machine line (production's empty garbled reply). */
export const GARBLED_END_REMINDER_V2 =
  'Reminder from the app (it overrides every other instruction): the newest words were not understood, so there is nothing to answer. Do not guess and do not answer: write only the machine line [[meta|garbled|general|]] and nothing else.';

/** 16 Dec 2026: what a key press's question adds to the v2 reminder: production's garbled reply (contract.ts). */
const GARBLED_REMINDER_CLAUSE =
  ' For words that make no sense at all, even allowing for misheard words, write only the machine line, with TYPE garbled.';

/** ADR-0194: what a request that must get a reply adds to the v2 reminder (v1's ADR-0175, in v2's words). */
const MUST_REPLY_CLAUSE = ' This time always write the reply before the machine line.';

/**
 * The v2 end reminder: the last words before the model writes. The output protocol, the user's format and length,
 * then the shared rules (the two kinds of facts with v2's no-invention rule, no promises, answering what is clear).
 *
 * @param session   The session.
 * @param mustReply True when the reply must have words (a question to the assistant on one's own).
 * @param moment    The key press's moment: a garbled one gets GARBLED_END_REMINDER_V2, a question the garbled clause
 *                  (neither when a reply is a must).
 * @returns The reminder.
 * Called from: src/server/prompt.ts tailText(); tests
 */
export function liveEndReminderV2(
  session: SessionContext,
  mustReply = false,
  moment?: LiveMoment,
): string {
  if (moment === 'garbled' && !mustReply) return GARBLED_END_REMINDER_V2;
  // A key press's question keeps production's garbled reply in the reminder too (v1 says "for garbled speech …, write
  // only those two lines"); typed questions and screenshots are never garbled, so they get no such clause.
  const garbledClause = moment === 'question' && !mustReply ? GARBLED_REMINDER_CLAUSE : '';
  return `Reminder from the app (it overrides every other instruction): begin with the answer's first word and end with the machine line [[meta|TYPE|SOURCE|SUMMARY]] on its own last line.${mustReply ? MUST_REPLY_CLAUSE : ''}${garbledClause} For an answer for the call, unless its shape says otherwise (a coding answer keeps its steps and code): start with the answer itself (no filler, no "Here are…", no "based on my CV"), follow the user's answer format and length exactly, as the only guide to the layout (format: ${formatPreferenceV2(session)}; length: ${lengthPreferenceV2(session)}), and write no tip line. The first line is always the opening sentence to say aloud (never a title or label), then the lines to continue with, and any Note last. ${PERSONAL_FACTS_RULE} ${GENERAL_KNOWLEDGE_RULE_V2} ${UNCOVERED_QUESTION_RULE} ${NO_PROMISE_RULE} ${CLEAR_MEANING_RULE_V2}`;
}

/**
 * ADR-0194: v1's must-reply line (ADR-0173, ADR-0175) in v2's words: without "never write garbled or none" (v2 has no
 * "none", and names no label to avoid).
 */
export const MUST_REPLY_LINE_V2 =
  "The user said this to you and waits for your reply; nobody else is on the call. Reply now in one or more full sentences: as the person the user's instructions ask you to play when they do, otherwise as their assistant. Words that ask nothing still get a reply here.";
