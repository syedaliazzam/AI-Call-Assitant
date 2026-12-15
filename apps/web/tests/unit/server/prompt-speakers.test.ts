/**
 * Tests the live prompt with and without speaker labels in the press window (KITE_LIVE_SPEAKERS, 15 Dec 2026):
 * apps/web/src/server/prompt.ts (rulesBlock(), recentLines(), buildPrompt() with options.speakers) and
 * apps/web/src/server/prompts/speakers.ts. With the flag off (the option absent or false), every fixture's whole
 * prompt (tests/unit/server/fixtures/speaker-prompts.ts: presses, chat, a warm-up, screenshots, under three global
 * prompts) hashes exactly as it did on main before the change, even when the page also sends press.recentByVoice.
 * With the flag on: the contract gains the speaker rules, the interview example is gone everywhere, a press's
 * window is the one split by voice with each person labelled, and the tail says whose lines are whose.
 * All words are invented.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildPrompt,
  RECENT_INSTRUCTION,
  RECENT_INSTRUCTION_SPEAKERS,
  rulesBlock,
} from '@/server/prompt';
import { DEFAULT_LIVE_PROMPT } from '@/server/prompts/defaults';
import {
  INTERVIEW_EXAMPLE,
  NEUTRAL_EXAMPLE,
  SPEAKER_RULES,
  SPEAKER_TAIL_RULE,
  withNeutralExample,
} from '@/server/prompts/speakers';
import { FIXTURE_TODAY, GLOBAL_PROMPTS, SPEAKER_FIXTURES } from './fixtures/speaker-prompts';

/** SHA-256 of JSON.stringify(buildPrompt(fixture, globalPrompt, { today: FIXTURE_TODAY })) on main @ e87ee7d (before KITE_LIVE_SPEAKERS). */
const GOLDEN: Record<string, string> = {
  'press-voices/default': '5111e99e977f29f4351a82210ba1e8265c861eebb6a8332043771279b8bec5de',
  'press-voices/none': '1df1d888ec057ecf6f389acf38466dbf39adf466535c2ac493806024f985a078',
  'press-voices/company': 'fdf8e7966e4ec3dd2465ff1d235b4f8efb1c74afb1066fce9817332c9ac5442a',
  'press-voices-by-voice/default':
    'cda8f484cf10138fabf06984fc845037669c9d971635a265390e08eda04815c5',
  'press-voices-by-voice/none': 'ae22d10043224611aa24ba63eff6efa4445c16ef1cbf31bd704b54209bb13ac9',
  'press-voices-by-voice/company':
    '80d524e167344c5d5d3f354cf518fa5a0a1592aed16d48439f501694234ab250',
  'press-one-voice/default': 'a514960cd64e02bcc370f3b803e73b998bffb7828fd4b5735aa7b1941565165e',
  'press-one-voice/none': 'dc559d15c9d9361a14f2c7adf346ba2235e995a9fdd2860527672f8a87fa1314',
  'press-one-voice/company': 'c3dedeb9cd35007558b43579096f500d59626bf21416d8d5dfe8d33ebb482910',
  'press-interview/default': '6c14ac0eeedda17715fec9fd6f5ed9a939c299d97714810e8cb38471f30ff119',
  'press-interview/none': 'e3e0e5ba7670b931ffdb097af123a5f9d5e30d5f0fce9fb9e1fe081b7700d0bd',
  'press-interview/company': '8dfe7e520ea3ca53c951d844b2f80a418adec64704249b475d8846d638016615',
  'press-also-asked/default': 'b49471ca478444cfa17caa3c26073a4a75cffcc4f4dea48625c60f1309b371ed',
  'press-also-asked/none': '69736f5be0374dce07e3d31abab30aaab89829722110aa788ad7b54d630cc501',
  'press-also-asked/company': '3756e7f273c298dbb63c46223ec964ec0ffade7d7859d1bb35d0aa30b888efa4',
  'press-memory/default': '0b5f99ff4aec93e16ec4aa627fc2c0d9a8d9f5026427a3bb162094be35f83eed',
  'press-memory/none': 'd48b54abe8a13fff2b1a644913d3f1c06d557eee9456d3c69e3fded4fc837656',
  'press-memory/company': 'def4fea6c70848a52a9b5825ffb40511749226d0c6ed10e167ae238abf4155f0',
  'answer-no-window/default': '1cf3024b0d304379613168d0b5cf2fef7dd5dc61c1551b237d71555d7b6d138b',
  'answer-no-window/none': '3f00421d3e710de9f20c34fec87721b85d9b5bcceb3416cf474d877c0cef7aa6',
  'answer-no-window/company': 'db99a3843017a56472de1da920d7705e416a98c2803d2609b445da40fdf489cb',
  'chat-typed-must-reply/default':
    '7f2524f1df60b5c62fe8b3bb26e77a3eb5d2d28b81158a358c801b14626dce96',
  'chat-typed-must-reply/none': '016e993a8f4ad3c95f888c264195ca7e59b937750f12e6236645c19a441ebd11',
  'chat-typed-must-reply/company':
    'f3c2d5c2f913899ff44785d10ac868f5ecb7a2e78c0686da2ecb7017f1625194',
  'chat-spoken/default': '3b9454ae287a2d69097b659dc5e87d2d137a8509c41c7ef1dd3767541c0f2a89',
  'chat-spoken/none': 'f0345debc79818cf3a4f98801801f67ae0712a7f26267841879ccc61a9cc6dd1',
  'chat-spoken/company': 'a972d441eb2220ef61902563218cf2ab9ab1f55ef00563155977ccb9071138a6',
  'warm/default': '40ca85cf31f71d003829713f7700864ab6a6a832f27cb9031f12d695d9f32b3f',
  'warm/none': '8c4fc1e2db2d08eb130ee9eed1abe0c45fd019b1db5cc418bbd2db6945334154',
  'warm/company': '0a861c91162b06d6a893b7255754405c60d5df7ca8233ec03db72df2c835af29',
  'screenshot/default': 'b0945aea1254df7df5285bd92b6ff41b05d59ff2e284dbdd8c5406ba4dd3b2e5',
  'screenshot/none': 'b742023ec669726afff39a4339724763ca01244c1c5940a7aeed4580f752a091',
  'screenshot/company': 'b5602fd317a5e89677db3feb09afeb1ad669733c094e444cd5f13841db09445f',
  'screen-only/default': 'edca107567914f698f873494cf5c04f425fe0c5c31da1004e78624c8de8ca17c',
  'screen-only/none': '280b2d6f08313bf8468038ed3718e46fc84d0a9e88d795d2f6ba180c5f853e59',
  'screen-only/company': 'd63230666f257d1ba0a572986ffd4c475f5ea48d082933bb640752046f6b8839',
};

