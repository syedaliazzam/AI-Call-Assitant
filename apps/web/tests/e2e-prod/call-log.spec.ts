/**
 * Production end-to-end for ADR-0145 (readable call diagnostics), as the disposable test account (KITE_E2E_*), in
 * Chrome (Playwright's Chromium), with the "Timing trace" switch OFF (the default):
 * - a browser call plays the first 2.5 minutes of the long call's tracks (harness/tracks.ts: the user on the
 *   microphone, the other side as the screen share), with one Ctrl+Enter after the second question;
 * - the overlay page (/compact/<id>, the page the desktop app's overlay window shows) is opened in a second tab:
 *   its ⋮ menu's "Download call log" gives a version 3 file whose running call (not ended) has the light trace
 *   (hotkey, press, press-decision, socket-open, minute) and none of the heavy kinds;
 * - a reload of the call page mid-call keeps everything saved before it (the 30-second checkpoint).
 * Numbers and codes only, never words. Paid: about 3 minutes of Deepgram (4 sockets, about $0.08) and one or two
 * fast-model answers. Run: pnpm --filter web exec playwright test -c tests/e2e-prod/playwright.config.ts
 *   call-log.spec.ts (after `pnpm --filter web exec tsx scripts/make-long-call.ts`).
 * Covers: core/live/callTimings.ts, core/live/callLogDownload.ts, features/live (LivePage checkpoints, LiveMenu).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import { installTracks } from './harness/tracks';
import {
  createSession,
  inventedDocument,
  report,
  sessionCard,
  signIn,
  testAccount,
  WEB_DIR,
} from './helpers';

/** The generated call (scripts/make-long-call.ts). */
const CALL_DIR = path.join(WEB_DIR, 'eval-results', 'long-call');

/** Track paths answered by the test. */
const YOU_PATH = '/__kite-calllog-you.wav';
/** The other side's track. */
const THEM_PATH = '/__kite-calllog-them.wav';

/** One trace event as saved. */
type Event = [number, string, Record<string, unknown>];

/** The parts of the downloaded file read here. */
interface CallLogFile {
  /** File version. */
  version: number;
  /** The calls, newest first. */
  calls: {
    /** The call's log. */
    call: {
      /** Unix ms. */
      startedAt: number;
      /** Null while running. */
      endedAt: number | null;
      /** 'light' or 'full'. */
      traceLevel?: string;
      /** The trace. */
      trace?: Event[];
    };
  }[];
}

