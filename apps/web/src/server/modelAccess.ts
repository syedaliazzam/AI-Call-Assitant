/**
 * File: apps/web/src/server/modelAccess.ts
 * Purpose: Which answer models sessions may use. The deeper model (Sonnet, stored as 'smart') costs far more
 *          per answer, and Groq ('groq', ADR-0095) is a third-party model, so an admin can turn either off in
 *          Admin → Usage (spec §6). A session set to one that is off then answers with Haiku, so its calls keep
 *          working (the developer's decision, Phase 0). Groq is also off when the server has no Groq key.
 *          ADR-0099: Gemini gets a switch too, and is offered only when the server has its key and the account is
 *          in the rollout list KITE_ANSWER_MODELS_USERS (account ids, or `*` for everyone) until its key is on a
 *          paid tier. ADR-0163: the GPT models are retired; OpenAI's switch (openai_model_enabled) is no longer read.
 *          ADR-0188: the "Web search for live answers" switch, on unless an admin turns it off (since 14 Dec 2026).
 *          ADR-0191: the GPT live choices, with their own key (env.ts getOpenAILiveEnv()); no admin switch.
 *          ADR-0192: for every account while that key is set (the key is the switch); the rollout list is
 *          Gemini's only again.
 *          ADR-0204: the open models (Kimi, DeepSeek, Qwen), only for the accounts in KITE_OPEN_MODELS_USERS and
 *          only while each one's provider key is set (openModelsFor()).
 * Used by: app/api/answer/route.ts, app/api/models/route.ts, app/(app)/admin/usage/page.tsx,
 *          app/(app)/admin/usage/actions.ts, src/server/freshFacts.ts
 * Depends on: drizzle-orm, src/server/db.ts, src/server/schema.ts (appSetting), src/server/env.ts (the provider
 *             keys), src/server/userList.ts (the rollout lists), src/server/openModels.ts (which open models are
 *             offered)
 * Architecture: docs/design/paramount-ai-ui-spec.md §6; ADR-0036 (app_setting); ADR-0095 (Groq); ADR-0099
 *               (Gemini); ADR-0104 (Gemini 3.6 Flash retired); ADR-0163 (the GPT models retired)
 */
import 'server-only';
import {
  liveAnswerModel,
  OPEN_LIVE_MODELS,
  type AnswerModel,
  type OpenLiveModel,
} from '@kite/shared';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { getGeminiEnv, getGroqEnv, getOpenAILiveEnv, getOpenProviderEnv } from './env';
import { OPEN_LIVE_SETTINGS } from './openModels';
import { appSetting } from './schema';
import { parseUserList } from './userList';

/** The app_setting key that holds the deeper model's switch. */
const DEEP_MODEL_KEY = 'deep_model_enabled';

/** ADR-0095: the app_setting key that holds Groq's switch. */
const GROQ_MODEL_KEY = 'groq_model_enabled';

/** ADR-0099: the app_setting key that holds Gemini's switch. */
const GEMINI_MODEL_KEY = 'gemini_model_enabled';

/** ADR-0188: the app_setting key that holds the "Web search for live answers" switch (on unless set to 'false'). */
const WEB_SEARCH_KEY = 'web_search_enabled';

/** How long a switch is kept in memory before it is read again, in ms. */
const CACHE_MS = 60_000;

/** Each switch read last, and when (per server instance; an admin's change applies within 60 s). */
const cached = new Map<string, { value: boolean; at: number }>();

/**
 * Reads a stored switch. On unless an admin turned it off.
 *
 * @param value The stored text, or undefined when none is stored.
 * @returns True unless it says 'false'.
 * Called from: readSwitch(); tests
 */
export function parseDeepModelEnabled(value: string | undefined): boolean {
  return value !== 'false';
}

/**
 * Reads one switch (from memory when read in the last 60 s). When the database cannot be reached it answers
 * the last known value, else the switch's default, as the daily limit does: stopping or changing answers because
 * a setting could not be read would be worse.
 *
 * @param key       The app_setting key.
 * @param now       Clock in ms.
 * @param defaultOn True (the default) for a switch that is on unless an admin turned it off; false for one that is
 *                  off unless an admin turned it on (none today: web search is on by default since 14 Dec 2026).
 * @returns True when on.
 * Called from: getDeepModelEnabled(), getGroqSwitch(), getProviderSwitch(), getWebSearchEnabled()
 */
