/**
 * File: apps/web/src/core/compass/similar.ts
 * Purpose: Compass's comparisons of text, in code only (ADR-0170, ADR-0171): whether two questions ask the same,
 *          whether a spoken line asks a question, whether talk is about a question's topic, and the numbers and names
 *          in a text (for checking what the planner and the engine write against its source).
 * Used by: ./validate.ts, ./ask.ts, ./plan.ts, ./loop.ts
 * Depends on: ./calm.ts (asksSomething)
 * Architecture: docs/decisions/ADR-0171-compass-v2-live-automation.md
 *
 * Pure. Text is never logged.
 */
import { asksSomething } from './calm';

/** How alike two questions may be (share of their words) before one counts as a repeat. */
const SIMILAR_SHARE = 0.6;

/** How much of a question's words a spoken line must hold to count as asking it. */
const ASKED_SHARE = 0.5;

/** Words that say nothing about what a question asks. */
const STOP_WORDS = new Set(
  (
    'a an and any are as at be been but by can could did do does for from get give going had has have how i if in ' +
    'is it its just like me mind my of on or our out please so some tell that the their them there they this to ' +
    'us was we were what when where which who why will with would you your'
  ).split(' '),
);

/** Words for the same thing, so a question asked in other words is recognised. */
const SAME_AS: Readonly<Record<string, string>> = {
  cost: 'budget',
  price: 'budget',
  spend: 'budget',
  money: 'budget',
  afford: 'budget',
  invest: 'budget',
  approv: 'decide',
  approve: 'decide',
  approval: 'decide',
  decision: 'decide',
  decid: 'decide',
  sign: 'decide',
  signoff: 'decide',
  deadline: 'timeline',
  date: 'timeline',
  schedule: 'timeline',
  start: 'timeline',
  month: 'timeline',
  soon: 'timeline',
  problem: 'pain',
  issue: 'pain',
  challenge: 'pain',
  challeng: 'pain',
  struggl: 'pain',
  difficulty: 'pain',
  competitor: 'tool',
  vendor: 'tool',
  software: 'tool',
  system: 'tool',
  team: 'people',
  colleague: 'people',
  block: 'blocker',
  stuck: 'blocker',
};

/** Words that make a line without a question mark a way of asking. */
const ASKING =
  /\b(?:ask|asking|know|tell me|curious|wonder|wondering|walk me|help me understand)\b/i;

/**
 * Text with one kind of quote marks and single spaces, for comparing a quote with its source. Nothing else is
 * forgiven: the words, their case and their marks must match ('‹' stands for '<', which prompts cannot hold).
 *
 * @param text The text.
 * @returns The comparable text.
 * Called from: validate.ts (checkEvidence), plan.ts (quoteIn); tests
 */
export function comparable(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/‹/g, '<')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The words of a text that say what it is about.
 *
 * @param text The text.
 * @returns The words, lower case, without endings that differ between wordings.
 * Called from: similarQuestions(), topicWords(), validate.ts
 */
export function keyWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
      .map((word) => word.replace(/(ing|ed|es|s)$/, ''))
      .filter((word) => word !== ''),
  );
}

/**
 * The key words, with words for the same thing made one.
 *
 * @param text The text.
 * @returns The words.
 * Called from: asksSame(), onTopic(); tests
 */
export function topicWords(text: string): Set<string> {
  return new Set([...keyWords(text)].map((word) => SAME_AS[word] ?? word));
}

/**
 * How many words two sets share.
 *
 * @param a A set.
 * @param b Another.
 * @returns The count.
 * Called from: the functions below
 */
function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  return [...a].filter((word) => b.has(word)).length;
}

/**
 * Whether two questions ask the same thing in nearly the same words.
 *
 * @param a A question.
 * @param b Another.
 * @returns True when they are alike.
 * Called from: validate.ts (askDropReason), ask.ts, plan.ts; tests
 */
export function similarQuestions(a: string, b: string): boolean {
  const first = keyWords(a);
  const second = keyWords(b);
  if (first.size === 0 || second.size === 0) {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }
  const common = shared(first, second);
  return common / Math.min(first.size, second.size) >= SIMILAR_SHARE && common >= 1;
}

/**
 * Whether a spoken line asks a question (its meaning, not its exact words). A point to make ("Bring up: …") only has
 * to be spoken about.
 *
 * @param line     The user's line.
 * @param question The suggested question.
 * @param isPoint  True for a point to make.
 * @returns True when the line asks it.
 * Called from: loop.ts (auto-used); tests
 */
export function asksSame(line: string, question: string, isPoint = false): boolean {
  const wanted = topicWords(question);
  if (wanted.size === 0) return false;
  if (!isPoint && !asksSomething(line) && !ASKING.test(line)) return false;
  const needed = wanted.size <= 2 ? wanted.size : Math.max(2, Math.ceil(wanted.size * ASKED_SHARE));
  return shared(wanted, topicWords(line)) >= needed;
}

