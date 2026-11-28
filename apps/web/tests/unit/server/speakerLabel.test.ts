/**
 * Tests for the speaker label Claude reads (apps/web/src/server/prompt.ts speakerLabel(), lineText through
 * buildPrompt; ADR-0138) and the validation of CallLine.who (apps/web/src/server/validate.ts): "Them (Simon)"
 * for a line with who, "Them" (or the call's name for them) without, tags escaped, and who refused when
 * empty or too long. All words are invented.
 */
import { MAX_WHO_CHARS, type AnswerRequest } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import { buildPrompt, speakerLabel } from '@/server/prompt';
import { parseAnswerRequest } from '@/server/validate';

/** An invented request with one line of a named voice in the tail. */
const REQUEST: AnswerRequest = {
  mode: 'answer',
  session: {
    type: 'regular',
    company: 'Northwind Freight (invented)',
    role: '',
    description: '',
    instructions: '',
    keyTerms: [],
    style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
    documents: [],
  },
  tail: [{ speaker: 'them', text: 'Which depots joined?', at: 61, who: 'Simon' }],
  question: 'Which depots joined?',
};

describe('speakerLabel (ADR-0138)', () => {
  it('reads "Them (who)" for a named voice, and as before without', () => {
    expect(speakerLabel({ speaker: 'them', who: 'Simon' }, 'Them')).toBe('Them (Simon)');
    expect(speakerLabel({ speaker: 'them' }, 'Dana')).toBe('Dana');
    expect(speakerLabel({ speaker: 'you', who: 'ignored' }, 'Them')).toBe('You');
    expect(speakerLabel({ speaker: 'them', who: '<b>x</b>' }, 'Them')).not.toContain('<b>');
  });

  it('is what the prompt shows for the line', () => {
    const content = buildPrompt(REQUEST).messages[0]!.content as { text?: string }[];
    expect(content.at(-1)!.text).toContain('[01:01] Them (Simon): Which depots joined?');
  });

  it('accepts who on a line, and refuses an empty or too long one', () => {
    expect(parseAnswerRequest(REQUEST).ok).toBe(true);
    const withWho = (who: string): AnswerRequest => ({
      ...REQUEST,
      tail: [{ speaker: 'them', text: 'Which depots joined?', at: 61, who }],
    });
    expect(parseAnswerRequest(withWho(' ')).ok).toBe(false);
    expect(parseAnswerRequest(withWho('x'.repeat(MAX_WHO_CHARS + 1))).ok).toBe(false);
  });
});
