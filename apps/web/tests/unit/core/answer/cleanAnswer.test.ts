/**
 * Tests for apps/web/src/core/answer/cleanAnswer.ts (ADR-0156, ADR-0158): Tip lines are taken out of a live
 * answer, while it streams and when it ends, without flashing on screen; promise sentences (sending something
 * after the call, getting back to them, a follow-up) are taken out of recorded sample outputs, while approach
 * answers and documented facts are kept; a session whose own instructions speak of follow-ups keeps them; and a
 * card never ends up empty because of the guard. All sample outputs are invented.
 */
import { describe, expect, it } from 'vitest';
import {
  cleanLiveAnswer,
  isPromise,
  isTipLine,
  promiseSentences,
  promisesAllowed,
  stripPromises,
  stripTipLines,
} from '@/core/answer/cleanAnswer';

describe('Tip lines (ADR-0156)', () => {
  it('knows a Tip line in its usual forms, and not a line that only starts with the word', () => {
    for (const line of [
      'Tip: say the number.',
      '- Tip: pause here.',
      '**Tip:** smile.',
      'Pro tip: be brief.',
      'Tips - keep it short.',
    ]) {
      expect(isTipLine(line)).toBe(true);
    }
    for (const line of [
      'Tipping points matter.',
      'Tips for scaling: shard early.',
      'Time is short.',
    ]) {
      expect(isTipLine(line)).toBe(false);
    }
  });

  it('takes Tip lines out of a finished answer', () => {
    expect(
      stripTipLines(
        'We ship weekly.\n- Releases go out on Tuesdays.\nTip: mention the rollback plan.',
        true,
      ),
    ).toBe('We ship weekly.\n- Releases go out on Tuesdays.');
  });

  it('never shows a Tip line at any point while it streams', () => {
    const answer = 'We ship weekly.\nTip: mention the rollback plan.\nNote: check the date.';
    for (let end = 1; end <= answer.length; end += 1) {
      const shown = cleanLiveAnswer(answer.slice(0, end), { finished: end === answer.length });
      expect(shown).not.toMatch(/\bti(p|$)/im);
      expect(shown).not.toContain('rollback');
    }
    expect(cleanLiveAnswer(answer, { finished: true })).toBe(
      'We ship weekly.\nNote: check the date.',
    );
  });

  it('leaves an answer that is only a Tip empty, so the page asks again (ADR-0112)', () => {
    expect(
      cleanLiveAnswer('Tip: open with your strongest project.', { finished: true }).trim(),
    ).toBe('');
  });
});

/** Invented sample outputs, each with the promise it carries (or null when it carries none). */
const SAMPLES: readonly { output: string; promise: string | null }[] = [
  {
    output:
      "Our main cities are Lahore and Karachi. I'd check the current list and send it after the call.",
    promise: "I'd check the current list and send it after the call.",
  },
  {
    output: "I'll confirm the price and send it after the call.\nNote: check the price list.",
    promise: "I'll confirm the price and send it after the call.",
  },
  {
    output: 'Good question on uptime. Let me check with the team and get back to you on that.',
    promise: 'Let me check with the team and get back to you on that.',
  },
  {
    output: "We can cover that in detail. I'll follow up with you by email tomorrow.",
    promise: "I'll follow up with you by email tomorrow.",
  },
  {
    output: "Happy to share the deck. We'll send it over later today.",
    promise: "We'll send it over later today.",
  },
  {
    output: "I'd typically follow up with the stakeholders every week to keep the plan on track.",
    promise: null,
  },
  {
    output: 'We can send alerts to you over Slack or email when a job fails.',
    promise: null,
  },
  {
    output: 'In my last role I followed up with each client after their pilot ended.',
    promise: null,
  },
  {
    output: "I don't know that one off the top of my head. The pilot itself runs for six weeks.",
    promise: null,
  },
];

describe('the promise guard on recorded sample outputs (ADR-0158)', () => {
  it('finds exactly the promise in each sample', () => {
    for (const sample of SAMPLES) {
      expect(promiseSentences(sample.output)).toEqual(sample.promise ? [sample.promise] : []);
    }
  });

  it('takes the promise out and keeps the rest of the answer', () => {
    for (const sample of SAMPLES) {
      const cleaned = cleanLiveAnswer(sample.output, { finished: true });
      if (sample.promise) {
        expect(cleaned).not.toContain(sample.promise);
        expect(cleaned.trim()).not.toBe('');
      } else {
        expect(cleaned).toBe(sample.output);
      }
    }
  });

  it('never leaves a card empty: an answer that is only a promise keeps it', () => {
    const only = "I'll confirm the price and send it after the call.";
    expect(cleanLiveAnswer(only, { finished: true })).toBe(only);
  });

  it('keeps a bullet mark when only the promise in a bullet goes', () => {
    expect(
      stripPromises('Yes.\n- The pilot is six weeks. I will send it over later today.', true),
    ).toBe('Yes.\n- The pilot is six weeks.');
  });

  it('holds back an unfinished sentence that opens like a promise while it streams', () => {
    const answer = "The pilot is six weeks. I'll send the plan over after the call.";
    for (let end = 1; end <= answer.length; end += 1) {
      const shown = cleanLiveAnswer(answer.slice(0, end), { finished: end === answer.length });
      expect(shown).not.toContain("I'll");
    }
  });

  it('never touches code', () => {
    const code = "Use a queue.\n```python\n# I'll send it after the call\nx = 1\n```";
    expect(stripPromises(code, true)).toBe(code);
  });

  it("is off when the session's own instructions or documents speak of follow-ups", () => {
    expect(promisesAllowed(['Always offer to send a proposal after the call.'])).toBe(true);
    expect(promisesAllowed(['', 'Pricing: 40 dollars a seat.'])).toBe(false);
    const sample = SAMPLES[1]!.output;
    expect(cleanLiveAnswer(sample, { finished: true, keepPromises: true })).toBe(sample);
  });

  it('reads promises as promises and approaches as approaches', () => {
    expect(isPromise('Let me get back to you on that.')).toBe(true);
    expect(isPromise('I would set up a meeting with the stakeholders to agree the scope.')).toBe(
      false,
    );
  });
});
