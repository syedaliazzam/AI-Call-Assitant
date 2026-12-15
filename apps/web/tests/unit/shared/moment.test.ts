/**
 * Tests packages/shared/src/moment.ts (ADR-0193, ADR-0194: the moments, their card labels, the trailing machine
 * line's reading, the provisional type) and createMachineLineFilter() in packages/shared/src/answer-meta.ts (the
 * question-line filter generalised to named machine lines, streaming).
 */
import { describe, expect, it } from 'vitest';
import {
  createMachineLineFilter,
  isLiveMoment,
  isQuestionMoment,
  LIVE_MOMENTS,
  MOMENT_LABELS,
  provisionalType,
  questionLabel,
  readMetaLine,
} from '@kite/shared';

describe('moments', () => {
  it('has a label for every moment, and reads only known names', () => {
    for (const moment of LIVE_MOMENTS) expect(MOMENT_LABELS[moment]).not.toBe('');
    expect(isLiveMoment('invite')).toBe(true);
    expect(isLiveMoment('question?')).toBe(false);
    expect(isLiveMoment(undefined)).toBe(false);
  });

  it('labels the card "Question:" only for questions (and for v1 replies with no moment)', () => {
    expect(isQuestionMoment(undefined)).toBe(true);
    expect(isQuestionMoment('room')).toBe(true);
    expect(isQuestionMoment('statement')).toBe(false);
    expect(questionLabel('question')).toBe('Question:');
    expect(questionLabel('invite')).toBe('Responding to:');
  });

  it('gives a provisional type before the machine line arrives', () => {
    expect(provisionalType('calltalk')).toBe('smalltalk');
    expect(provisionalType('unclear')).toBe('unclear');
    expect(provisionalType('statement')).toBe('other');
    // 16 Dec 2026: garbled is final from the first label (the page drops the card and shows its notice).
    expect(provisionalType('garbled')).toBe('garbled');
  });
});

describe('readMetaLine', () => {
  it('reads TYPE, SOURCE and SUMMARY', () => {
    expect(readMetaLine('concept|general|How do token buckets work?')).toEqual({
      type: 'concept',
      source: 'general',
      summary: 'How do token buckets work?',
    });
  });

  it('defaults an unknown source to general and keeps the summary', () => {
    expect(readMetaLine('other|Status update on the build')).toMatchObject({
      source: 'general',
      summary: 'Status update on the build',
    });
  });
});

/**
 * Runs pieces through a machine-line filter.
 *
 * @param pieces The pieces.
 * @returns The shown text and the lines taken out.
 */
function run(pieces: readonly string[]): {
  text: string;
  lines: { name: string; value: string }[];
} {
  const filter = createMachineLineFilter(['meta', 'question']);
  let text = '';
  const lines: { name: string; value: string }[] = [];
  for (const piece of pieces) {
    const out = filter.push(piece);
    text += out.text;
    lines.push(...out.lines);
  }
  const end = filter.end();
  return { text: text + end.text, lines: [...lines, ...end.lines] };
}

describe('createMachineLineFilter', () => {
  it('takes a trailing meta line out, split across pieces', () => {
    expect(run(['Agreed.\n[[me', 'ta|other|general|Plan]]'])).toEqual({
      text: 'Agreed.\n',
      lines: [{ name: 'meta', value: 'other|general|Plan' }],
    });
  });

  it('takes several named lines out and leaves other brackets', () => {
    const result = run(['Use a[0].\n[[question|Why?]]\n[[meta|concept|general|Why?]]']);
    expect(result.lines.map((line) => line.name)).toEqual(['question', 'meta']);
    expect(result.text).toContain('a[0]');
    expect(result.text).not.toContain('[[');
  });

  it('drops a machine line that never closes', () => {
    expect(run(['Fine.\n[[meta|other|gen']).text).toBe('Fine.\n');
  });
});
