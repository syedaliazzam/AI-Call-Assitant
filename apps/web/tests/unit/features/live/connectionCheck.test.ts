/**
 * Tests for src/features/live/connectionCheck.ts: the speech-model line of ⋮ → Run connection check
 * is neutral ("Optional, not downloaded") with cloud transcription on, and Pass/Fail otherwise.
 */
import { describe, expect, it } from 'vitest';
import { checkResultView, speechModelResult } from '@/features/live/connectionCheck';

describe('speechModelResult', () => {
  it('passes when the model is ready, with or without cloud transcription', () => {
    expect(speechModelResult(true, true)).toBe(true);
    expect(speechModelResult(true, false)).toBe(true);
  });

  it('is optional, not failed, when the model is missing and cloud transcription is on', () => {
    expect(speechModelResult(false, true)).toBe('optional');
  });

  it('fails when the model is missing and cloud transcription is off', () => {
    expect(speechModelResult(false, false)).toBe(false);
  });
});

describe('checkResultView', () => {
  it('shows optional as neutral, never in the danger colour', () => {
    expect(checkResultView('optional')).toEqual({
      label: 'Optional, not downloaded',
      className: 'text-ui-muted',
    });
  });

  it('shows Pass and Fail in the theme status colours', () => {
    expect(checkResultView(true)).toEqual({ label: 'Pass', className: 'text-ui-success' });
    expect(checkResultView(false)).toEqual({ label: 'Fail', className: 'text-ui-danger' });
  });
});
