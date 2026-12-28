/**
 * Tests apps/web/src/core/session/modelChoices.ts (ADR-0099, ADR-0102, ADR-0104, ADR-0163): an account outside the
 * Gemini rollout sees Claude Haiku and Claude Sonnet; one in the rollout also sees Gemini 3.5 Flash
 * Lite, in the developer's order and words; Gemini 3.6 Flash and the GPT models are retired (in no list, named as
 * Claude Haiku, always off); "Recommended" is on Claude Haiku (ADR-0104); every model has one name for every account; and a choice
 * is off when its switch, key or rollout says so. ADR-0121: Groq is hidden: in no list, named as Claude Haiku,
 * always off. ADR-0191, ADR-0192: the GPT live choices follow Claude Sonnet in every account's list while the server
 * has their key, and are in no list without it. ADR-0195: while the key is set they are the only live-answer choices
 * (GPT-6 Luna Recommended); Claude Haiku only without it; chosenModel() reads any other saved choice as the
 * default.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MODEL_ACCESS } from '@/core/session/modelAccess';
import {
  chosenModel,
  GPT_LIVE_CHOICES,
  modelChoices,
  modelEntry,
  modelOff,
  NO_GPT_CHOICES,
  ROLLOUT_MODEL_CHOICES,
} from '@/core/session/modelChoices';

describe('modelChoices (ADR-0195)', () => {
  it('offers the GPT live models only while the server has their key, GPT-6 Luna first and Recommended', () => {
    expect(modelChoices(false, true)).toBe(GPT_LIVE_CHOICES);
    expect(GPT_LIVE_CHOICES.map((choice) => [choice.value, choice.label])).toEqual([
      ['gpt-6-luna', 'GPT-6 Luna (Recommended)'],
      ['gpt-5.6-sol', 'GPT-5.6 Sol'],
      ['gpt-6.1-sol', 'GPT-6.1 Sol'],
    ]);
  });

  it('offers Claude Haiku only without the key (and until the server says)', () => {
    expect(modelChoices(false)).toBe(NO_GPT_CHOICES);
    expect(modelChoices(false, false).map((choice) => choice.value)).toEqual(['fast']);
    expect(modelChoices(true, false).map((choice) => choice.value)).toEqual([
      'gemini-lite',
      'fast',
    ]);
  });

  it('puts the Gemini row first for the rollout only, and never lists Claude Sonnet', () => {
    expect(modelChoices(true, true).map((choice) => choice.value)).toEqual([
      'gemini-lite',
      'gpt-6-luna',
      'gpt-5.6-sol',
      'gpt-6.1-sol',
    ]);
    for (const list of [modelChoices(false, true), modelChoices(true, true), modelChoices(true)]) {
      expect(list.some((choice) => choice.value === 'smart')).toBe(false);
    }
  });

  it('keeps every model in the naming table, in order, without the retired ones', () => {
    expect(ROLLOUT_MODEL_CHOICES.map((choice) => [choice.value, choice.label])).toEqual([
      ['gemini-lite', 'Gemini 3.5 Flash Lite'],
      ['fast', 'Claude Haiku'],
      ['smart', 'Claude Sonnet'],
      ['gpt-6-luna', 'GPT-6 Luna (Recommended)'],
      ['gpt-5.6-sol', 'GPT-5.6 Sol'],
      ['gpt-6.1-sol', 'GPT-6.1 Sol'],
      // ADR-0204: named for every account, listed only for the ones that may use them.
      ['kimi-k3.1-pro', 'Kimi K3.1 Pro'],
      ['deepseek-v4.1-flash', 'DeepSeek V4.1 Flash'],
      ['qwen4-35b', 'Qwen4 35B'],
    ]);
  });
});

describe('chosenModel (ADR-0195)', () => {
  it('reads a saved Claude or removed choice as GPT-6 Luna while the key is set, and keeps an offered one', () => {
    const access = { openai: true, gemini: false };
    expect(chosenModel('fast', access)).toBe('gpt-6-luna');
    expect(chosenModel('smart', access)).toBe('gpt-6-luna');
    expect(chosenModel('gpt-luna', access)).toBe('gpt-6-luna');
    expect(chosenModel('gpt-6.1-sol', access)).toBe('gpt-6.1-sol');
    expect(chosenModel('gemini-lite', access)).toBe('gpt-6-luna');
    expect(chosenModel('gemini-lite', { ...access, gemini: true })).toBe('gemini-lite');
  });

  it('reads everything as Claude Haiku without the key', () => {
    const access = { openai: false, gemini: false };
    expect(chosenModel('gpt-6-luna', access)).toBe('fast');
    expect(chosenModel('smart', access)).toBe('fast');
    expect(chosenModel('fast', access)).toBe('fast');
  });
});

describe('modelEntry', () => {
  it('names every model the same for every account (ADR-0102)', () => {
    expect(modelEntry('gemini-lite').title).toBe('Gemini 3.5 Flash Lite');
    expect(modelEntry('fast').name).toBe('Haiku');
  });

  it('names a session still set to a retired model as Claude Haiku (ADR-0104, ADR-0163)', () => {
    expect(modelEntry('gemini-flash').name).toBe('Haiku');
    expect(modelEntry('gpt-luna').name).toBe('Haiku');
    expect(modelEntry('gpt-terra').name).toBe('Haiku');
  });

  it('ADR-0121: names a session still set to the hidden Groq as Claude Haiku', () => {
    expect(modelEntry('groq').name).toBe('Haiku');
  });
});

describe('modelOff', () => {
  it('follows each switch: Smart, Groq and Gemini apart', () => {
    const all = { smart: true, groq: true, moreModels: true, gemini: true, openai: true };
    expect(modelOff('fast', { ...DEFAULT_MODEL_ACCESS, smart: false })).toBe(false);
    expect(modelOff('smart', { ...all, smart: false })).toBe(true);
    expect(modelOff('groq', { ...all, groq: false })).toBe(true);
    // ADR-0121: hidden, so off even with its switch on.
    expect(modelOff('groq', all)).toBe(true);
    expect(modelOff('gemini-lite', { ...all, gemini: false })).toBe(true);
    // ADR-0104: retired, so off even with every switch on.
    expect(modelOff('gemini-flash', all)).toBe(true);
    // ADR-0163: the same for the GPT models.
    expect(modelOff('gpt-terra', all)).toBe(true);
    expect(modelOff('gpt-luna', all)).toBe(true);
    // ADR-0191: the GPT live choices follow their own switch, apart from Gemini's.
    expect(modelOff('gpt-6-luna', all)).toBe(false);
    expect(modelOff('gpt-5.6-sol', { ...all, openai: false })).toBe(true);
    expect(modelOff('gemini-lite', { ...all, openai: false })).toBe(false);
    // Until the server answers, every third-party model is off.
    expect(modelOff('gemini-lite', DEFAULT_MODEL_ACCESS)).toBe(true);
    expect(modelOff('gpt-6-luna', DEFAULT_MODEL_ACCESS)).toBe(true);
  });
});

describe('the open models (ADR-0204)', () => {
  const open = ['kimi-k3.1-pro', 'deepseek-v4.1-flash'] as const;
  const access = { ...DEFAULT_MODEL_ACCESS, openai: true, openModels: open };

  it('follow the GPT models, only the ones named for this account', () => {
    expect(modelChoices(false, true, open).map((choice) => choice.label)).toEqual([
      'GPT-6 Luna (Recommended)',
      'GPT-5.6 Sol',
      'GPT-6.1 Sol',
      'Kimi K3.1 Pro',
      'DeepSeek V4.1 Flash',
    ]);
    // None named: the very same list as before.
    expect(modelChoices(false, true, [])).toBe(GPT_LIVE_CHOICES);
  });

  it('are the saved choice only while the account may use them, else the default', () => {
    expect(chosenModel('kimi-k3.1-pro', access)).toBe('kimi-k3.1-pro');
    expect(chosenModel('qwen4-35b', access)).toBe('gpt-6-luna');
    expect(chosenModel('kimi-k3.1-pro', { openai: true, gemini: false })).toBe('gpt-6-luna');
    expect(modelOff('kimi-k3.1-pro', access)).toBe(false);
    expect(modelOff('qwen4-35b', access)).toBe(true);
    expect(modelEntry('qwen4-35b').title).toBe('Qwen4 35B');
  });
});
