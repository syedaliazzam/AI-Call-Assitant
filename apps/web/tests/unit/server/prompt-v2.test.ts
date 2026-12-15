/**
 * Tests protocol v2's prompt (ADR-0193, ADR-0194): src/server/prompts/v2.ts and buildPrompt() in
 * src/server/prompt.ts with a plan. Checks the v2 contract and global prompt in the cached rules (no line counts, no
 * example taken from a call), the voice-labelled window and the moment's rule in the uncached tail, the lengths
 * (and the next length up for an explanation), the interview statement rule, the reader line and the must-reply line.
 */
import { describe, expect, it } from 'vitest';
import type { AnswerRequest, SessionContext } from '@kite/shared';
import { buildPrompt, pressLinesV2 } from '@/server/prompt';
import { LIVE_CONTRACT } from '@/server/prompts/contract';
import { DEFAULT_LIVE_PROMPT } from '@/server/prompts/defaults';
import {
  CALL_RULES_V2,
  depthLines,
  GARBLED_END_REMINDER_V2,
  GARBLED_ESCAPE,
  GLOBAL_PROMPT_CHANGES,
  globalPromptV2,
  LENGTH_MEANINGS_V2,
  LIVE_CONTRACT_V2,
  liveEndReminderV2,
  momentLines,
  MUST_REPLY_LINE_V2,
  readerLine,
  RECENT_INSTRUCTION_V2,
  SPEAKERS_LINE,
} from '@/server/prompts/v2';
import type { ProtocolPlan } from '@/server/prompts/experience';

/** A blank session (invented). */
const BLANK: SessionContext = {
  type: 'regular',
  company: '',
  role: '',
  description: '',
  instructions: '',
  keyTerms: [],
  style: { format: 'headline+bullets', length: 'medium', tone: 'simple' },
  documents: [],
};

/** An interview session (invented). */
const INTERVIEW: SessionContext = { ...BLANK, type: 'interview', role: 'Backend engineer' };

/** A meeting press with two voices (invented). */
const PRESS: AnswerRequest = {
  mode: 'answer',
  session: BLANK,
  question: 'I will look into the blockers today.',
  press: {
    speaking: false,
    recent: [
      {
        speaker: 'them',
        at: 60,
        text: 'Dev, do you want to start? Sure. I will look into the blockers today.',
      },
    ],
    recentByVoice: [
      { speaker: 'them', at: 60, who: 'Voice 1', text: 'Dev, do you want to start?' },
      {
        speaker: 'them',
        at: 62,
        who: 'Voice 3',
        text: 'Sure. I will look into the blockers today.',
      },
    ],
  },
};

/**
 * The built prompt's cached system text and its tail (the last block of the last message).
 *
 * @param request The request.
 * @param plan    The plan (protocol v2).
 * @returns Both texts.
 */
function parts(request: AnswerRequest, plan: ProtocolPlan): { system: string; tail: string } {
  const built = buildPrompt(request, DEFAULT_LIVE_PROMPT, { protocol: plan });
  const system =
    typeof built.system === 'string'
      ? built.system
      : built.system.map((block) => block.text).join('\n');
  const last = built.messages.at(-1)!.content;
  const tail = typeof last === 'string' ? last : ((last.at(-1) as { text?: string }).text ?? '');
  return { system, tail };
}

describe('the v2 rules (cached)', () => {
  it('sends the v2 contract instead of v1’s, and v2’s global prompt', () => {
    const { system } = parts(PRESS, { target: 'call', moment: 'statement' });
    expect(system).toContain(LIVE_CONTRACT_V2);
    expect(system).not.toContain(LIVE_CONTRACT);
    expect(system).toContain(globalPromptV2(DEFAULT_LIVE_PROMPT));
  });

  it('changes every listed part of the default global prompt, each found exactly once', () => {
    for (const [from] of GLOBAL_PROMPT_CHANGES) {
      expect(DEFAULT_LIVE_PROMPT.split(from)).toHaveLength(2);
      expect(globalPromptV2(DEFAULT_LIVE_PROMPT)).not.toContain(from);
    }
  });

  it('has no line counts in the contract and no example taken from a call anywhere', () => {
    expect(LIVE_CONTRACT_V2).not.toMatch(/\b\d+ to \d+ (?:short )?lines\b/);
    const { system, tail } = parts(PRESS, { target: 'call', moment: 'smalltalk' });
    expect(`${system}\n${tail}`).not.toContain('Can you hear me');
    expect(`${system}\n${tail}`).not.toContain('Tell me about yourself');
  });

  it('asks for one trailing machine line', () => {
    expect(LIVE_CONTRACT_V2).toContain('[[meta|TYPE|SOURCE|SUMMARY]]');
    expect(LIVE_CONTRACT_V2).toContain('The reply begins with the answer');
  });
});

