/**
 * Tests src/core/transcript/practice.ts (ADR-0175): a call stays practice while the other side's finished lines hold
 * only a few stray words; unfinished lines and the user's own lines never end it; a real other side does.
 */
import { describe, expect, it } from 'vitest';
import { heardOnlyUser, PRACTICE_THEM_WORDS } from '@/core/transcript/practice';

/**
 * A line.
 *
 * @param speaker Who spoke.
 * @param text    Its words.
 * @param final   Whether it is finished.
 * @returns The line.
 */
const line = (speaker: 'you' | 'them', text: string, final = true) => ({ speaker, text, final });

describe('heardOnlyUser', () => {
  it('is true with only the user', () => {
    expect(heardOnlyUser([])).toBe(true);
    expect(heardOnlyUser([line('you', 'Act as the client and ask me about pricing please')])).toBe(
      true,
    );
  });

  it('stays true with a few stray words on their channel, or words still unfinished', () => {
    expect(heardOnlyUser([line('them', 'you'), line('them', 'the')])).toBe(true);
    expect(heardOnlyUser([line('them', 'well I think we could start next month', false)])).toBe(
      true,
    );
  });

  it(`is false once their finished lines hold ${PRACTICE_THEM_WORDS} words`, () => {
    expect(heardOnlyUser([line('them', 'Hi, how are you')])).toBe(false);
    expect(heardOnlyUser([line('them', 'Hi there'), line('them', 'can you hear')])).toBe(false);
  });
});
