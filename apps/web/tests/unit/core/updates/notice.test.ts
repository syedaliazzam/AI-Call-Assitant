/**
 * Tests apps/web/src/core/updates/notice.ts (ADR-0186): version comparison; what the home panel's update notice
 * shows for a new desktop app (downloading, ready, ready but disabled during a call or Drive upload, the result of a
 * manual check) and for an older one (behind the published version, or nothing); and the per-system steps.
 */
import type { DesktopUpdateState } from '@kite/shared';
import { describe, expect, it } from 'vitest';
import {
  behindSteps,
  compareVersions,
  FINISH_CALL_TEXT,
  FINISH_UPLOAD_TEXT,
  restartBlockedBy,
  updateNotice,
  type UpdateNoticeInput,
} from '@/core/updates/notice';

/**
 * An app state.
 *
 * @param over The fields to change.
 * @returns The state.
 */
const state = (over: Partial<DesktopUpdateState>): DesktopUpdateState => ({
  phase: 'idle',
  running: '1.7.25',
  version: null,
  percent: null,
  error: null,
  busy: null,
  ...over,
});

/** A Windows app that reports its updater, no manual check. */
const base: UpdateNoticeInput = {
  os: 'windows',
  running: '1.7.25',
  state: state({}),
  latest: null,
  manual: false,
  dismissed: false,
};

describe('compareVersions', () => {
  it('compares number by number, not as text', () => {
    expect(compareVersions('1.7.9', '1.7.24')).toBeLessThan(0);
    expect(compareVersions('1.8.21', '1.8.21')).toBe(0);
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('2', '1.99.99')).toBeGreaterThan(0);
    expect(compareVersions('1.7.24-beta', '1.7.24')).toBe(0);
  });
});

describe('updateNotice: a new app (it reports its updater)', () => {
  it('shows downloading with the percent, and ready with the version', () => {
    expect(
      updateNotice({
        ...base,
        state: state({ phase: 'downloading', version: '1.7.26', percent: 42 }),
      }),
    ).toEqual({ kind: 'downloading', version: '1.7.26', percent: 42 });
    expect(updateNotice({ ...base, state: state({ phase: 'ready', version: '1.7.26' }) })).toEqual({
      kind: 'ready',
      version: '1.7.26',
      disabledReason: null,
    });
  });

  it('disables Restart to update during a call or a Drive upload, saying why', () => {
    const during = (busy: DesktopUpdateState['busy']) =>
      updateNotice({ ...base, state: state({ phase: 'ready', version: '1.7.26', busy }) });
    expect(during('call')).toMatchObject({ kind: 'ready', disabledReason: FINISH_CALL_TEXT });
    expect(during('upload')).toMatchObject({ kind: 'ready', disabledReason: FINISH_UPLOAD_TEXT });
    expect(FINISH_CALL_TEXT).toBe('Finish your call first');
    expect(restartBlockedBy({ busy: null })).toBeNull();
  });

  it('shows checking, up to date, an error or "not here" only after the user checked', () => {
    for (const phase of ['checking', 'up-to-date', 'error', 'unavailable', 'idle'] as const) {
      expect(updateNotice({ ...base, state: state({ phase }) })).toEqual({ kind: 'none' });
    }
    const manual = { ...base, manual: true };
    expect(updateNotice({ ...manual, state: state({ phase: 'checking' }) })).toEqual({
      kind: 'checking',
    });
    expect(updateNotice({ ...manual, state: state({ phase: 'up-to-date' }) })).toEqual({
      kind: 'up-to-date',
      running: '1.7.25',
    });
    expect(
      updateNotice({ ...manual, state: state({ phase: 'error', error: 'ENOTFOUND' }) }),
    ).toEqual({
      kind: 'error',
      code: 'ENOTFOUND',
    });
  });

  it('ignores the published version (the app knows better)', () => {
    expect(updateNotice({ ...base, latest: '9.9.9' })).toEqual({ kind: 'none' });
  });
});

describe('updateNotice: an older app (no updater on the bridge)', () => {
  const old = { ...base, state: null, running: '1.7.21' };

  it('says it is behind when the published version is newer', () => {
    expect(updateNotice({ ...old, latest: '1.7.25' })).toEqual({
      kind: 'behind',
      running: '1.7.21',
      latest: '1.7.25',
      os: 'windows',
    });
  });

  it('shows nothing when up to date, unknown, closed, or on Linux', () => {
    expect(updateNotice({ ...old, latest: '1.7.21' })).toEqual({ kind: 'none' });
    expect(updateNotice({ ...old, latest: null })).toEqual({ kind: 'none' });
    expect(updateNotice({ ...old, latest: '1.7.25', dismissed: true })).toEqual({ kind: 'none' });
    expect(updateNotice({ ...old, os: 'linux', latest: '1.7.25' })).toEqual({ kind: 'none' });
  });
});

describe('behindSteps', () => {
  it('Windows: quit from the tray (or Restart to update from 1.7.24), then open again', () => {
    expect(behindSteps('windows', '1.7.21')[0]).toContain('choose Quit Paramount AI');
    expect(behindSteps('windows', '1.7.21')[0]).not.toContain('Restart to update');
    expect(behindSteps('windows', '1.7.24')[0]).toContain('Restart to update');
    expect(behindSteps('windows', '1.7.24')[1]).toContain('Start menu');
  });

  it('Mac: ⌘Q (or the menu bar item on 1.8.20), then open again from Applications', () => {
    expect(behindSteps('mac', '1.8.21')[0]).toContain('⌘Q');
    expect(behindSteps('mac', '1.8.20')[0]).toContain('menu bar');
    expect(behindSteps('mac', '1.8.21')[1]).toContain('Applications');
  });
});