describe('the v2 tail of a press (uncached)', () => {
  it('sends the voice-labelled window, the speakers line, the instruction and the moment', () => {
    const { system, tail } = parts(PRESS, { target: 'call', moment: 'statement' });
    expect(tail).toContain('Voice 3');
    expect(tail).toContain(SPEAKERS_LINE);
    expect(tail).toContain(RECENT_INSTRUCTION_V2);
    expect(tail).toContain('The moment to answer now: a statement');
    expect(tail).toContain(CALL_RULES_V2);
    expect(tail).toContain(readerLine('call'));
    // The moment is never in the cached rules.
    expect(system).not.toContain('The moment to answer now');
  });

  it('reads press.recentByVoice first and press.recent otherwise', () => {
    expect(pressLinesV2(PRESS).map((line) => line.who)).toEqual(['Voice 1', 'Voice 3']);
    const { recentByVoice: _dropped, ...press } = PRESS.press!;
    expect(pressLinesV2({ ...PRESS, press })).toHaveLength(1);
  });

  it('gives an interview statement the light rule, with no forced risk', () => {
    const meeting = momentLines('statement', BLANK).join('\n');
    const interview = momentLines('statement', INTERVIEW).join('\n');
    expect(meeting).toContain('one risk');
    expect(interview).not.toContain('risk');
  });

  it('gives a garbled moment production’s rule (no guess, no answer) and none of the reply rules', () => {
    const lines = momentLines('garbled', BLANK);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('write only the machine line, with TYPE garbled');
    expect(lines[0]).not.toContain('say what you know');
    expect(lines.join('\n')).not.toContain(CALL_RULES_V2);
    expect(liveEndReminderV2(BLANK, false, 'garbled')).toBe(GARBLED_END_REMINDER_V2);
    // A reply that must have words keeps the usual reminder; other moments are unchanged.
    expect(liveEndReminderV2(BLANK, true, 'garbled')).toBe(liveEndReminderV2(BLANK, true));
    expect(liveEndReminderV2(BLANK, false, 'statement')).toBe(liveEndReminderV2(BLANK));
  });

  it('gives a key press’s question production’s garbled escape, in its rule and its reminder', () => {
    expect(momentLines('question', BLANK)[0]).toContain(GARBLED_ESCAPE);
    expect(liveEndReminderV2(BLANK, false, 'question')).toContain(
      'For words that make no sense at all, even allowing for misheard words, write only the machine line, with TYPE garbled.',
    );
    // Typed questions and screenshots (no moment passed) and a must-reply get no such clause.
    expect(liveEndReminderV2(BLANK)).not.toContain('make no sense');
    expect(liveEndReminderV2(BLANK, true, 'question')).not.toContain('make no sense');
    expect(momentLines('statement', BLANK).join('\n')).not.toContain(GARBLED_ESCAPE);
  });

  it('keeps the unclear rule (a half-heard name stays a guess)', () => {
    expect(momentLines('unclear', BLANK)[0]).toContain(
      'Name the term only when you are sure of it; otherwise say what you know about the idea and that the exact name escapes you. Never ask them to explain.',
    );
  });

  it('never lets an invitation become an offer to answer questions', () => {
    expect(momentLines('invite', BLANK).join('\n')).toContain(
      'Never offer to answer their questions',
    );
  });
});

describe('length (ADR-0194)', () => {
  it('states each length with its most lines, detailed in words', () => {
    expect(LENGTH_MEANINGS_V2.short).toContain('at most 3 lines');
    expect(LENGTH_MEANINGS_V2.medium).toContain('at most 4 lines');
    expect(LENGTH_MEANINGS_V2.detailed).toContain('150 to 220 words');
    expect(LENGTH_MEANINGS_V2.detailed).toContain('at most 6 lines');
  });

  it('offers the next length up for a question or the room only, never past detailed', () => {
    expect(depthLines('question', BLANK).join('')).toContain('next length up: detailed');
    expect(
      depthLines('room', { ...BLANK, style: { ...BLANK.style, length: 'short' } }).join(''),
    ).toContain('next length up: medium');
    expect(depthLines('statement', BLANK)).toEqual([]);
    expect(
      depthLines('question', { ...BLANK, style: { ...BLANK.style, length: 'detailed' } }),
    ).toEqual([]);
  });

  it('puts the user’s length meaning in the session block', () => {
    const detailed = { ...BLANK, style: { ...BLANK.style, length: 'detailed' as const } };
    const { system, tail } = parts(
      { ...PRESS, session: detailed },
      { target: 'call', moment: 'question' },
    );
    expect(`${system}\n${tail}`).toContain(LENGTH_MEANINGS_V2.detailed);
  });
});

describe('typed questions in v2', () => {
  it('states a private reader and the must-reply line', () => {
    const { tail } = parts(
      { mode: 'chat', session: BLANK, question: 'What is 12 × 12?', mustReply: true },
      { target: 'kite', moment: 'question' },
    );
    expect(tail).toContain(readerLine('kite'));
    expect(tail).toContain(MUST_REPLY_LINE_V2);
  });
});