/**
 * ADR-0176: whether a spoken line asks about a goal, in any words: it is a question, and it shares at least two of the
 * words of the goal's title and ready questions (one, when the goal has only one). A point to make is never "asked".
 *
 * @param line The user's line.
 * @param goal The goal on screen.
 * @returns True when the line asks about it.
 * Called from: loop.ts (auto-used); tests
 */
export function asksAboutGoal(
  line: string,
  goal: { title: string; kind: string; questions?: readonly string[] | undefined },
): boolean {
  if (goal.kind === 'say') return false;
  if (!asksSomething(line) && !ASKING.test(line)) return false;
  const wanted = topicWords(`${goal.title} ${(goal.questions ?? []).join(' ')}`);
  if (wanted.size === 0) return false;
  return shared(wanted, topicWords(line)) >= Math.min(2, wanted.size);
}

/**
 * Whether a turn touches a question's topic at all.
 *
 * @param turn     What was said.
 * @param question The question.
 * @param title    Its goal's title.
 * @returns True when they share a word.
 * Called from: ask.ts (offTopicTurns); tests
 */
export function onTopic(turn: string, question: string, title: string): boolean {
  return shared(topicWords(turn), topicWords(`${question} ${title}`)) > 0;
}

/**
 * Whether words are one of the examples that must not count. A longer statement that merely holds the example does
 * not match it ("it depends" against "it depends, but about forty thousand").
 *
 * @param quote    The words.
 * @param examples The goal's examples.
 * @returns True when they match one.
 * Called from: validate.ts; tests
 */
export function matchesNotCount(quote: string, examples: readonly string[]): boolean {
  const said = keyWords(quote);
  return examples.some((example) => {
    const wanted = keyWords(example);
    if (wanted.size === 0) {
      return comparable(quote).toLowerCase() === comparable(example).toLowerCase();
    }
    // A figure the example does not have makes it a real answer ("it depends, maybe 20k").
    const figure = [...numbersIn(quote)].some((number) => !numbersIn(example).has(number));
    return (
      !figure &&
      shared(wanted, said) / wanted.size >= 0.75 &&
      said.size <= Math.max(3, wanted.size * 1.5)
    );
  });
}

/** Number words and what they stand for. */
const NUMBER_WORDS: Readonly<Record<string, number>> = Object.fromEntries([
  ...(
    'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen ' +
    'seventeen eighteen nineteen'
  )
    .split(' ')
    .map((word, value) => [word, value] as const),
  ...'twenty thirty forty fifty sixty seventy eighty ninety'
    .split(' ')
    .map((word, index) => [word, (index + 2) * 10] as const),
]);

/** What multiplies the number before it. */
const SCALES: Readonly<Record<string, number>> = {
  hundred: 100,
  k: 1_000,
  thousand: 1_000,
  m: 1_000_000,
  mn: 1_000_000,
  million: 1_000_000,
  bn: 1_000_000_000,
  billion: 1_000_000_000,
};

/**
 * The numbers in a text, written in digits or in words ("$20k", "20,000" and "twenty thousand" are one number).
 *
 * @param text       The text.
 * @param digitsOnly True to leave out numbers written wholly in words ("one of them").
 * @returns The numbers.
 * Called from: numbersFrom(); tests
 */
export function numbersIn(text: string, digitsOnly = false): Set<number> {
  const found = new Set<number>();
  let value: number | null = null;
  let digits = false;
  const flush = () => {
    if (value !== null && (digits || !digitsOnly)) found.add(value);
    value = null;
    digits = false;
  };
  for (const token of text.toLowerCase().match(/\d[\d,]*(?:\.\d+)?|[a-z]+|[^\sa-z\d]/g) ?? []) {
    if (/^\d/.test(token)) {
      flush();
      value = Number(token.replaceAll(',', ''));
      digits = true;
    } else if (token in SCALES && value !== null) {
      value *= SCALES[token]!;
    } else if (token in NUMBER_WORDS) {
      const word = NUMBER_WORDS[token]!;
      const before: number | null = value;
      // "forty five", "two hundred six", "twenty thousand five hundred" is not worth more.
      if (
        before !== null &&
        !digits &&
        before > word &&
        (before % 100 === 0 || before % 10 === 0)
      ) {
        value = before + word;
      } else {
        flush();
        value = word;
      }
    } else if (token !== '-' && token !== 'and') flush();
  }
  flush();
  return found;
}

/**
 * Whether every number in a text (written in digits) is in its source.
 *
 * @param text   The text.
 * @param source Where the numbers must be.
 * @returns True when they all are.
 * Called from: validate.ts (answers, follow-up), plan.ts; tests
 */
export function numbersFrom(text: string, source: string): boolean {
  const known = numbersIn(source);
  return [...numbersIn(text, true)].every((number) => known.has(number));
}

