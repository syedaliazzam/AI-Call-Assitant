/**
 * File: apps/web/src/server/compass/prices.ts
 * Purpose: What Compass's models cost (ADR-0173): the one place with their list prices, for the cost estimate in
 *          Admin → Compass.
 * Used by: src/server/compass/usage.ts, app/(app)/admin/compass/page.tsx
 * Depends on: nothing
 * Architecture: docs/decisions/ADR-0173-compass-v2-fixes.md; ADR-0196 (the side chat's Claude models)
 *
 * Estimates only: nothing is billed from these.
 */
import 'server-only';

/** A model's price, in dollars per million tokens. */
export interface CompassPrice {
  /** Input tokens. */
  input: number;
  /** Input tokens read from the prompt cache. */
  cached: number;
  /** Output tokens. */
  output: number;
}

/** The list prices (2 Dec 2026). A model not listed counts as 0 dollars, and the admin page says so. */
export const COMPASS_PRICES: readonly (CompassPrice & {
  /** The models it applies to. */
  match: RegExp;
})[] = [
  { match: /gpt-5\.6-luna/i, input: 0.2, cached: 0.02, output: 1.2 },
  { match: /gpt-5\.6-terra/i, input: 2, cached: 0.2, output: 12 },
  // ADR-0196: the side chat's Claude models (list prices, 16 Dec 2026). Haiku 5.5's cache read is taken as 0.1x its
  // input price, the usual rate (its prompt is far under 100K tokens, so the lower tier applies).
  // ADR-0200: Opus 5.6 and Sonnet 5.6 (list prices, 22 Dec 2026: the same as their 5.5 models).
  { match: /claude-opus-5-6/i, input: 4, cached: 0.2, output: 20 },
  { match: /claude-sonnet-5-6/i, input: 2, cached: 0.1, output: 10 },
  { match: /claude-opus-5-5/i, input: 4, cached: 0.2, output: 20 },
  { match: /claude-sonnet-5-5/i, input: 2, cached: 0.1, output: 10 },
  { match: /claude-haiku-5-5/i, input: 0.1, cached: 0.01, output: 0.5 },
];

/**
 * A model's price.
 *
 * @param model The model's name.
 * @returns The price, or undefined when it is not known.
 * Called from: src/server/compass/usage.ts; tests
 */
export function compassPrice(model: string): CompassPrice | undefined {
  return COMPASS_PRICES.find((price) => price.match.test(model));
}

/**
 * Whether a model's price is known.
 *
 * @param model The model's name.
 * @returns True when it is in the list.
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export function isPriced(model: string): boolean {
  return compassPrice(model) !== undefined;
}