/**
 * The SHA-256 of a built prompt, as GOLDEN was made.
 *
 * @param prompt The built prompt.
 * @returns Its hash.
 */
function hashOf(prompt: unknown): string {
  return createHash('sha256').update(JSON.stringify(prompt)).digest('hex');
}

/**
 * The whole prompt as one text (system blocks, then the user turn's text blocks).
 *
 * @param prompt The built prompt.
 * @returns The text.
 */
function textOf(prompt: ReturnType<typeof buildPrompt>): string {
  const content = prompt.messages[0]!.content as { type: string; text?: string }[];
  return [
    ...prompt.system.map((block) => block.text),
    ...content.map((block) => block.text ?? ''),
  ].join('\n');
}

describe('KITE_LIVE_SPEAKERS off: the prompts keep their bytes', () => {
  it('has a recorded hash for every fixture under every global prompt', () => {
    expect(Object.keys(GOLDEN).sort()).toEqual(
      Object.keys(SPEAKER_FIXTURES)
        .flatMap((name) => Object.keys(GLOBAL_PROMPTS).map((global) => `${name}/${global}`))
        .sort(),
    );
  });

  for (const [name, request] of Object.entries(SPEAKER_FIXTURES)) {
    for (const [global, globalPrompt] of Object.entries(GLOBAL_PROMPTS)) {
      it(`${name} under the ${global} global prompt`, () => {
        const expected = GOLDEN[`${name}/${global}`];
        expect(hashOf(buildPrompt(request, globalPrompt, { today: FIXTURE_TODAY }))).toBe(expected);
        expect(
          hashOf(buildPrompt(request, globalPrompt, { today: FIXTURE_TODAY, speakers: false })),
        ).toBe(expected);
      });
    }
  }

  it('reads the same rules block as before', () => {
    expect(rulesBlock(DEFAULT_LIVE_PROMPT)).toBe(
      rulesBlock(DEFAULT_LIVE_PROMPT, 'current', [], false),
    );
    expect(rulesBlock(DEFAULT_LIVE_PROMPT)).toContain(INTERVIEW_EXAMPLE);
  });
});

describe('KITE_LIVE_SPEAKERS on', () => {
  const on = (name: string, globalPrompt = DEFAULT_LIVE_PROMPT) =>
    buildPrompt(SPEAKER_FIXTURES[name]!, globalPrompt, { today: FIXTURE_TODAY, speakers: true });

  it('adds the speaker rules and drops the interview example from the rules block and the tail', () => {
    for (const name of Object.keys(SPEAKER_FIXTURES)) {
      const text = textOf(on(name));
      expect(text, name).not.toContain(INTERVIEW_EXAMPLE);
      expect(on(name).system[0]!.text, name).toContain(SPEAKER_RULES);
    }
    expect(textOf(on('press-one-voice'))).toContain(NEUTRAL_EXAMPLE);
    // An admin's prompt keeps its own words; only the example changes.
    const company = textOf(on('press-voices', GLOBAL_PROMPTS.company));
    expect(company).toContain('Always say "we" for the team.');
  });

  it('keeps the warm-up and the answers on one rules block', () => {
    expect(on('warm').system[0]!.text).toBe(on('press-interview').system[0]!.text);
    expect(on('warm').system[0]!.text).toBe(rulesBlock(DEFAULT_LIVE_PROMPT, 'current', [], true));
  });

  it('reads the window split by voice, labelled, with the tail rule', () => {
    const text = textOf(on('press-voices-by-voice'));
    expect(text).toContain('Them (Speaker 3): Sure. Sign-in is still being built');
    expect(text).toContain('Them (Speaker 1): Dev, do you want to start?');
    expect(text).not.toContain('Dev, do you want to start? Sure.');
    expect(text).toContain(RECENT_INSTRUCTION_SPEAKERS);
    expect(RECENT_INSTRUCTION_SPEAKERS).toContain(SPEAKER_TAIL_RULE);
    expect(RECENT_INSTRUCTION_SPEAKERS).toBe(
      `${withNeutralExample(RECENT_INSTRUCTION)} ${SPEAKER_TAIL_RULE}`,
    );
  });

  it('reads press.recent when the page sent no split window (one voice)', () => {
    const text = textOf(on('press-one-voice'));
    expect(text).toContain('Hi, can you hear me?');
    expect(text).toContain(RECENT_INSTRUCTION_SPEAKERS);
  });

  it('keeps the rollback rules (v-previous) as they are', () => {
    expect(rulesBlock(DEFAULT_LIVE_PROMPT, 'previous', [], true)).toBe(
      rulesBlock(DEFAULT_LIVE_PROMPT, 'previous', [], false),
    );
  });
});