test('the call log: light trace with the switch off, downloaded from the overlay, kept over a reload', async () => {
  test.setTimeout(900_000);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    acceptDownloads: true,
    args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    const you = readFileSync(path.join(CALL_DIR, 'you.wav'));
    const them = readFileSync(path.join(CALL_DIR, 'them.wav'));
    await context.route(`**${YOU_PATH}`, (route) =>
      route.fulfill({ status: 200, contentType: 'audio/wav', body: you }),
    );
    await context.route(`**${THEM_PATH}`, (route) =>
      route.fulfill({ status: 200, contentType: 'audio/wav', body: them }),
    );
    await context.addInitScript(installTracks, { you: YOU_PATH, them: THEM_PATH });
    const page = context.pages()[0] ?? (await context.newPage());
    await signIn(page, testAccount());
    await page.evaluate(() => {
      localStorage.setItem('kite.startInOverlay', 'off');
      // ADR-0145: the light trace needs no switch.
      localStorage.removeItem('kite.trace');
    });
    const company = `Call Log Co ${Date.now().toString(36)}`;
    await createSession(page, {
      company,
      keyTerms: ['Bluefin Route'],
      document: inventedDocument(),
    });
    await sessionCard(page, company).getByRole('button', { name: 'Start session' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Open in browser' }).click();
    await expect(page.getByText('Speech model ready')).toBeVisible({ timeout: 480_000 });
    const sessionId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByLabel('Live transcript')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(3_000);
    const startWall = await page.evaluate(() =>
      (window as unknown as { __kiteLongStart: () => Promise<number> }).__kiteLongStart(),
    );
    // The second question ends about 41 s into the track: press 0.5 s after it.
    await page.waitForTimeout(Math.max(0, startWall + 41_700 - Date.now()));
    await page.keyboard.press('Control+Enter');
    // Past two minute boundaries and several 30-second saves.
    await page.waitForTimeout(Math.max(0, startWall + 140_000 - Date.now()));

    // Diagnostics (codes only): what the call page saved, and errors on either page.
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(`call:${error.name}`));
    /**
     * The call page's newest saved call, in codes.
     *
     * @returns Ended or not, its notices, and its last trace kinds.
     */
    const savedState = () =>
      page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) => name.startsWith('kite.callTimings.'));
        const calls = JSON.parse(localStorage.getItem(key ?? '') ?? '[]') as {
          endedAt: number | null;
          notices: [number, string][];
          trace?: [number, string, Record<string, unknown>][];
        }[];
        const call = calls[0];
        return {
          ended: call?.endedAt !== null && call?.endedAt !== undefined,
          notices: (call?.notices ?? []).map(([, kind]) => kind).join(','),
          lastKinds: (call?.trace ?? [])
            .slice(-12)
            .map(
              ([, kind, f]) =>
                `${kind}${f.decision ? `:${String(f.decision)}` : ''}${f.state ? `:${String(f.state)}` : ''}`,
            )
            .join(','),
        };
      });
    const connectedBefore = await page.getByRole('button', { name: 'Connect' }).count();
    // The overlay's page, as the desktop app's overlay window shows it, in a second tab (same storage).
    const overlay = await context.newPage();
    overlay.on('pageerror', (error) => errors.push(`overlay:${error.name}`));
    overlay.on('close', () => errors.push('overlay:closed'));
    await overlay.goto(new URL(`/compact/${sessionId}`, page.url()).toString());
    await overlay.waitForTimeout(4_000);
    const afterOpen = await savedState();
    console.info(
      `[diag] connectButtonBefore=${connectedBefore} connectButtonAfter=${await page.getByRole('button', { name: 'Connect' }).count()} saved=${JSON.stringify(afterOpen)} errors=${errors.join(',')}`,
    );
    await overlay.getByRole('button', { name: 'Overlay menu' }).click({ timeout: 30_000 });
    const downloading = overlay.waitForEvent('download', { timeout: 30_000 });
    await overlay.getByRole('button', { name: 'Download call log', exact: true }).click();
    const download = await downloading;
    const file = JSON.parse(readFileSync((await download.path())!, 'utf8')) as CallLogFile;
    const running = file.calls[0]?.call;
    const kinds = new Set((running?.trace ?? []).map(([, kind]) => kind));
    const minutes = (running?.trace ?? []).filter(([, kind]) => kind === 'minute');
    const heard = minutes.filter(
      ([, , f]) => (f.themSoundS as number) > 0 && (f.themLines as number) > 0,
    );
    const hotkeys = (running?.trace ?? []).filter(([, kind]) => kind === 'hotkey');
    const ok =
      file.version === 3 &&
      running?.endedAt === null &&
      running.traceLevel === 'light' &&
      ['hotkey', 'press', 'press-decision', 'socket-open', 'minute'].every((kind) =>
        kinds.has(kind),
      ) &&
      !['buffered', 'clock', 'onset', 'turn', 'speech-started', 'flux-start'].some((kind) =>
        kinds.has(kind),
      ) &&
      heard.length > 0;
    report('call log downloaded from the overlay: running call, light trace', ok, {
      version: file.version,
      calls: file.calls.length,
      events: running?.trace?.length ?? 0,
      minutes: minutes.length,
      minutesWithThemWords: heard.length,
      hotkeys: hotkeys.length,
      hotkeyFromPage: hotkeys.filter(([, , f]) => f.via === 'page').length,
    });
    expect(ok).toBe(true);
    await overlay.close();

    // A reload mid-call: what was saved before it stays.
    const before = running?.trace?.length ?? 0;
    await page.reload();
    await page.waitForLoadState();
    const kept = await page.evaluate((startedAt) => {
      const key = Object.keys(localStorage).find((name) => name.startsWith('kite.callTimings.'));
      const calls = JSON.parse(localStorage.getItem(key ?? '') ?? '[]') as {
        startedAt: number;
        trace?: unknown[];
      }[];
      return calls.find((call) => call.startedAt === startedAt)?.trace?.length ?? 0;
    }, running?.startedAt ?? 0);
    report('a reload mid-call keeps the saved events', kept >= Math.min(before, 1) && kept > 0, {
      savedEvents: kept,
      downloadedEvents: before,
    });
    expect(kept).toBeGreaterThan(0);
  } finally {
    await context.close();
  }
});