async function readSwitch(key: string, now: number, defaultOn = true): Promise<boolean> {
  const known = cached.get(key);
  if (known && now - known.at < CACHE_MS) return known.value;
  try {
    const rows = await db
      .select({ value: appSetting.value })
      .from(appSetting)
      .where(eq(appSetting.key, key));
    const stored = rows[0]?.value;
    const value = defaultOn ? parseDeepModelEnabled(stored) : stored === 'true';
    cached.set(key, { value, at: now });
    return value;
  } catch (error) {
    console.error('model access: read failed', {
      key,
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return known?.value ?? defaultOn;
  }
}

/**
 * Saves one switch (admins only: the caller checks) and applies it on this instance at once.
 *
 * @param key     The app_setting key.
 * @param enabled The new state.
 * @returns Nothing.
 * Called from: setDeepModelEnabled(), setGroqEnabled(), setProviderEnabled(), setWebSearchEnabled()
 */
async function writeSwitch(key: string, enabled: boolean): Promise<void> {
  await db
    .insert(appSetting)
    .values({ key, value: String(enabled) })
    .onConflictDoUpdate({
      target: appSetting.key,
      set: { value: String(enabled), updatedAt: new Date() },
    });
  // This instance applies it at once; others within CACHE_MS.
  cached.set(key, { value: enabled, at: Date.now() });
}

/**
 * Whether sessions may use the deeper model.
 *
 * @param now Clock in ms (tests pass one).
 * @returns True when allowed.
 * Called from: POST in app/api/answer/route.ts, GET in app/api/models/route.ts, the Usage page
 */
export async function getDeepModelEnabled(now: number = Date.now()): Promise<boolean> {
  return readSwitch(DEEP_MODEL_KEY, now);
}

/**
 * Turns the deeper model on or off (admins only: the caller checks).
 *
 * @param enabled The new state.
 * @returns Nothing.
 * Called from: setDeepModelAction() in app/(app)/admin/usage/actions.ts
 */
export async function setDeepModelEnabled(enabled: boolean): Promise<void> {
  await writeSwitch(DEEP_MODEL_KEY, enabled);
}

/**
 * ADR-0095: the admin's Groq switch as stored (on unless turned off), whether or not a key is configured.
 * The Usage page shows this.
 *
 * @param now Clock in ms (tests pass one).
 * @returns True unless an admin turned Groq off.
 * Called from: getGroqEnabled(); app/(app)/admin/usage/page.tsx
 */
export async function getGroqSwitch(now: number = Date.now()): Promise<boolean> {
  return readSwitch(GROQ_MODEL_KEY, now);
}

/**
 * ADR-0095: whether sessions may answer with Groq: the server has a Groq key and the admin's switch is on.
 * The switch is not read at all when there is no key.
 *
 * @param now Clock in ms (tests pass one).
 * @returns True when allowed.
 * Called from: POST in app/api/answer/route.ts, GET in app/api/models/route.ts
 */
export async function getGroqEnabled(now: number = Date.now()): Promise<boolean> {
  if (!getGroqEnv()) return false;
  return readSwitch(GROQ_MODEL_KEY, now);
}

/**
 * ADR-0095: turns Groq on or off for sessions (admins only: the caller checks).
 *
 * @param enabled The new state.
 * @returns Nothing.
 * Called from: setGroqModelAction() in app/(app)/admin/usage/actions.ts
 */
export async function setGroqEnabled(enabled: boolean): Promise<void> {
  await writeSwitch(GROQ_MODEL_KEY, enabled);
}

/** ADR-0099: the third-party providers with a switch of their own and a rollout (Groq has no rollout; ADR-0163: Gemini only). */
export type RolloutProvider = 'gemini';

/**
 * ADR-0099: the admin's switch for Gemini as stored (on unless turned off), whether or not a key is
 * configured. The Usage page shows this.
 *
 * @param _provider Which provider (only Gemini has one since ADR-0163).
 * @param now       Clock in ms (tests pass one).
 * @returns True unless an admin turned it off.
 * Called from: getProviderEnabled(); app/(app)/admin/usage/page.tsx
 */
export async function getProviderSwitch(
  _provider: RolloutProvider,
  now: number = Date.now(),
): Promise<boolean> {
  return readSwitch(GEMINI_MODEL_KEY, now);
}

/**
 * ADR-0099: turns Gemini on or off for sessions (admins only: the caller checks).
 *
 * @param _provider Which provider (only Gemini has one since ADR-0163).
 * @param enabled   The new state.
 * @returns Nothing.
 * Called from: setGeminiModelAction() in app/(app)/admin/usage/actions.ts
 */
export async function setProviderEnabled(
  _provider: RolloutProvider,
  enabled: boolean,
): Promise<void> {
  await writeSwitch(GEMINI_MODEL_KEY, enabled);
}

/**
 * ADR-0099: whether an account is in the Gemini rollout (KITE_ANSWER_MODELS_USERS: account ids, or `*` for
 * everyone; unset means no one).
 *
 * @param userId The signed-in account's id.
 * @param env    The environment (default process.env; tests pass their own).
 * @returns True when listed.
 * Called from: getProviderEnabled(); GET in app/api/models/route.ts; tests
 */
export function moreModelsFor(
  userId: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const users = parseUserList(env.KITE_ANSWER_MODELS_USERS);
  return users === 'everyone' || users.has(userId);
}

/**
 * ADR-0099: whether an account may answer with Gemini: the account is in the rollout, the server has the key and
 * the admin's switch is on. The switch is not read at all otherwise.
 *
 * @param provider Which provider.
 * @param userId   The signed-in account's id.
 * @param now      Clock in ms (tests pass one).
 * @returns True when allowed.
 * Called from: POST in app/api/answer/route.ts, GET in app/api/models/route.ts
 */
export async function getProviderEnabled(
  provider: RolloutProvider,
  userId: string,
  now: number = Date.now(),
): Promise<boolean> {
  // Limited to the rollout's accounts (its key is on a free tier).
  if (!moreModelsFor(userId)) return false;
  if (!getGeminiEnv()) return false;
  return getProviderSwitch(provider, now);
}

/**
 * ADR-0191, ADR-0192: whether the GPT live choices may be used: by every signed-in account whenever the server
 * has the live OpenAI key (getOpenAILiveEnv()). Removing the key turns them off for everyone. Not limited to the
 * rollout list (KITE_ANSWER_MODELS_USERS, Gemini's only). No database read.
 *
 * @param env The environment (default process.env; tests pass their own).
 * @returns True when allowed.
 * Called from: POST in app/api/answer/route.ts, GET in app/api/models/route.ts; tests
 */
export function getGptLiveEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return getOpenAILiveEnv(env) !== null;
}

/**
 * ADR-0204: the open models an account may use now: the account is in KITE_OPEN_MODELS_USERS (account ids, or `*`
 * for everyone; unset means no one), the model passed its measurements (OPEN_LIVE_SETTINGS `offered`), and the
 * server has its provider's key. No database read.
 *
 * @param userId The signed-in account's id.
 * @param env    The environment (default process.env; tests pass their own).
 * @returns The models, in the lists' order; empty for everyone else.
 * Called from: POST in app/api/answer/route.ts, GET in app/api/models/route.ts; tests
 */
export function openModelsFor(
  userId: string,
  env: Record<string, string | undefined> = process.env,
): readonly OpenLiveModel[] {
  const users = parseUserList(env.KITE_OPEN_MODELS_USERS);
  if (users !== 'everyone' && !users.has(userId)) return [];
  return OPEN_LIVE_MODELS.filter((model) => {
    const setting = OPEN_LIVE_SETTINGS[model];
    return setting.offered && getOpenProviderEnv(setting.provider, env) !== null;
  });
}

/** ADR-0099: which models a session's request may use now. */
export interface ModelAllowance {
  /** The deeper model (Sonnet). */
  smart: boolean;
  /** Groq. */
  groq: boolean;
  /** The Gemini models. */
  gemini: boolean;
  /** ADR-0191: the GPT live choices (absent: off, so an older caller never gets them). */
  openai?: boolean;
  /** ADR-0204: the open models this account may use (absent: none). */
  open?: readonly OpenLiveModel[];
}

/**
 * The model a session's live request really uses. ADR-0195: the GPT live models only, while the server has their
 * key: an offered GPT model stays itself, and anything else (Claude Haiku, Claude Sonnet, Groq, a retired model,
 * or no model at all) is answered by the default GPT model (GPT_LIVE_DEFAULT). Without the key, everything is
 * Claude Haiku. A Gemini model stays itself for an account in the Gemini rollout (ADR-0099, ADR-0102), and an open
 * model for an account that may use it (ADR-0204). The admin's
 * Smart and Groq switches no longer matter here: neither is offered for live answers.
 *
 * @param requested The model the session asked for ('fast' when it named none).
 * @param allowed   Which models are on (smart and groq are kept for older callers and ignored).
 * @returns The model to use.
 * Called from: POST in app/api/answer/route.ts; tests
 */
export function allowedModel(requested: AnswerModel, allowed: ModelAllowance): AnswerModel {
  return liveAnswerModel(requested, {
    openai: allowed.openai === true,
    gemini: allowed.gemini,
    open: allowed.open,
  });
}

/**
 * Forgets the switches kept in memory (tests).
 *
 * @returns Nothing.
 * Called from: tests
 */
export function resetModelAccessCache(): void {
  cached.clear();
}

/**
 * ADR-0188: whether live answers may look time-sensitive questions up on the web (the admin's "Web search for live
 * answers" switch). On for everyone unless an admin turns it off (the default since 14 Dec 2026, ADR-0188); an
 * unreadable setting keeps the last known value, else on, as the other switches do. The daily cap
 * (FRESH_DAILY_SEARCHES) and the deadline still bound each person's searches.
 *
 * @param now Clock in ms (tests pass one).
 * @returns True when on.
 * Called from: lookUpFreshFacts() in src/server/freshFacts.ts; app/(app)/admin/usage/page.tsx
 */
export async function getWebSearchEnabled(now: number = Date.now()): Promise<boolean> {
  return readSwitch(WEB_SEARCH_KEY, now);
}

/**
 * ADR-0188: turns web search for live answers on or off (admins only: the caller checks).
 *
 * @param enabled The new state.
 * @returns Nothing.
 * Called from: setWebSearchAction() in app/(app)/admin/usage/actions.ts
 */
export async function setWebSearchEnabled(enabled: boolean): Promise<void> {
  await writeSwitch(WEB_SEARCH_KEY, enabled);
}
