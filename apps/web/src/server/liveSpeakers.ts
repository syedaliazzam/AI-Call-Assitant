/**
 * File: apps/web/src/server/liveSpeakers.ts
 * Purpose: The rollout switch for speaker labels in the press window (KITE_LIVE_SPEAKERS, 15 Dec 2026, phase 1 of
 *          docs/investigations/2026-12-15-live-answer-quality.md): which accounts get the voice-split window,
 *          the neutral small-talk example and the "never tell the user what to do" and invitation rules in their
 *          live-answer prompt. Read like KITE_COMPASS_USERS: account ids or emails, comma-separated (any case);
 *          `*` for every account; unset or empty for none, which keeps every prompt byte for byte as before.
 * Used by: app/api/answer/route.ts
 * Depends on: server/env.ts (EnvSource)
 * Architecture: docs/decisions/ADR-0157-answer-reads-the-conversation-since-the-last-answer.md (amendment,
 *               15 Dec 2026); docs/architecture/kite-architecture-v3.1.md §7.2
 */
import 'server-only';
import type { EnvSource } from './env';

/**
 * Whether an account gets speaker labels in its press window (KITE_LIVE_SPEAKERS). The value is read on each
 * request, so a change takes effect at the next deploy without code. Neither the list nor the account is logged.
 *
 * @param user   The signed-in account (its id and email).
 * @param source The environment (tests pass their own).
 * @returns True when the list names the account's id or email, or is `*`.
 * Called from: POST() in app/api/answer/route.ts (the warm-up and the answer read it alike, so a call's
 *              cached rules block stays the same); tests
 */
export function liveSpeakersFor(
  user: { id: string; email: string },
  source: EnvSource = process.env,
): boolean {
  const entries = (source.KITE_LIVE_SPEAKERS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
  // Unset (the default): nobody, without reading the account at all.
  if (entries.length === 0) return false;
  if (entries.includes('*')) return true;
  // String(): a session without an email (never expected) is matched by its id alone.
  const id = String(user.id ?? '').toLowerCase();
  const email = String(user.email ?? '').toLowerCase();
  return (id !== '' && entries.includes(id)) || (email !== '' && entries.includes(email));
}
