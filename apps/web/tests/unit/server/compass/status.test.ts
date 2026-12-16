/**
 * Tests apps/web/src/server/compass/status.ts (ADR-0187): parseStatusLine() accepts only the exact status line
 * (valid, malformed, unknown values), and StatusStripper removes the line from a streamed reply however the pieces
 * split it, holds back nothing that is ordinary text for long, drops a line that never closed, and keeps the last
 * status. Also that the fixed suffix names every level and the status-only question. ADR-0196: a cut reply drops a
 * held start of the line ("[[", "[[sta") and the blank line before it; an uncut reply keeps its text. Invented
 * content only.
 */
import { describe, expect, it } from 'vitest';
import { COMPASS_STATUS_LEVELS, COMPASS_STATUS_QUESTION } from '@kite/shared';
import { parseStatusLine, STATUS_SUFFIX, StatusStripper } from '@/server/compass/status';

/**
 * Runs pieces through a stripper.
 *
 * @param pieces The streamed pieces.
 * @returns The shown text, the status, and what each push gave.
 */
function strip(pieces: readonly string[]) {
  const stripper = new StatusStripper();
  const shown = pieces.map((piece) => stripper.push(piece));
  shown.push(stripper.end());
  return { text: shown.join(''), status: stripper.status, shown };
}

/** A whole, valid line. */
const LINE = '[[status: attention; confidence: low; reason: Budget not discussed yet]]';

describe('parseStatusLine', () => {
  it('reads a valid line, any case, with spaces', () => {
    expect(parseStatusLine(LINE)).toEqual({
      level: 'attention',
      confidence: 'low',
      reason: 'Budget not discussed yet',
    });
    expect(
      parseStatusLine('[[Status:ON-TRACK ;Confidence: HIGH; reason:  Pilot agreed  ]]'),
    ).toEqual({ level: 'on-track', confidence: 'high', reason: 'Pilot agreed' });
  });

  it('gives null for a malformed line or an unknown value (never a guess)', () => {
    for (const line of [
      '[[status: great; confidence: high; reason: x]]',
      '[[status: on-track; confidence: medium; reason: x]]',
      '[[status: on-track; reason: x]]',
      '[[status: on-track; confidence: high; reason: ]]',
      '[[status: 80%; confidence: high; reason: x]]',
      '[status: on-track; confidence: high; reason: x]',
      'status: on-track',
      '',
    ]) {
      expect(parseStatusLine(line)).toBeNull();
    }
  });

  it('cuts a long reason to 90 characters', () => {
    const status = parseStatusLine(
      `[[status: off-track; confidence: high; reason: ${'word '.repeat(40)}]]`,
    );
    expect(status!.reason.length).toBeLessThanOrEqual(90);
  });
});

describe('StatusStripper', () => {
  it('removes the line and the line break before it, in one piece', () => {
    expect(strip([`Ask about the budget.\n${LINE}`])).toMatchObject({
      text: 'Ask about the budget.',
      status: { level: 'attention' },
    });
  });

  it('removes the line however the pieces split it (every split point)', () => {
    const whole = `Ask who decides.\n\n${LINE}\n`;
    for (let at = 1; at < whole.length; at += 1) {
      const result = strip([whole.slice(0, at), whole.slice(at)]);
      expect(result.text).toBe('Ask who decides.');
      expect(result.status).toEqual(parseStatusLine(LINE));
    }
    // One character at a time: nothing of the line is ever shown.
    const single = strip([...whole]);
    expect(single.text).toBe('Ask who decides.');
    expect(single.shown.join('')).not.toContain('[');
  });

  it('streams ordinary text at once, holding back only what could start the line', () => {
    const stripper = new StatusStripper();
    expect(stripper.push('Two points: ')).toBe('Two points:');
    expect(stripper.push('budget and timing [')).toBe(' budget and timing');
    expect(stripper.push('1] noted.')).toBe(' [1] noted.');
    expect(stripper.end()).toBe('');
    expect(stripper.status).toBeNull();
  });

  it('gives no status when the line is missing, malformed or never closed', () => {
    expect(strip(['Just text.'])).toEqual({
      text: 'Just text.',
      status: null,
      shown: expect.any(Array),
    });
    const bad = strip(['Text.\n[[status: great; confidence: high; reason: x]]']);
    expect(bad).toMatchObject({ text: 'Text.', status: null });
    // A reply cut at its token limit inside the line: the half line is dropped, never shown.
    const cut = strip(['Text.\n[[status: on-tr']);
    expect(cut).toMatchObject({ text: 'Text.', status: null });
  });

  it('shows a "[[status" that never closes within the line limit as ordinary text', () => {
    const long = `[[status ${'x'.repeat(500)}`;
    const result = strip(['See ', long, ' end.']);
    expect(result.text).toContain('[[status');
    expect(result.text).toContain('end.');
    expect(result.status).toBeNull();
  });

  it('keeps the last status when there are several, and a status-only reply has no text', () => {
    const two = strip([`A.\n[[status: on-track; confidence: high; reason: One]]\nB.\n${LINE}`]);
    expect(two.text).toBe('A.\nB.');
    expect(two.status).toMatchObject({ level: 'attention' });
    expect(strip([LINE])).toMatchObject({ text: '', status: { level: 'attention' } });
  });

  it('ADR-0196: a reply cut at its limit never shows the start of a status line', () => {
    for (const tail of ['[[', '[[sta', '[']) {
      const stripper = new StatusStripper();
      const shown = stripper.push(`Ask about the budget.\n\n${tail}`) + stripper.end(true);
      expect(shown).toBe('Ask about the budget.');
      expect(stripper.status).toBeNull();
    }
    const whole = new StatusStripper();
    expect(
      whole.push(`Ask.
${LINE}`) + whole.end(true),
    ).toBe('Ask.');
    expect(whole.status).toMatchObject({ level: 'attention' });
    // Not cut: the end is ordinary text and is shown.
    const uncut = new StatusStripper();
    expect(uncut.push('Use the [[') + uncut.end()).toBe('Use the [[');
  });
});

describe('STATUS_SUFFIX', () => {
  it('names the exact line form, every level and the status-only question', () => {
    expect(STATUS_SUFFIX).toContain('[[status: LEVEL; confidence: CONFIDENCE; reason: REASON]]');
    for (const level of COMPASS_STATUS_LEVELS) expect(STATUS_SUFFIX).toContain(level);
    expect(STATUS_SUFFIX).toContain(`"${COMPASS_STATUS_QUESTION}"`);
    expect(STATUS_SUFFIX).not.toMatch(/percent|%/i);
  });
});
