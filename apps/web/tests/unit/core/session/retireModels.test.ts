/**
 * Tests apps/web/src/core/session/retireModels.ts (ADR-0101, ADR-0104), with storage faked: while Groq is off,
 * every session and the defaults set to it move to Claude Haiku ('fast'); others are untouched; while Groq is on,
 * Groq stays; a retired model (Gemini 3.6 Flash; ADR-0163: the GPT models) always moves. ADR-0121: Groq is hidden, so it now moves while
 * its switch is on too; offeredModel() asks for Claude Haiku in its place.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  moveOffUnavailableModels,
  mustMoveToHaiku,
  offeredModel,
  type RetireDeps,
} from '@/core/session/retireModels';
import type { Session, SessionDefaults } from '@/core/storage/types';

/**
 * A session with a model.
 *
 * @param id    Its id.
 * @param model Its model.
 * @returns The session (only the fields read).
 */
function session(id: string, model: Session['preferences']['model']): Session {
  return { id, preferences: { model } } as unknown as Session;
}

/**
 * Fake storage with these sessions and defaults.
 *
 * @param sessions The sessions.
 * @param defaults The defaults.
 * @returns The fakes.
 */
function storage(sessions: Session[], defaults: Partial<SessionDefaults>) {
  const deps = {
    listSessions: vi.fn(async () => sessions),
    updateSessionPreferences: vi.fn(async () => sessions[0]!),
    getSessionDefaults: vi.fn(async () => defaults as SessionDefaults),
    saveSessionDefaults: vi.fn(async () => undefined),
  };
  return deps as typeof deps & RetireDeps;
}

describe('moveOffUnavailableModels', () => {
  it('moves Groq sessions and defaults to Claude Haiku while Groq is off', async () => {
    const deps = storage([session('a', 'groq'), session('b', 'smart'), session('c', 'groq')], {
      model: 'groq',
    });
    expect(await moveOffUnavailableModels({ groq: false }, deps)).toEqual({
      sessions: 2,
      defaults: true,
    });
    expect(deps.updateSessionPreferences).toHaveBeenCalledWith('a', { model: 'fast' });
    expect(deps.updateSessionPreferences).toHaveBeenCalledWith('c', { model: 'fast' });
    expect(deps.updateSessionPreferences).not.toHaveBeenCalledWith('b', expect.anything());
    expect(deps.saveSessionDefaults).toHaveBeenCalledWith({ model: 'fast' });
  });

  it('ADR-0121: moves Groq while its switch is on too (hidden); changes nothing when nothing is set to it', async () => {
    const on = storage([session('a', 'groq')], { model: 'groq' });
    expect(await moveOffUnavailableModels({ groq: true }, on)).toEqual({
      sessions: 1,
      defaults: true,
    });
    expect(on.updateSessionPreferences).toHaveBeenCalledWith('a', { model: 'fast' });
    expect(on.saveSessionDefaults).toHaveBeenCalledWith({ model: 'fast' });
    const none = storage([session('a', 'fast')], { model: 'smart' });
    expect(await moveOffUnavailableModels({ groq: false }, none)).toEqual({
      sessions: 0,
      defaults: false,
    });
    expect(none.saveSessionDefaults).not.toHaveBeenCalled();
  });

  it('always moves sessions and defaults set to the retired Gemini 3.6 Flash (ADR-0104)', async () => {
    const deps = storage([session('a', 'gemini-flash'), session('b', 'gemini-lite')], {
      model: 'gemini-flash',
    });
    expect(await moveOffUnavailableModels({ groq: true }, deps)).toEqual({
      sessions: 1,
      defaults: true,
    });
    expect(deps.updateSessionPreferences).toHaveBeenCalledWith('a', { model: 'fast' });
    expect(deps.updateSessionPreferences).not.toHaveBeenCalledWith('b', expect.anything());
    expect(deps.saveSessionDefaults).toHaveBeenCalledWith({ model: 'fast' });
  });
});

describe('the GPT retirement (ADR-0163)', () => {
  it('moves every GPT session and the defaults to Claude Haiku, and leaves the others', async () => {
    const deps = storage(
      [session('a', 'gpt-luna'), session('b', 'gpt-terra'), session('c', 'smart')],
      { model: 'gpt-terra' },
    );
    expect(await moveOffUnavailableModels({ groq: true }, deps)).toEqual({
      sessions: 2,
      defaults: true,
    });
    expect(deps.updateSessionPreferences).toHaveBeenCalledWith('a', { model: 'fast' });
    expect(deps.updateSessionPreferences).toHaveBeenCalledWith('b', { model: 'fast' });
    expect(deps.updateSessionPreferences).not.toHaveBeenCalledWith('c', expect.anything());
    expect(deps.saveSessionDefaults).toHaveBeenCalledWith({ model: 'fast' });
  });
});

describe('mustMoveToHaiku', () => {
  it('moves Groq (ADR-0121: hidden, also while its switch is on) and a retired model always, nothing else', () => {
    expect(mustMoveToHaiku('groq', { groq: false })).toBe(true);
    expect(mustMoveToHaiku('groq', { groq: true })).toBe(true);
    expect(mustMoveToHaiku('gemini-flash', { groq: true })).toBe(true);
    expect(mustMoveToHaiku('gpt-luna', { groq: true })).toBe(true);
    expect(mustMoveToHaiku('gpt-terra', { groq: true })).toBe(true);
    expect(mustMoveToHaiku('gemini-lite', { groq: false })).toBe(false);
    expect(mustMoveToHaiku('fast', { groq: false })).toBe(false);
  });
});

describe('offeredModel (ADR-0121)', () => {
  it('asks for Claude Haiku in place of the hidden Groq or (ADR-0163) a retired model, else for the stored one', () => {
    for (const model of ['groq', 'gemini-flash', 'gpt-luna', 'gpt-terra'] as const) {
      expect(offeredModel(model)).toBe('fast');
    }
    for (const model of ['fast', 'smart', 'gemini-lite'] as const) {
      expect(offeredModel(model)).toBe(model);
    }
  });
});
