/**
 * Tests apps/web/src/server/modelAccess.ts (spec §6), with the database mocked: the deeper model is on
 * until an admin turns it off, the setting is cached, a database failure does not stop answers, and a
 * session set to the deeper model falls back to the fast one while it is off. ADR-0095: Groq's switch works
 * the same way, and Groq is off whatever it says when the server has no Groq key. ADR-0099: Gemini
 * has a switch, is on only for the accounts in KITE_ANSWER_MODELS_USERS with its key, and
 * allowedModel() falls back to the fast model for any model that is off. ADR-0163: the GPT models always do.
 * ADR-0195: allowedModel() offers the GPT live models only while their key is set (anything else is GPT-6 Luna),
 * Claude Haiku without it, and the rollout's Gemini model; allowedTier() is gone.
 * ADR-0188: the web search switch for live answers is on unless an admin turns it off (the default since 14 Dec
 * 2026), and stays on when the setting cannot be read.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The rows the mocked database answers with. */
const rows = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
}));

/** ADR-0095: whether the server has a Groq key. */
const groqKey = vi.hoisted(() => ({ set: true }));
/** ADR-0099: whether the server has the Gemini key; ADR-0191: and OPENAI_LIVE_API_KEY. */
const providerKeys = vi.hoisted(() => ({ gemini: true, openaiLive: true }));
vi.mock('@/server/env', () => ({
  getGroqEnv: () => (groqKey.set ? { apiKey: 'k', model: 'm' } : null),
  getGeminiEnv: () =>
    providerKeys.gemini ? { apiKey: 'k', modelFast: 'f', modelSmart: 's' } : null,
  getOpenAILiveEnv: () => (providerKeys.openaiLive ? { apiKey: 'k' } : null),
}));

vi.mock('@/server/db', () => ({
  db: {
    select: () => ({ from: () => ({ where: rows.select }) }),
    insert: () => ({ values: rows.insert }),
  },
}));

import {
  allowedModel,
  getDeepModelEnabled,
  getGptLiveEnabled,
  getProviderEnabled,
  getProviderSwitch,
  moreModelsFor,
  setProviderEnabled,
  getGroqEnabled,
  getGroqSwitch,
  parseDeepModelEnabled,
  resetModelAccessCache,
  setDeepModelEnabled,
  setGroqEnabled,
  getWebSearchEnabled,
  setWebSearchEnabled,
} from '@/server/modelAccess';

beforeEach(() => {
  groqKey.set = true;
  providerKeys.gemini = true;
  providerKeys.openaiLive = true;
  vi.unstubAllEnvs();
  resetModelAccessCache();
  rows.select.mockReset();
  rows.insert.mockReset();
});

describe('parseDeepModelEnabled', () => {
  it('is on unless an admin turned it off', () => {
    expect(parseDeepModelEnabled(undefined)).toBe(true);
    expect(parseDeepModelEnabled('true')).toBe(true);
    expect(parseDeepModelEnabled('false')).toBe(false);
  });
});

describe('getDeepModelEnabled', () => {
  it('reads the setting, then answers from memory for a minute', async () => {
    rows.select.mockResolvedValue([{ value: 'false' }]);
    expect(await getDeepModelEnabled(1_000)).toBe(false);
    expect(await getDeepModelEnabled(30_000)).toBe(false);
    expect(rows.select).toHaveBeenCalledTimes(1);
    rows.select.mockResolvedValue([]);
    expect(await getDeepModelEnabled(62_000)).toBe(true);
    expect(rows.select).toHaveBeenCalledTimes(2);
  });

  it('does not stop answers when the database cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rows.select.mockRejectedValue(new Error('down'));
    expect(await getDeepModelEnabled(1_000)).toBe(true);
  });

  it('keeps the last known state when a later read fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rows.select.mockResolvedValueOnce([{ value: 'false' }]);
    expect(await getDeepModelEnabled(1_000)).toBe(false);
    rows.select.mockRejectedValue(new Error('down'));
    expect(await getDeepModelEnabled(120_000)).toBe(false);
  });
});

describe('setDeepModelEnabled', () => {
  it('saves the change and applies it here at once', async () => {
    const onConflictDoUpdate = vi.fn().mockResolvedValue(undefined);
    rows.insert.mockReturnValue({ onConflictDoUpdate });
    await setDeepModelEnabled(false);
    expect(rows.insert).toHaveBeenCalledWith({ key: 'deep_model_enabled', value: 'false' });
    expect(await getDeepModelEnabled()).toBe(false);
    expect(rows.select).not.toHaveBeenCalled();
  });
});

