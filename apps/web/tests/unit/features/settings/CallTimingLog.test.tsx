/**
 * Tests for apps/web/src/features/settings/CallTimingLog.tsx (ADR-0155): Settings → Transcription says the log and the
 * Timing trace switch are this browser's, points calls in the desktop app to the overlay's ⋮ menu, and with no call
 * in this browser says so instead of showing a disabled "Download call timing log" button with no reason.
 */
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CallTimingLog,
  DESKTOP_LOG_NOTE,
  NO_BROWSER_CALLS_TEXT,
} from '@/features/settings/CallTimingLog';

describe('Settings: the call timing log (ADR-0155)', () => {
  it('with no call in this browser: says so, and where desktop-app calls keep their log; no dead button', () => {
    // The server render reads no storage: no calls.
    const html = renderToString(<CallTimingLog />);
    expect(html).toContain(NO_BROWSER_CALLS_TEXT);
    expect(html).not.toContain('Download call timing log');
    expect(html).not.toContain('disabled=""');
    expect(DESKTOP_LOG_NOTE).toContain('overlay’s ⋮ menu: Download call log and Timing trace');
    // renderToString escapes the apostrophe.
    expect(html).toContain('Download call log and Timing trace');
    expect(html).toContain('Timing trace');
  });
});
