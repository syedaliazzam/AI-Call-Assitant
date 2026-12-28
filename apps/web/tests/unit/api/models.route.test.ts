/**
 * Tests apps/web/app/api/models/route.ts (spec §6): it needs a signed-in user and reports the switch, and
 * (ADR-0095) whether Groq may be chosen. ADR-0099: an account in the Gemini rollout also hears that it is
 * (moreModels) and whether Gemini may be chosen; no Gemini switch is read for an account outside the rollout.
 * ADR-0163: nothing is said about OpenAI (the GPT models are retired). ADR-0191, ADR-0192: every account hears
 * whether the GPT live choices may be chosen (gptLive: the server has their key); Gemini stays rollout-only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Spy standing in for the session read of getCachedSession(). */
const getSessionMock = vi.hoisted(() => vi.fn());
/** Spy standing in for the switch. */
const deepModelMock = vi.hoisted(() => vi.fn(async () => true));
/** ADR-0095: spy standing in for Groq's availability. */
const groqMock = vi.hoisted(() => vi.fn(async () => false));
/** ADR-0099: the accounts in the rollout, and each provider's availability. */
const rollout = vi.hoisted(() => ({
  users: new Set<string>(),
  gemini: true,
  gptLive: true,
}));
/** ADR-0192: spy standing in for the GPT live choices' availability (the server's key; no account). */
const gptLiveMock = vi.hoisted(() => vi.fn(() => rollout.gptLive));
const providerMock = vi.hoisted(() => vi.fn(async (provider: 'gemini') => rollout[provider]));

vi.mock('@/server/auth', () => ({
  getCachedSession: async () => ({ session: await getSessionMock(), setCookies: [] }),
}));
vi.mock('@/server/modelAccess', () => ({
  getDeepModelEnabled: deepModelMock,
  getGroqEnabled: groqMock,
  getProviderEnabled: providerMock,
  getGptLiveEnabled: gptLiveMock,
  moreModelsFor: (userId: string) => rollout.users.has(userId),
  // ADR-0204: the open models, for one listed account.
  openModelsFor: (userId: string) => (userId === 'open-user' ? ['kimi-k3.1-pro'] : []),
}));

import { GET } from '../../../app/api/models/route';

/**
 * A request to the route.
 *
 * @returns The request.
 */
const request = () => new Request('https://kite.test/api/models');

beforeEach(() => {
  getSessionMock.mockReset();
  deepModelMock.mockClear();
  groqMock.mockClear();
  providerMock.mockClear();
  gptLiveMock.mockClear();
  rollout.users = new Set();
  rollout.gptLive = true;
});

describe('GET /api/models', () => {
  it('needs a signed-in user, and then reads nothing', async () => {
    getSessionMock.mockResolvedValue(null);
    expect((await GET(request())).status).toBe(401);
    expect(deepModelMock).not.toHaveBeenCalled();
  });

  it('reports the switch', async () => {
    getSessionMock.mockResolvedValue({ user: { id: 'u1' } });
    deepModelMock.mockResolvedValueOnce(false);
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ deepModel: false, groq: false, gptLive: true });
  });

  it('ADR-0204: names the open models only for an account that may choose some', async () => {
    getSessionMock.mockResolvedValue({ user: { id: 'open-user' } });
    expect((await (await GET(request())).json()).openModels).toEqual(['kimi-k3.1-pro']);
    getSessionMock.mockResolvedValue({ user: { id: 'u1' } });
    expect(await (await GET(request())).json()).not.toHaveProperty('openModels');
  });

  it('says when Groq may be chosen (ADR-0095)', async () => {
    getSessionMock.mockResolvedValue({ user: { id: 'u1' } });
    groqMock.mockResolvedValueOnce(true);
    expect(await (await GET(request())).json()).toEqual({
      deepModel: true,
      groq: true,
      gptLive: true,
    });
  });

  it('tells an account in the rollout which providers it may use (ADR-0099)', async () => {
    getSessionMock.mockResolvedValue({ user: { id: 'u1' } });
    rollout.users = new Set(['u1']);
    expect(await (await GET(request())).json()).toEqual({
      deepModel: true,
      groq: false,
      moreModels: true,
      gemini: true,
      gptLive: true,
    });
  });

  it('ADR-0191: says when the GPT live choices are off for an account in the rollout', async () => {
    getSessionMock.mockResolvedValue({ user: { id: 'u1' } });
    rollout.users = new Set(['u1']);
    rollout.gptLive = false;
    expect(await (await GET(request())).json()).toMatchObject({ moreModels: true, gptLive: false });
  });

  it('ADR-0192: offers an account outside the rollout the GPT live choices, and nothing about Gemini', async () => {
    getSessionMock.mockResolvedValue({ user: { id: 'u2' } });
    rollout.users = new Set(['u1']);
    const response = await GET(request());
    expect(await response.text()).toBe('{"deepModel":true,"groq":false,"gptLive":true}');
    // Gemini stays rollout-only: its switch is not even read.
    expect(providerMock).not.toHaveBeenCalled();
  });

  it('ADR-0192: without the key, offers the GPT live choices to nobody', async () => {
    rollout.gptLive = false;
    rollout.users = new Set(['u1']);
    for (const id of ['u1', 'u2']) {
      getSessionMock.mockResolvedValue({ user: { id } });
      expect(await (await GET(request())).json()).toMatchObject({ gptLive: false });
    }
  });
});
