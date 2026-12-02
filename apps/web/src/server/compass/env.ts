/**
 * File: apps/web/src/server/compass/env.ts
 * Purpose: Reads Compass's server settings (ADR-0164): the kill switch, who may use it, the provider, its models
 *          and the OpenAI key. The only code that reads OPENAI_API_KEY since ADR-0163 (a unit test checks it).
 * Used by: src/server/compass/access.ts, src/server/compass/provider.ts, app/(app)/admin/compass/page.tsx
 * Depends on: nothing (process.env)
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md; architecture §10.1
 *
 * Values are never logged, printed or sent to the browser.
 */
import 'server-only';
import type { EnvSource } from '../env';

/** The models used when their variables are not set. */
export const COMPASS_DEFAULT_MODELS = {
  /** Live runs (reasoning off). */
  live: 'gpt-5.6-luna',
  /** Results after the call. */
  results: 'gpt-5.6-terra',
} as const;

/** Compass's settings. */
export interface CompassEnv {
  /** KITE_COMPASS_ENABLED: the kill switch. Off unless it says so. */
  enabled: boolean;
  /**
   * KITE_COMPASS_USERS: account ids or emails, comma-separated, on top of the admins; `*` for every account.
   * Unset: admins only.
   */
  users: 'everyone' | ReadonlySet<string>;
  /** KITE_COMPASS_PROVIDER: 'openai', or null for a provider this version does not know. */
  provider: 'openai' | null;
  /** KITE_COMPASS_MODEL_LIVE. */
  modelLive: string;
  /** KITE_COMPASS_MODEL_RESULTS. */
  modelResults: string;
  /** The provider's key, or null when none is set. Never logged. */
  apiKey: string | null;
}

/**
 * A setting's text, or undefined when it is empty.
 *
 * @param value The variable.
 * @returns The trimmed text.
 * Called from: getCompassEnv()
 */
function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Reads Compass's settings. Never throws: a missing setting has a default, and a missing key means unavailable.
 *
 * @param source Variables to read; defaults to process.env (tests pass their own).
 * @returns The settings.
 * Called from: src/server/compass/access.ts, src/server/compass/provider.ts; tests
 */
export function getCompassEnv(source: EnvSource = process.env): CompassEnv {
  const entries = (source.KITE_COMPASS_USERS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
  const provider = (text(source.KITE_COMPASS_PROVIDER) ?? 'openai').toLowerCase();
  return {
    enabled: ['true', '1', 'on', 'yes'].includes(
      (text(source.KITE_COMPASS_ENABLED) ?? '').toLowerCase(),
    ),
    users: entries.includes('*') ? 'everyone' : new Set(entries),
    provider: provider === 'openai' ? 'openai' : null,
    modelLive: text(source.KITE_COMPASS_MODEL_LIVE) ?? COMPASS_DEFAULT_MODELS.live,
    modelResults: text(source.KITE_COMPASS_MODEL_RESULTS) ?? COMPASS_DEFAULT_MODELS.results,
    apiKey: text(source.OPENAI_API_KEY) ?? null,
  };
}
