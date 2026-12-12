/**
 * File: packages/shared/src/freshness.ts
 * Purpose: ADR-0188: decides, with fixed rules and no model, whether a live question asks about something that
 *          changes over time (the latest release, news, who holds a role now, a price), so the answer route looks
 *          it up on the web before answering. Pure and deterministic: under a millisecond, the same words always
 *          give the same result, and a question that does not match costs nothing.
 * Used by: apps/web/src/server/freshFacts.ts (freshQuestion()); tests
 * Depends on: nothing
 * Architecture: docs/decisions/ADR-0188-live-answers-today-and-web-search.md
 *
 * Precision matters more than recall: a false match adds a search's wait to an answer that did not need it, and a
 * miss still gets a dated answer from the model's own knowledge (CURRENT_INFO_RULE). So the vetoes win over the
 * triggers: a question about the user ("your current role") or a coding phrase ("current state") never searches.
 */

/**
 * Words that mark a question about something that changes over time. Each is matched on word boundaries in the
 * lower-cased question.
 */
const TRIGGERS: readonly RegExp[] = [
  // The newest of something.
  /\b(latest|newest|most recent)\b/,
  // Now, or a recent time.
  /\b(recent|recently|current|currently|nowadays|these days|right now|today|tonight|yesterday)\b/,
  /\bthis (week|month|year|quarter)\b/,
  // News and fresh announcements.
  /\bnews\b/,
  /\bjust (been )?(released|announced|launched)\b/,
  // Who holds a role now, or who won.
  /\bwho(?: is|'s) the (current|new)\b/,
  /\bwho won\b/,
  // Prices, markets and scores.
  /\b(stock|share) prices?\b/,
  /\bstock market\b/,
  /\bprices? of\b/,
  /\bexchange rates?\b/,
  /\b(final|latest|the) score\b/,
  // A year from 2025 on.
  /\b20(2[5-9]|[3-9]\d)\b/,
];

/**
 * Questions about the user themselves: a person word right before the trigger ("your current role", "my latest
 * project", "our most recent release"), or "you/I/we … recently/this year" ("what have you worked on recently").
 * The answer comes from the session (the CV, the documents), never from the web.
 */
const ABOUT_THE_USER: readonly RegExp[] = [
  /\b(your|my|our)\s+(\w+\s+){0,2}?(latest|newest|most recent|recent|current|new)\b/,
  /\b(you|you've|you're|i|i've|i'm|we|we've|we're)\s+(\w+\s+){0,3}?(currently|recently|right now|these days|lately|this (week|month|year|quarter)|today|yesterday)\b/,
  /\b(you|i|we)\s+(\w+\s+){0,2}?(working|work) on\b/,
  /\b(price|prices|pricing|score) (of|for) (your|my|our)\b/,
];

/**
 * Coding and technical phrases that use the trigger words in another sense: program state, data structures,
 * version control, physics, system design.
 */
const CODING_PHRASES: readonly RegExp[] = [
  /\bcurrent (state|index|node|element|value|item|position|pointer|row|column|thread|directory|working directory|context|scope|frame|user|time complexity|implementation|code)\b/,
  /\b(latest|last|most recent|head) commits?\b/,
  /\bmost recent(ly)? (element|item|value|node|entry|call|key|request|record)\b/,
  /\b(least|most) recently used\b/,
  /\blru\b/,
  /\bnews ?feeds?\b/,
  /\b(electric|electrical|alternating|direct) current\b/,
  /\b(f1|z|confidence|similarity|relevance|bm25) ?-?scores?\b/,
];

/**
 * ADR-0188: whether a question asks about something that changes over time, so it is worth a web search. Rules
 * only (TRIGGERS), and never for a question about the user (ABOUT_THE_USER) or a coding phrase (CODING_PHRASES).
 *
 * @param text The question: a typed question, or the other side's last line (the caller keeps it short).
 * @returns True when the question should be looked up.
 * Called from: freshQuestion() in apps/web/src/server/freshFacts.ts; tests
 */
export function needsFreshInfo(text: string): boolean {
  const question = text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  if (question === '') return false;
  if (ABOUT_THE_USER.some((rule) => rule.test(question))) return false;
  if (CODING_PHRASES.some((rule) => rule.test(question))) return false;
  return TRIGGERS.some((rule) => rule.test(question));
}
