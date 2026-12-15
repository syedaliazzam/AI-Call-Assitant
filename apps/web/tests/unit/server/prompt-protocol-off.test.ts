/**
 * Tests buildPrompt() in apps/web/src/server/prompt.ts with KITE_LIVE_PROTOCOL off (ADR-0193): every fixed live
 * request of fixtures/protocol-prompts.ts must give exactly the prompt main gave at c1a5ba7 (SHA-256 of the whole
 * built prompt), with and without the page's new voice-split window (press.recentByVoice), which only protocol v2
 * reads. Also checks that protocol v2 does change the prompt (so the hashes guard something) and that the previous
 * rules never take v2.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AnswerRequest } from '@kite/shared';
import { buildPrompt } from '@/server/prompt';
import { DEFAULT_LIVE_PROMPT } from '@/server/prompts/defaults';
import {
  FIXTURE_TODAY,
  GOLDEN_HASHES,
  PROMPT_FIXTURES,
  RECENT_BY_VOICE,
} from './fixtures/protocol-prompts';

/**
 * The SHA-256 of a request's whole built prompt (system blocks and messages, cache marks included).
 *
 * @param request The request.
 * @param options buildPrompt()'s options (today's date is always the fixture's).
 * @returns The hex digest.
 */
function promptHash(
  request: AnswerRequest,
  options: Parameters<typeof buildPrompt>[2] = {},
): string {
  const built = buildPrompt(request, DEFAULT_LIVE_PROMPT, { ...options, today: FIXTURE_TODAY });
  return createHash('sha256').update(JSON.stringify(built)).digest('hex');
}

/**
 * The request as today's page sends it: a press also carries press.recentByVoice.
 *
 * @param request The fixture's request.
 * @returns The request with the voice-split window added to its press (unchanged without a press).
 */
function withVoiceWindow(request: AnswerRequest): AnswerRequest {
  return request.press
    ? { ...request, press: { ...request.press, recentByVoice: RECENT_BY_VOICE } }
    : request;
}

describe('buildPrompt with the protocol flag off', () => {
  it('has a recorded hash for every fixture', () => {
    expect(PROMPT_FIXTURES.map((fixture) => fixture.name).sort()).toEqual(
      Object.keys(GOLDEN_HASHES).sort(),
    );
  });

  for (const fixture of PROMPT_FIXTURES) {
    it(`${fixture.name}: the same bytes as main at c1a5ba7`, () => {
      expect(promptHash(fixture.request)).toBe(GOLDEN_HASHES[fixture.name]);
    });

    it(`${fixture.name}: the same bytes when the page also sends press.recentByVoice`, () => {
      expect(promptHash(withVoiceWindow(fixture.request))).toBe(GOLDEN_HASHES[fixture.name]);
    });
  }

  it('changes the prompt when protocol v2 is on (the hashes guard a real difference)', () => {
    const press = PROMPT_FIXTURES.find((fixture) => fixture.name === 'press-blank-window')!;
    expect(
      promptHash(withVoiceWindow(press.request), {
        protocol: { target: 'call', moment: 'statement' },
      }),
    ).not.toBe(GOLDEN_HASHES['press-blank-window']);
  });

  it('keeps the previous rules on v1 even when a plan is given', () => {
    const previous = PROMPT_FIXTURES.find((fixture) => fixture.name === 'press-previous-rules')!;
    expect(promptHash(previous.request, { protocol: { target: 'call', moment: 'question' } })).toBe(
      GOLDEN_HASHES['press-previous-rules'],
    );
  });
});
