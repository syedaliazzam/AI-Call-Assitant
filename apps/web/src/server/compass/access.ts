/**
 * File: apps/web/src/server/compass/access.ts
 * Purpose: Who may use Compass (ADR-0164): the kill switch first, then admins, then the accounts in
 *          KITE_COMPASS_USERS; and whether the server has what it needs to answer.
 * Used by: app/api/compass/*, app/(app)/admin/compass/page.tsx
 * Depends on: src/server/compass/env.ts
 * Architecture: docs/decisions/ADR-0164-compass-architecture-and-context.md
 */
import 'server-only';
import type { CompassAccessResponse } from '@kite/shared';
import type { EnvSource } from '../env';
import { getCompassEnv } from './env';

/** The parts of an account the rule looks at. */
export interface CompassUser {
  /** The account's id. */
  id: string;
  /** Its login email. */
  email: string;
  /** 'admin' or 'user'. */
  role?: string | null | undefined;
}

/**
 * Whether an account may use Compass.
 *
 * @param user   The signed-in account.
 * @param source Variables (tests pass their own).
 * @returns `allowed`: the kill switch is on and the account is an admin or listed; `ready`: the server also
 *          knows the provider and has its key.
 * Called from: app/api/compass/*; tests
 */
export function compassAccess(
  user: CompassUser,
  source: EnvSource = process.env,
): CompassAccessResponse {
  const env = getCompassEnv(source);
  const listed =
    env.users === 'everyone' ||
    env.users.has(user.id.toLowerCase()) ||
    env.users.has(user.email.toLowerCase());
  const allowed = env.enabled && (user.role === 'admin' || listed);
  return { allowed, ready: allowed && env.provider !== null && env.apiKey !== null };
}

/** What the admin page shows about who may use Compass (never the key or the list's values). */
export interface CompassAllowedSummary {
  /** The kill switch. */
  enabled: boolean;
  /** The provider is known and its key is set. */
  ready: boolean;
  /** Admins only, admins and listed accounts, or every account. */
  mode: 'admins' | 'admins+list' | 'everyone';
  /** How many accounts are listed. */
  listed: number;
}

/**
 * Who may use Compass now, for the admin page.
 *
 * @param source Variables (tests pass their own).
 * @returns See CompassAllowedSummary.
 * Called from: app/(app)/admin/compass/page.tsx; tests
 */
export function compassAllowedSummary(source: EnvSource = process.env): CompassAllowedSummary {
  const env = getCompassEnv(source);
  const listed = env.users === 'everyone' ? 0 : env.users.size;
  return {
    enabled: env.enabled,
    ready: env.provider !== null && env.apiKey !== null,
    mode: env.users === 'everyone' ? 'everyone' : listed > 0 ? 'admins+list' : 'admins',
    listed,
  };
}
