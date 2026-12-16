/**
 * Tests packages/shared/src/api.ts liveAnswerModel() and GPT_LIVE_DEFAULT (ADR-0195): while the server has the GPT
 * key, an offered GPT model stays itself and every other saved choice (Claude Haiku, Claude Sonnet, Groq, a retired
 * model) is read as GPT-6 Luna; without the key everything is Claude Haiku; the rollout's Gemini model stays itself
 * only for an account in the rollout.
 */
import { describe, expect, it } from 'vitest';
import { GPT_LIVE_DEFAULT, GPT_LIVE_MODELS, liveAnswerModel, type AnswerModel } from '@kite/shared';

describe('liveAnswerModel (ADR-0195)', () => {
  it('makes GPT-6 Luna the default and offers exactly the three GPT live models', () => {
    expect(GPT_LIVE_DEFAULT).toBe('gpt-6-luna');
    expect(GPT_LIVE_MODELS).toEqual(['gpt-6-luna', 'gpt-5.6-sol', 'gpt-6.1-sol']);
  });

  it('keeps an offered GPT model and reads every other choice as the default while the key is set', () => {
    const access = { openai: true, gemini: false };
    for (const model of GPT_LIVE_MODELS) expect(liveAnswerModel(model, access)).toBe(model);
    const others: AnswerModel[] = [
      'fast',
      'smart',
      'groq',
      'gemini-flash',
      'gpt-luna',
      'gpt-terra',
    ];
    for (const model of others) expect(liveAnswerModel(model, access)).toBe('gpt-6-luna');
  });

  it('reads everything as Claude Haiku without the key', () => {
    const access = { openai: false, gemini: false };
    for (const model of [...GPT_LIVE_MODELS, 'smart', 'fast'] as AnswerModel[]) {
      expect(liveAnswerModel(model, access)).toBe('fast');
    }
  });

  it('keeps the Gemini model for the rollout only, never the retired Gemini 3.6 Flash', () => {
    expect(liveAnswerModel('gemini-lite', { openai: true, gemini: true })).toBe('gemini-lite');
    expect(liveAnswerModel('gemini-lite', { openai: false, gemini: true })).toBe('gemini-lite');
    expect(liveAnswerModel('gemini-lite', { openai: true, gemini: false })).toBe('gpt-6-luna');
    expect(liveAnswerModel('gemini-flash', { openai: false, gemini: true })).toBe('fast');
  });
});