describe('Groq (ADR-0095)', () => {
  it('is on when the server has a key and no admin turned it off', async () => {
    rows.select.mockResolvedValue([]);
    expect(await getGroqEnabled(1_000)).toBe(true);
    resetModelAccessCache();
    rows.select.mockResolvedValue([{ value: 'false' }]);
    expect(await getGroqEnabled(1_000)).toBe(false);
  });

  it('is off without a key, and then reads no setting', async () => {
    groqKey.set = false;
    expect(await getGroqEnabled(1_000)).toBe(false);
    expect(rows.select).not.toHaveBeenCalled();
    // The Usage page still shows the stored switch.
    rows.select.mockResolvedValue([]);
    expect(await getGroqSwitch(1_000)).toBe(true);
  });

  it('keeps its own switch, apart from the deeper model', async () => {
    const onConflictDoUpdate = vi.fn().mockResolvedValue(undefined);
    rows.insert.mockReturnValue({ onConflictDoUpdate });
    await setGroqEnabled(false);
    expect(rows.insert).toHaveBeenCalledWith({ key: 'groq_model_enabled', value: 'false' });
    expect(await getGroqEnabled()).toBe(false);
    rows.select.mockResolvedValue([]);
    expect(await getDeepModelEnabled()).toBe(true);
  });
});

describe('Gemini (ADR-0099)', () => {
  it('reads the rollout list: ids, or * for everyone; unset means no one', () => {
    expect(moreModelsFor('u1', {})).toBe(false);
    expect(moreModelsFor('u1', { KITE_ANSWER_MODELS_USERS: 'u2, u1' })).toBe(true);
    expect(moreModelsFor('u3', { KITE_ANSWER_MODELS_USERS: 'u2,u1' })).toBe(false);
    expect(moreModelsFor('anyone', { KITE_ANSWER_MODELS_USERS: '*' })).toBe(true);
  });

  it('is on only in the rollout, with a key, and while the switch is on', async () => {
    vi.stubEnv('KITE_ANSWER_MODELS_USERS', 'u1');
    rows.select.mockResolvedValue([]);
    expect(await getProviderEnabled('gemini', 'u1', 1_000)).toBe(true);
    // Outside the rollout: Gemini off, and no setting is read.
    rows.select.mockClear();
    expect(await getProviderEnabled('gemini', 'u2', 1_000)).toBe(false);
    expect(rows.select).not.toHaveBeenCalled();
    // No key: off, and no setting is read.
    providerKeys.gemini = false;
    expect(await getProviderEnabled('gemini', 'u1', 1_000)).toBe(false);
    expect(rows.select).not.toHaveBeenCalled();
  });

  it('keeps a switch per provider, apart from the others', async () => {
    vi.stubEnv('KITE_ANSWER_MODELS_USERS', 'u1');
    const onConflictDoUpdate = vi.fn().mockResolvedValue(undefined);
    rows.insert.mockReturnValue({ onConflictDoUpdate });
    await setProviderEnabled('gemini', false);
    expect(rows.insert).toHaveBeenCalledWith({ key: 'gemini_model_enabled', value: 'false' });
    expect(await getProviderEnabled('gemini', 'u1')).toBe(false);
    expect(await getProviderSwitch('gemini')).toBe(false);
    rows.select.mockResolvedValue([]);
    expect(await getGroqSwitch()).toBe(true);
  });

  it('without the GPT key, answers every model that is not the allowed Gemini one with Claude Haiku', () => {
    const noGpt = { smart: true, groq: true, gemini: true };
    expect(allowedModel('gemini-lite', noGpt)).toBe('gemini-lite');
    // ADR-0163: the retired GPT models are never used, even with every switch on.
    expect(allowedModel('gpt-luna', noGpt)).toBe('fast');
    expect(allowedModel('gpt-terra', noGpt)).toBe('fast');
    expect(allowedModel('gemini-lite', { ...noGpt, gemini: false })).toBe('fast');
    // ADR-0104: the retired Gemini 3.6 Flash is never used, even with every switch on.
    expect(allowedModel('gemini-flash', noGpt)).toBe('fast');
    // ADR-0195: Groq and Claude Sonnet are no longer live-answer choices, whatever their switches say.
    expect(allowedModel('groq', noGpt)).toBe('fast');
    expect(allowedModel('smart', noGpt)).toBe('fast');
    expect(allowedModel('fast', noGpt)).toBe('fast');
  });
});