/** Currency marks and the currency they stand for (ADR-0176). */
const CURRENCIES: readonly (readonly [RegExp, string])[] = [
  [/\$|\busd\b|\bdollars?\b/i, 'usd'],
  [/€|\beur\b|\beuros?\b/i, 'eur'],
  [/£|\bgbp\b|\bpounds? sterling\b/i, 'gbp'],
  [/¥|\bjpy\b|\byen\b/i, 'jpy'],
  [/₹|\binr\b|\brupees?\b/i, 'inr'],
  [/\bchf\b|\bswiss francs?\b/i, 'chf'],
  [/\bcad\b/i, 'cad'],
  [/\baud\b/i, 'aud'],
];

/** Units written after a number, and the unit each stands for (ADR-0176). */
const UNITS: Readonly<Record<string, string>> = {
  '%': 'percent',
  percent: 'percent',
  'per cent': 'percent',
  hour: 'hour',
  hr: 'hour',
  day: 'day',
  week: 'week',
  wk: 'week',
  month: 'month',
  year: 'year',
  yr: 'year',
  minute: 'minute',
  min: 'minute',
  second: 'second',
  km: 'km',
  kg: 'kg',
  mile: 'mile',
  meter: 'meter',
  metre: 'meter',
};

/** A number in digits followed by a unit ("8 weeks", "8-week", "6%"). */
const NUMBER_UNIT =
  /(\d[\d,]*(?:\.\d+)?)\s*-?\s*(%|per cent|percent|hours?|hrs?|days?|weeks?|wks?|months?|years?|yrs?|minutes?|mins?|seconds?|km|kg|miles?|meters?|metres?)(?![a-z])/gi;

/**
 * The currencies in a text.
 *
 * @param text The text.
 * @returns The currencies ('usd', 'eur', …).
 * Called from: unitsFrom()
 */
function currenciesIn(text: string): Set<string> {
  return new Set(CURRENCIES.filter(([mark]) => mark.test(text)).map(([, name]) => name));
}

/**
 * The numbers with their units in a text ("8 weeks" and "8-week" are one: "8 week").
 *
 * @param text The text.
 * @returns The pairs, as "<number> <unit>".
 * Called from: unitsFrom()
 */
function unitsIn(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(NUMBER_UNIT)) {
    const word = match[2]!.toLowerCase();
    const unit = UNITS[word] ?? UNITS[word.replace(/s$/, '')] ?? word;
    found.add(`${Number(match[1]!.replaceAll(',', ''))} ${unit}`);
  }
  return found;
}

/**
 * ADR-0176: whether every currency and every number-with-unit in a text is in its source, so the planner cannot
 * write "£25,000" when the documents say "25,000" or "8 months" when they say "8 weeks".
 *
 * @param text   The text.
 * @param source Where they must be.
 * @returns True when they all are.
 * Called from: core/compass/plan.ts; tests
 */
export function unitsFrom(text: string, source: string): boolean {
  const currencies = currenciesIn(source);
  const units = unitsIn(source);
  return (
    [...currenciesIn(text)].every((one) => currencies.has(one)) &&
    [...unitsIn(text)].every((one) => units.has(one))
  );
}

/**
 * The names in a text: words with a capital that do not start a sentence, words in capitals, and words mixing letters
 * with digits or inner capitals. A title written with every word capitalised is taken as plain words.
 *
 * @param text The text.
 * @returns The names, lower case.
 * Called from: namesFrom(); tests
 */
export function namesIn(text: string): Set<string> {
  const words = text.match(/[\p{L}\d][\p{L}\d'’&+#.-]*/gu) ?? [];
  const capital = (word: string) => /^\p{Lu}/u.test(word);
  const titleCase =
    words.length > 1 && words.filter((word) => word.length > 3).every((word) => capital(word));
  const names = new Set<string>();
  let at = 0;
  let before = '.';
  for (const word of words) {
    const index = text.indexOf(word, at);
    // A sentence starts after a full stop, a question or exclamation mark, or a colon.
    const start = /[.!?:]\s*["'“‘(]*$/.test(before + text.slice(at, index));
    at = index + word.length;
    before = word.slice(-1);
    const clean = word.replace(/['’]s$/, '').replace(/[.'’-]+$/, '');
    const special = /\p{Ll}\p{Lu}|\p{L}\d|\d\p{L}{2,}/u.test(clean) || /^\p{Lu}{2,}$/u.test(clean);
    const named = capital(clean) && !start && !titleCase && clean.length > 2;
    if (special || named) names.add(clean.toLowerCase());
  }
  return names;
}

/**
 * Whether every name in a text is in its source.
 *
 * @param text   The text.
 * @param source Where the names must be.
 * @returns True when they all are.
 * Called from: plan.ts; tests
 */
export function namesFrom(text: string, source: string): boolean {
  const known = source.toLowerCase();
  return [...namesIn(text)].every((name) => known.includes(name));
}
