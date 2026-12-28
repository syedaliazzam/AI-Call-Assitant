/**
 * Tests apps/web/src/core/session/modelAccess.ts (spec §6): it says what the server says, and says yes
 * when it cannot tell, because the server enforces the switch on every answer anyway. ADR-0095: Groq only when
 * the server says so (it needs a server key). ADR-0191: the GPT live choices only when the server sends gptLive.
 */
import { describe, expect, it, vi } from 'vitest';
import { answerModelAccess, deepModelEnabled } from '@/core/session/modelAccess';

/**
 * A fetch that answers with one response.
 *
 * @param status The status.
 * @param body   The JSON body.
 * @returns The fake.
 */
function reply(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch;
}

describe('deepModelEnabled', () => {
  it('says what the server says', async () => {
    expect(await deepModelEnabled(reply(200, { deepModel: false }))).toBe(false);
    expect(await deepModelEnabled(reply(200, { deepModel: true }))).toBe(true);
  });

  it('says yes when it cannot tell', async () => {
    expect(await deepModelEnabled(reply(401, {}))).toBe(true);
    const failing = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await deepModelEnabled(failing)).toBe(true);
  });
});

describe('answerModelAccess (ADR-0095)', () => {
  it('says which models may be chosen', async () => {
    expect(await answerModelAccess(reply(200, { deepModel: true, groq: true }))).toEqual({
      smart: true,
      groq: true,
      moreModels: false,
      gemini: false,
      openai: false,
    });
    // An older server says nothing about Groq: it is not offered.
    expect(await answerModelAccess(reply(200, { deepModel: false }))).toEqual({
      smart: false,
      groq: false,
      moreModels: false,
      gemini: false,
      openai: false,
    });
  });

  it('offers Smart but not Groq when it cannot tell', async () => {
    expect(await answerModelAccess(reply(500, {}))).toEqual({
      smart: true,
      groq: false,
      moreModels: false,
      gemini: false,
      openai: false,
    });
  });

  it('says when this account is in the Gemini rollout; ADR-0163: an older server saying openai changes nothing', async () => {
    const body = { deepModel: true, groq: true, moreModels: true, gemini: true, openai: true };
    expect(await answerModelAccess(reply(200, body))).toEqual({
      smart: true,
      groq: true,
      moreModels: true,
      gemini: true,
      openai: false,
    });
  });

  it('ADR-0191: offers the GPT live choices only when the server sends gptLive', async () => {
    const body = { deepModel: true, groq: false, moreModels: true, gemini: false, gptLive: true };
    expect(await answerModelAccess(reply(200, body))).toMatchObject({ openai: true });
    expect(await answerModelAccess(reply(200, { ...body, gptLive: false }))).toMatchObject({
      openai: false,
    });
    // ADR-0192: an account outside the Gemini rollout gets gptLive too.
    expect(
      await answerModelAccess(reply(200, { deepModel: true, groq: false, gptLive: true })),
    ).toMatchObject({ openai: true, moreModels: false, gemini: false });
  });
});

describe('answerModelAccess: the open models (ADR-0204)', () => {
  it('keeps the ones this page knows, and says nothing when there are none', async () => {
    const some = await answerModelAccess(
      reply(200, { deepModel: true, openModels: ['kimi-k3.1-pro', 'a-newer-model'] }),
    );
    expect(some.openModels).toEqual(['kimi-k3.1-pro']);
    expect(await answerModelAccess(reply(200, { deepModel: true }))).not.toHaveProperty(
      'openModels',
    );
    expect(
      await answerModelAccess(reply(200, { deepModel: true, openModels: 'kimi-k3.1-pro' })),
    ).not.toHaveProperty('openModels');
  });
});
