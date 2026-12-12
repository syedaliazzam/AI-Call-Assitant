/**
 * Tests apps/web/src/core/compass/callStatus.ts and toCompassStatus() in packages/shared/src/compass.ts (ADR-0187):
 * the early rule (under 60 words from the other side, or under 2 minutes), practice (neutral, no judgement), stale
 * after 5 minutes ("Updated N min ago"), "Likely …" at low confidence, the colour tokens, the screen-reader label,
 * that the live region changes only with the level, and that no view ever shows a percentage. Invented content only.
 */
import { describe, expect, it } from 'vitest';
import { toCompassStatus, type CompassChatState } from '@kite/shared';
import {
  announcedLevel,
  callStatusLook,
  callStatusView,
  EARLY_CALL_MS,
  EARLY_THEM_WORDS,
  isEarly,
  STATUS_STALE_MS,
  themSaidAtLeast,
} from '@/core/compass/callStatus';

/** When the status arrived. */
const AT = 1_000_000;

/** A judged state. */
const JUDGED: CompassChatState = {
  enabled: true,
  status: 'idle',
  messages: [],
  draft: '',
  early: false,
  practice: false,
  callStatus: {
    level: 'attention',
    confidence: 'high',
    reason: 'Budget not discussed.',
    updatedAt: AT,
  },
};

describe('the early rule', () => {
  it('counts only the other side’s finished words, and stops at the limit', () => {
    const words = (count: number) => Array.from({ length: count }, () => 'w').join(' ');
    expect(themSaidAtLeast([{ speaker: 'them', text: words(59) }], EARLY_THEM_WORDS)).toBe(false);
    expect(themSaidAtLeast([{ speaker: 'them', text: words(60) }], EARLY_THEM_WORDS)).toBe(true);
    expect(
      themSaidAtLeast(
        [
          { speaker: 'you', text: words(100) },
          { speaker: 'them', text: words(100), final: false },
        ],
        EARLY_THEM_WORDS,
      ),
    ).toBe(false);
  });

  it('is early under 60 words or under 2 minutes', () => {
    expect(isEarly(false, EARLY_CALL_MS)).toBe(true);
    expect(isEarly(true, EARLY_CALL_MS - 1)).toBe(true);
    expect(isEarly(true, EARLY_CALL_MS)).toBe(false);
  });
});

describe('callStatusView', () => {
  it('is hidden when Compass is off, whatever else is set', () => {
    expect(callStatusView({ ...JUDGED, enabled: false }, AT)).toEqual({ kind: 'hidden' });
  });

  it('says Practice in practice, before any other rule', () => {
    expect(callStatusView({ ...JUDGED, practice: true, early: true }, AT)).toEqual({
      kind: 'practice',
    });
  });

  it('says Too early while early, or when Compass itself judged it early', () => {
    expect(callStatusView({ ...JUDGED, early: true }, AT).kind).toBe('early');
    const judgedEarly = {
      ...JUDGED,
      callStatus: { ...JUDGED.callStatus!, level: 'early' as const },
    };
    expect(callStatusView(judgedEarly, AT).kind).toBe('early');
  });

  it('says Updating during a refresh, and Ask Compass before the first status', () => {
    expect(callStatusView({ ...JUDGED, statusPending: true }, AT).kind).toBe('updating');
    expect(callStatusView({ ...JUDGED, callStatus: undefined }, AT).kind).toBe('ask');
  });

  it('turns stale after 5 minutes, with its age in whole minutes', () => {
    expect(callStatusView(JUDGED, AT + STATUS_STALE_MS - 1)).toMatchObject({
      kind: 'level',
      stale: false,
      minutes: 4,
    });
    expect(callStatusView(JUDGED, AT + 7 * 60_000)).toMatchObject({ stale: true, minutes: 7 });
    // A clock behind the status never gives a negative age.
    expect(callStatusView(JUDGED, AT - 5_000)).toMatchObject({ stale: false, minutes: 0 });
  });
});

describe('callStatusLook', () => {
  it('uses the level’s dot token and words, "Likely …" at low confidence', () => {
    const look = (level: 'on-track' | 'attention' | 'off-track', confidence: 'high' | 'low') =>
      callStatusLook({ kind: 'level', level, confidence, reason: 'r', stale: false, minutes: 0 });
    expect(look('on-track', 'high')).toMatchObject({ word: 'On track', dot: 'bg-ui-dot-success' });
    expect(look('attention', 'high')).toMatchObject({
      word: 'Needs attention',
      dot: 'bg-ui-dot-warning',
    });
    expect(look('off-track', 'high')).toMatchObject({ word: 'Off track', dot: 'bg-ui-danger' });
    expect(look('on-track', 'low').word).toBe('Likely on track');
  });

  it('greys a stale status and shows its age; the label has the level, reason and age', () => {
    const stale = callStatusLook(callStatusView(JUDGED, AT + 7 * 60_000) as never);
    expect(stale).toMatchObject({
      dot: 'bg-ui-muted',
      text: 'text-ui-muted',
      age: 'Updated 7 min ago',
    });
    expect(stale.label).toBe(
      'Call status: Needs attention. Budget not discussed. Updated 7 min ago. Select to refresh.',
    );
  });

  it('gives muted, neutral words for the other views, and never a percentage', () => {
    for (const kind of ['ask', 'early', 'practice', 'updating'] as const) {
      const look = callStatusLook({ kind });
      expect(look.dot).toBe('bg-ui-muted');
      expect(look.label).toMatch(/^Call status: /);
      expect(look.word + look.label).not.toContain('%');
    }
    expect(callStatusLook({ kind: 'practice' }).word).toBe('Practice');
    expect(callStatusLook({ kind: 'early' }).word).toBe('Too early');
  });
});

describe('announcedLevel', () => {
  it('changes only with the level: not for a refresh, a confidence, a reason or the age', () => {
    expect(announcedLevel(JUDGED)).toBe('Needs attention');
    expect(announcedLevel({ ...JUDGED, statusPending: true })).toBe('Needs attention');
    expect(
      announcedLevel({
        ...JUDGED,
        callStatus: { ...JUDGED.callStatus!, confidence: 'low', reason: 'Other', updatedAt: 1 },
      }),
    ).toBe('Needs attention');
    expect(announcedLevel({ ...JUDGED, practice: true })).toBe('Practice');
    expect(announcedLevel({ ...JUDGED, early: true })).toBe('Too early');
    expect(announcedLevel({ ...JUDGED, callStatus: undefined })).toBe('');
    expect(announcedLevel({ ...JUDGED, enabled: false })).toBe('');
  });
});

describe('toCompassStatus (shared)', () => {
  it('accepts a valid status, trims and cuts the reason, and refuses anything else', () => {
    expect(
      toCompassStatus({ level: 'early', confidence: 'low', reason: '  Just started  ' }),
    ).toEqual({ level: 'early', confidence: 'low', reason: 'Just started' });
    expect(
      toCompassStatus({ level: 'on-track', confidence: 'high', reason: 'x'.repeat(200) })!.reason,
    ).toHaveLength(90);
    for (const bad of [
      null,
      'on-track',
      { level: 'great', confidence: 'high', reason: 'x' },
      { level: 'on-track', confidence: 'sure', reason: 'x' },
      { level: 'on-track', confidence: 'high', reason: '   ' },
      { level: 'on-track', confidence: 'high', reason: 3 },
    ]) {
      expect(toCompassStatus(bad)).toBeNull();
    }
  });
});