describe('the GPT live choices (ADR-0191, ADR-0192, ADR-0195)', () => {
  it('are on for every account while the live key is set, off for everyone without it, and read no setting', () => {
    // Outside the rollout list, and with no list at all: on.
    expect(getGptLiveEnabled({ KITE_ANSWER_MODELS_USERS: 'u1' })).toBe(true);
    expect(getGptLiveEnabled({})).toBe(true);
    // No key: off, whatever the list says.
    providerKeys.openaiLive = false;
    expect(getGptLiveEnabled({ KITE_ANSWER_MODELS_USERS: '*' })).toBe(false);
    expect(rows.select).not.toHaveBeenCalled();
  });

  it('leave Gemini to the rollout list', () => {
    const env = { KITE_ANSWER_MODELS_USERS: 'u1' };
    expect(moreModelsFor('u1', env)).toBe(true);
    expect(moreModelsFor('u2', env)).toBe(false);
  });

  it('ADR-0195: with the key, keep an offered GPT model and answer everything else with GPT-6 Luna', () => {
    const allOn = { smart: true, groq: true, gemini: true, openai: true };
    expect(allowedModel('gpt-6-luna', allOn)).toBe('gpt-6-luna');
    expect(allowedModel('gpt-5.6-sol', allOn)).toBe('gpt-5.6-sol');
    expect(allowedModel('gpt-6.1-sol', allOn)).toBe('gpt-6.1-sol');
    // Saved Claude choices and removed models are read as the default (no migration).
    for (const saved of [
      'fast',
      'smart',
      'groq',
      'gemini-flash',
      'gpt-luna',
      'gpt-terra',
    ] as const) {
      expect(allowedModel(saved, allOn)).toBe('gpt-6-luna');
    }
    // Gemini stays allowlist-only: itself inside the rollout, the GPT default outside it.
    expect(allowedModel('gemini-lite', allOn)).toBe('gemini-lite');
    expect(allowedModel('gemini-lite', { ...allOn, gemini: false })).toBe('gpt-6-luna');
  });

  it('ADR-0195: without the key, every GPT choice is Claude Haiku (an older caller that does not say too)', () => {
    const allOn = { smart: true, groq: true, gemini: true, openai: true };
    expect(allowedModel('gpt-6-luna', { ...allOn, openai: false })).toBe('fast');
    expect(allowedModel('gpt-6.1-sol', { ...allOn, openai: false })).toBe('fast');
    expect(allowedModel('gpt-6-luna', { smart: true, groq: true, gemini: true })).toBe('fast');
    expect(allowedModel('gemini-lite', { ...allOn, openai: false })).toBe('gemini-lite');
  });
});

describe('web search for live answers (ADR-0188)', () => {
  it('is on unless an admin turns it off, and on when the setting cannot be read', async () => {
    // Unset: on for everyone.
    rows.select.mockResolvedValue([]);
    expect(await getWebSearchEnabled(1_000)).toBe(true);
    resetModelAccessCache();
    rows.select.mockResolvedValue([{ value: 'true' }]);
    expect(await getWebSearchEnabled(1_000)).toBe(true);
    resetModelAccessCache();
    // The admin's off-switch.
    rows.select.mockResolvedValue([{ value: 'false' }]);
    expect(await getWebSearchEnabled(1_000)).toBe(false);
    resetModelAccessCache();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rows.select.mockRejectedValue(new Error('down'));
    expect(await getWebSearchEnabled(1_000)).toBe(true);
  });

  it('keeps the last known off when the setting cannot be read again', async () => {
    rows.select.mockResolvedValue([{ value: 'false' }]);
    expect(await getWebSearchEnabled(1_000)).toBe(false);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rows.select.mockRejectedValue(new Error('down'));
    // Past the 60 s cache: read again, fails, keeps the admin's off.
    expect(await getWebSearchEnabled(120_000)).toBe(false);
  });

  it('saves its own switch, apart from the deeper model', async () => {
    const onConflictDoUpdate = vi.fn().mockResolvedValue(undefined);
    rows.insert.mockReturnValue({ onConflictDoUpdate });
    await setWebSearchEnabled(true);
    expect(rows.insert).toHaveBeenCalledWith({ key: 'web_search_enabled', value: 'true' });
    expect(await getWebSearchEnabled()).toBe(true);
    rows.select.mockResolvedValue([]);
    expect(await getDeepModelEnabled()).toBe(true);
  });
});
