/**
 * Tests src/core/compass/quickQuestions.ts (ADR-0199): five quick questions on keys 1 to 5 in order, short enough for
 * the chat's limit, and on no key any other Paramount AI shortcut has (or had, in an app that has not updated).
 */
import { describe, expect, it } from 'vitest';
import {
  ASK_KITE_HOTKEY,
  COMPASS_LIMITS,
  DEFAULT_GLOBAL_HOTKEYS,
  HOTKEYS_0161,
  HOTKEYS_0162,
  HOTKEYS_0174,
  HOTKEYS_BEFORE_0161,
  LEGACY_CONFLICT_HOTKEYS,
  TRANSCRIPT_HOTKEY,
  VOICE_CANCEL_HOTKEY,
} from '@kite/shared';
import { COMPASS_QUICK_QUESTIONS } from '@/core/compass/quickQuestions';

describe('COMPASS_QUICK_QUESTIONS', () => {
  it('are five, on keys 1 to 5 in the order shown', () => {
    expect(COMPASS_QUICK_QUESTIONS.map((quick) => [quick.label, quick.accelerator])).toEqual([
      ['Answer', 'CommandOrControl+1'],
      ['Advise', 'CommandOrControl+2'],
      ['Goal check', 'CommandOrControl+3'],
      ['Rescue', 'CommandOrControl+4'],
      ['Ask next', 'CommandOrControl+5'],
    ]);
    for (const { question } of COMPASS_QUICK_QUESTIONS) {
      expect(question.length).toBeLessThanOrEqual(COMPASS_LIMITS.chatQuestion);
    }
  });

  it('use no key of another shortcut', () => {
    const taken = new Set([
      ...Object.values(DEFAULT_GLOBAL_HOTKEYS),
      ...Object.values(HOTKEYS_BEFORE_0161),
      ...Object.values(HOTKEYS_0161),
      ...Object.values(HOTKEYS_0162),
      ...Object.values(HOTKEYS_0174),
      ...Object.values(LEGACY_CONFLICT_HOTKEYS).flat(),
      ASK_KITE_HOTKEY,
      TRANSCRIPT_HOTKEY,
      VOICE_CANCEL_HOTKEY,
    ]);
    for (const { accelerator } of COMPASS_QUICK_QUESTIONS)
      expect(taken.has(accelerator)).toBe(false);
  });
});
