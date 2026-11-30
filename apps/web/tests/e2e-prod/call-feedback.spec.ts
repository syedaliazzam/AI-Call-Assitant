/**
 * Production end-to-end for ADR-0148, as the disposable test account (KITE_E2E_*), in Chrome (Playwright's Chromium),
 * two short browser calls with invented audio (harness/tracks.ts; the long call's tracks, scripts/make-long-call.ts):
 * - F6: the other side's share plays nothing while the microphone speaks: "can't hear the other side" is noted
 *   within about 25 s (ADR-0148: THEM_EARLY_SILENT_MS, not 60 s);
 * - F10 and F4: the other side asks its first two questions while the microphone stays silent (the user only
 *   listens): no microphone warning in 50 s; and three Ctrl+Enter presses (an answer, then two that find nothing new)
 *   each put a fresh notice line on the overlay page (/compact/<id>, its warning line's key changes each time).
 * Read from the call log (ADR-0145) and the overlay page's warning line ("Call message"). Codes and counts only.
 * Paid: about 2 minutes of Deepgram (4 sockets, about $0.06) and one fast-model answer.
 * Run: pnpm --filter web exec playwright test -c tests/e2e-prod/playwright.config.ts call-feedback.spec.ts
 * Covers: core/audio/channelSilence.ts, features/live/overlay/statusLine.ts, features/live/useLiveAnswers.ts notices.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { installTracks } from './harness/tracks';
import { createSession, report, sessionCard, signIn, testAccount, WEB_DIR } from './helpers';

/** The generated call (scripts/make-long-call.ts). */
const CALL_DIR = path.join(WEB_DIR, 'eval-results', 'long-call');

/** Track paths answered by the test. */
const YOU_PATH = '/__kite-feedback-you.wav';
/** The other side's track. */
const THEM_PATH = '/__kite-feedback-them.wav';

/**
 * A silent 16 kHz mono WAV of the same format as the generated tracks.
 *
 * @param seconds Its length.
 * @returns The bytes.
 */
function silentWav(seconds: number): Buffer {
  const rate = 16_000;
  const data = Buffer.alloc(seconds * rate * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/**
 * Opens a browser with the given tracks, signs in, makes a session and connects a call.
 *
 * @param you  The microphone's track.
 * @param them The other side's track.
 * @returns The context, the call page, the session id and when the tracks started (Unix ms).
 */
async function connect(
  you: Buffer,
  them: Buffer,
): Promise<{ context: BrowserContext; page: Page; sessionId: string; startWall: number }> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  await context.route(`**${YOU_PATH}`, (route) =>
    route.fulfill({ status: 200, contentType: 'audio/wav', body: you }),
  );
  await context.route(`**${THEM_PATH}`, (route) =>
    route.fulfill({ status: 200, contentType: 'audio/wav', body: them }),
  );
  await context.addInitScript(installTracks, { you: YOU_PATH, them: THEM_PATH });
  const page = context.pages()[0] ?? (await context.newPage());
  await signIn(page, testAccount());
  await page.evaluate(() => localStorage.setItem('kite.startInOverlay', 'off'));
  const company = `Feedback Co ${Date.now().toString(36)}`;
  await createSession(page, { company, keyTerms: ['Bluefin Route'] });
  await sessionCard(page, company).getByRole('button', { name: 'Start session' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Open in browser' }).click();
  await expect(page.getByText('Speech model ready')).toBeVisible({ timeout: 480_000 });
  const sessionId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByLabel('Live transcript')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2_000);
  const startWall = await page.evaluate(() =>
    (window as unknown as { __kiteLongStart: () => Promise<number> }).__kiteLongStart(),
  );
  return { context, page, sessionId, startWall };
}

/**
 * The running call's notices so far, from its 30-second saves (ADR-0145) or End.
 *
 * @param page The call page.
 * @returns [seconds since the call started, kind] pairs.
 */
function savedNotices(page: Page): Promise<[number, string][]> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith('kite.callTimings.'));
    const calls = JSON.parse(localStorage.getItem(key ?? '') ?? '[]') as {
      startedAt: number;
      notices: [number, string][];
    }[];
    const call = calls[0];
    return (call?.notices ?? []).map(([at, kind]) => [
      Math.round((at - call!.startedAt) / 1000),
      kind,
    ]);
  });
}

test.describe.configure({ mode: 'serial' });

test('F6: the other side never heard while the user speaks: warned within about 25 s', async () => {
  test.setTimeout(900_000);
  const you = readFileSync(path.join(CALL_DIR, 'you.wav'));
  const { context, page } = await connect(you, silentWav(60));
  try {
    // The microphone speaks from about 4 s; the early rule needs 20 s from the start with the user heard.
    await page.waitForTimeout(32_000);
    await page.getByRole('button', { name: 'End', exact: true }).click();
    await page.waitForTimeout(4_000);
    const notices = await savedNotices(page);
    const early = notices.find(([, kind]) => kind === 'them-silent');
    report('F6 early "can\'t hear the other side"', early !== undefined && early[0] <= 30, {
      atSeconds: early?.[0] ?? -1,
    });
    expect(early).toBeDefined();
  } finally {
    await context.close();
  }
});

test('F10 and F4: no microphone warning while listening; each press shows a fresh notice line', async () => {
  test.setTimeout(900_000);
  const them = readFileSync(path.join(CALL_DIR, 'them.wav'));
  const { context, page, sessionId, startWall } = await connect(silentWav(120), them);
  try {
    const overlay = await context.newPage();
    await overlay.goto(new URL(`/compact/${sessionId}`, page.url()).toString());
    await page.bringToFront();
    // The first question ends about 7 s into the track: press once (an answer), then twice more (nothing new).
    const keys: string[] = [];
    const line = overlay.getByRole('group', { name: 'Call message' });
    const press = async (atSeconds: number) => {
      await page.waitForTimeout(Math.max(0, startWall + atSeconds * 1_000 - Date.now()));
      await page.keyboard.press('Control+Enter');
      await page.waitForTimeout(1_500);
      keys.push((await line.getAttribute('data-status').catch(() => null)) ?? 'none');
    };
    await press(8);
    await press(20);
    await press(24);
    // Past the second question (about 37–41 s) and 50 s of a silent microphone.
    await page.waitForTimeout(Math.max(0, startWall + 52_000 - Date.now()));
    await page.getByRole('button', { name: 'End', exact: true }).click();
    await page.waitForTimeout(4_000);
    const notices = await savedNotices(page);
    const micWarnings = notices.filter(([, kind]) => kind === 'mic-silent').length;
    const fresh = keys.slice(1).filter((key) => key.startsWith('notice-'));
    const ok = micWarnings === 0 && fresh.length === 2 && fresh[0] !== fresh[1];
    report('F10 no mic warning while listening; F4 a fresh notice line per press', ok, {
      micWarnings,
      freshNoticeLines: fresh.length,
      distinct: new Set(fresh).size,
    });
    console.info(
      `[call-feedback] lineKeys=${keys.map((key) => key.replace(/\d+/, '#')).join(',')}`,
    );
    expect(ok).toBe(true);
  } finally {
    await context.close();
  }
});
