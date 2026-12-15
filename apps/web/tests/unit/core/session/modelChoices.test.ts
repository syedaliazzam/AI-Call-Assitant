/**
 * Tests apps/web/src/core/session/modelChoices.ts (ADR-0099, ADR-0102, ADR-0104, ADR-0163): an account outside the
 * Gemini rollout sees Claude Haiku and Claude Sonnet; one in the rollout also sees Gemini 3.5 Flash
 * Lite, in the developer's order and words; Gemini 3.6 Flash and the GPT models are retired (in no list, named as
 * Claude Haiku, always off); "Recommended" is on Claude Haiku (ADR-0104); every model has one name for every account; and a choice
 * is off when its switch, key or rollout says so. ADR-0121: Groq is hidden: in no list, named as Claude Haiku,
 * always off. ADR-0191, ADR-0192: the GPT live choices follow Claude Sonnet in every account's list while the server
 * has their key, and are in no list without it; Claude Haiku stays first among them and the Recommended one.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MODEL_ACCESS } from '@/core/session/modelAccess';
import {
  modelChoices,
  modelEntry,
  modelOff,
  ROLLOUT_MODEL_CHOICES,
  STANDARD_MODEL_CHOICES,
} from '@/core/session/modelChoices';

describe('modelChoices', () => {
  it('shows everyone outside the Gemini rollout the same list without the Gemini rows (ADR-0102)', () => {
    expect(modelChoices(false, true)).toBe(STANDARD_MODEL_CHOICES);
    // ADR-0192: the GPT live choices for every account while the server has their key.
    expect(STANDARD_MODEL_CHOICES.map((choice) => [choice.value, choice.label])).toEqual([
      ['fast', 'Claude Haiku (Recommended)'],
      ['smart', 'Claude Sonnet'],
      ['gpt-6-luna', 'GPT-6 Luna'],
      ['gpt-5.6-sol', 'GPT-5.6 Sol'],
    ]);
  });

  it('ADR-0192: leaves the GPT live choices out of every list without their key (and until the server says)', () => {
    expect(modelChoices(false).map((choice) => choice.value)).toEqual(['fast', 'smart']);
    expect(modelChoices(false, false).map((choice) => choice.value)).toEqual(['fast', 'smart']);
    expect(modelChoices(true, false).map((choice) => choice.value)).toEqual([
      'gemini-lite',
      'fast',
      'smart',
    ]);
  });

  it('ADR-0192: keeps Claude Haiku the Recommended choice, and Gemini for the rollout only', () => {
    for (const list of [modelChoices(false, true), modelChoices(true, true)]) {
      expect(list.filter((choice) => choice.tag === 'Recommended').map((c) => c.value)).toEqual([
        'fast',
      ]);
    }
    expect(modelChoices(false, true).some((choice) => choice.value === 'gemini-lite')).toBe(false);
  });

  it("lists the rollout's models in order, without the retired ones (ADR-0104, ADR-0163, ADR-0191)", () => {
    expect(modelChoices(true, true)).toBe(ROLLOUT_MODEL_CHOICES);
    expect(ROLLOUT_MODEL_CHOICES.map((choice) => [choice.value, choice.label])).toEqual([
      ['gemini-lite', 'Gemini 3.5 Flash Lite'],
      ['fast', 'Claude Haiku (Recommended)'],
      ['smart', 'Claude Sonnet'],
      ['gpt-6-luna', 'GPT-6 Luna'],
      ['gpt-5.6-sol', 'GPT-5.6 Sol'],
    ]);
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
