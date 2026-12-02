/**
 * File: apps/web/src/core/compass/partial.ts
 * Purpose: Reads a live reply while it streams (ADR-0165): which top-level fields are complete so far, so each part
 *          can be applied as soon as it has arrived (goals, then facts, then the question).
 * Used by: src/core/compass/validate.ts, src/features/live/useCompass.ts
 * Depends on: nothing (pure)
 * Architecture: docs/decisions/ADR-0165-compass-live-loop-and-checks.md
 *
 * The text is the model's reply: never logged.
 */

/**
 * The end of a JSON value that starts at an index, when it is complete.
 *
 * @param text  The text.
 * @param start The value's first character.
 * @returns The index after its last character, or -1 while it is not complete.
 * Called from: completeMembers()
 */
function valueEnd(text: string, start: number): number {
  const first = text[start];
  if (first === '"') {
    for (let i = start + 1; i < text.length; i += 1) {
      if (text[i] === '\\') i += 1;
      else if (text[i] === '"') return i + 1;
    }
    return -1;
  }
  if (first === '{' || first === '[') {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i += 1) {
      const character = text[i];
      if (inString) {
        if (character === '\\') i += 1;
        else if (character === '"') inString = false;
      } else if (character === '"') inString = true;
      else if (character === '{' || character === '[') depth += 1;
      else if (character === '}' || character === ']') {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
    }
    return -1;
  }
  // A number, true, false or null ends where something else begins: at the end it may miss characters.
  for (let i = start; i < text.length; i += 1) {
    if (/[\s,}\]]/.test(text[i]!)) return i;
  }
  return -1;
}

/**
 * The top-level fields of a JSON object that are complete so far. A field whose value is not valid JSON, and
 * everything after text that is not JSON, is left out.
 *
 * @param text The reply so far.
 * @returns The complete fields.
 * Called from: readLiveReply() in validate.ts; tests
 */
export function completeMembers(text: string): Record<string, unknown> {
  const members: Record<string, unknown> = {};
  let i = text.indexOf('{');
  if (i < 0) return members;
  i += 1;
  for (;;) {
    while (i < text.length && /[\s,]/.test(text[i]!)) i += 1;
    if (text[i] !== '"') return members;
    const keyEnd = valueEnd(text, i);
    if (keyEnd < 0) return members;
    let key: string;
    try {
      key = JSON.parse(text.slice(i, keyEnd)) as string;
    } catch {
      return members;
    }
    i = keyEnd;
    while (i < text.length && /\s/.test(text[i]!)) i += 1;
    if (text[i] !== ':') return members;
    i += 1;
    while (i < text.length && /\s/.test(text[i]!)) i += 1;
    if (i >= text.length) return members;
    const end = valueEnd(text, i);
    if (end < 0) return members;
    try {
      members[key] = JSON.parse(text.slice(i, end));
    } catch {
      // Not valid: only this field is left out.
    }
    i = end;
  }
}
