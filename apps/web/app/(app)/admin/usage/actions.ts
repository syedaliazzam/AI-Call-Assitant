/**
 * File: apps/web/app/(app)/admin/usage/actions.ts
 * Purpose: Server actions behind Admin → Usage: set the daily limit (v1.0.2, ADR-0036), the deeper
 *          model's switch (v1.2.0, spec §6), Groq's switch (ADR-0095) and the Gemini
 *          switch (ADR-0099) and the web search switch for live answers (ADR-0188). Check the
 *          caller is an admin (layouts do not protect actions), validates with zod, saves through
 *          src/server/usage.ts and returns a result; errors are returned, never thrown to the UI.
 * Used by: app/(app)/admin/usage/page.tsx (passed to DailyLimitForm)
 * Depends on: src/server/guard.ts, src/server/usage.ts, zod
 * Architecture: docs/decisions/ADR-0036-daily-limit-and-usage-counts.md
 */
'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { DailyLimitState } from '@/features/admin/usageTypes';
import { requireAdmin } from '@/server/guard';
import {
  setDeepModelEnabled,
  setGroqEnabled,
  setProviderEnabled,
  setWebSearchEnabled,
  type RolloutProvider,
} from '@/server/modelAccess';
import { DAILY_LIMIT_RANGE, setDailyLimit } from '@/server/usage';

/** The page this action changes; refreshed after a successful change. */
const USAGE_PATH = '/admin/usage';

/** Rules for the limit field: a whole number in the allowed range. */
const limitSchema = z.coerce
  .number('Enter a number.')
  .int('Enter a whole number.')
  .min(DAILY_LIMIT_RANGE.min, `Use at least ${DAILY_LIMIT_RANGE.min}.`)
  .max(DAILY_LIMIT_RANGE.max, `Use at most ${DAILY_LIMIT_RANGE.max}.`);

/**
 * Saves a new daily limit.
 *
 * @param _previous Previous form state (required by useActionState; not used).
 * @param formData  The submitted form: limit.
 * @returns 'saved' with the limit, or 'error' with the message to show.
 * Called from: DailyLimitForm (src/features/admin/DailyLimitForm.tsx) via useActionState
 */
export async function setDailyLimitAction(
  _previous: DailyLimitState,
  formData: FormData,
): Promise<DailyLimitState> {
  const session = await requireAdmin();
  const parsed = limitSchema.safeParse(formData.get('limit'));
  if (!parsed.success) {
    return { status: 'error', error: parsed.error.issues[0]?.message ?? 'Enter a valid number.' };
  }
  try {
    await setDailyLimit(parsed.data);
  } catch (error) {
    // Ids and the error's name only.
    console.error('admin action failed', {
      action: 'setDailyLimit',
      userId: session.user.id,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return { status: 'error', error: 'Something went wrong. Please try again.' };
  }
  console.info('admin: daily limit set', { userId: session.user.id, limit: parsed.data });
  revalidatePath(USAGE_PATH);
  return { status: 'saved', limit: parsed.data };
}

/**
 * Turns the deeper model on or off for sessions.
 *
 * @param enabled The new state.
 * @returns True when saved.
 * Called from: DeepModelSwitch (src/features/admin/DeepModelSwitch.tsx)
 */
export async function setDeepModelAction(enabled: boolean): Promise<boolean> {
  const session = await requireAdmin();
  // A server action's argument comes from the browser: take only a real boolean.
  if (typeof enabled !== 'boolean') return false;
  try {
    await setDeepModelEnabled(enabled);
  } catch (error) {
    // Ids and the error's name only.
    console.error('admin action failed', {
      action: 'setDeepModel',
      userId: session.user.id,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return false;
  }
  console.info('admin: deep model set', { userId: session.user.id, enabled });
  revalidatePath(USAGE_PATH);
  return true;
}

/**
 * ADR-0095: turns Groq ("Fastest (Groq)") on or off for sessions.
 * ADR-0121: dormant. Groq is hidden from every model list and its switch is no longer on the Usage page; this
 * action is kept with Groq's server code so bringing Groq back needs only its list row and switch again.
 *
 * @param enabled The new state.
 * @returns True when saved.
 * Called from: nothing since ADR-0121 (was the Groq DeepModelSwitch on app/(app)/admin/usage/page.tsx)
 */
export async function setGroqModelAction(enabled: boolean): Promise<boolean> {
  const session = await requireAdmin();
  // A server action's argument comes from the browser: take only a real boolean.
  if (typeof enabled !== 'boolean') return false;
  try {
    await setGroqEnabled(enabled);
  } catch (error) {
    // Ids and the error's name only.
    console.error('admin action failed', {
      action: 'setGroqModel',
      userId: session.user.id,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return false;
  }
  console.info('admin: groq model set', { userId: session.user.id, enabled });
  revalidatePath(USAGE_PATH);
  return true;
}

/**
 * ADR-0099: saves Gemini's switch (admins only).
 *
 * @param provider Which provider.
 * @param enabled  The new state (anything but a real boolean is refused).
 * @returns True when saved.
 * Called from: setGeminiModelAction()
 */
async function setProviderAction(provider: RolloutProvider, enabled: boolean): Promise<boolean> {
  const session = await requireAdmin();
  // A server action's argument comes from the browser: take only a real boolean.
  if (typeof enabled !== 'boolean') return false;
  try {
    await setProviderEnabled(provider, enabled);
  } catch (error) {
    // Ids and the error's name only.
    console.error('admin action failed', {
      action: 'setProviderModel',
      provider,
      userId: session.user.id,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return false;
  }
  console.info('admin: provider model set', { userId: session.user.id, provider, enabled });
  revalidatePath(USAGE_PATH);
  return true;
}

/**
 * ADR-0099: turns the Gemini models on or off for sessions.
 *
 * @param enabled The new state.
 * @returns True when saved.
 * Called from: the Gemini DeepModelSwitch on app/(app)/admin/usage/page.tsx
 */
export async function setGeminiModelAction(enabled: boolean): Promise<boolean> {
  return setProviderAction('gemini', enabled);
}

/**
 * ADR-0188: turns web search for live answers on or off (default off). On: a question about the latest things is
 * looked up on the web before it is answered (at most FRESH_DAILY_SEARCHES searches a person a day).
 *
 * @param enabled The new state (anything but a real boolean is refused).
 * @returns True when saved.
 * Called from: the web search DeepModelSwitch on app/(app)/admin/usage/page.tsx
 */
export async function setWebSearchAction(enabled: boolean): Promise<boolean> {
  const session = await requireAdmin();
  // A server action's argument comes from the browser: take only a real boolean.
  if (typeof enabled !== 'boolean') return false;
  try {
    await setWebSearchEnabled(enabled);
  } catch (error) {
    // Ids and the error's name only.
    console.error('admin action failed', {
      action: 'setWebSearch',
      userId: session.user.id,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return false;
  }
  console.info('admin: web search set', { userId: session.user.id, enabled });
  revalidatePath(USAGE_PATH);
  return true;
}
