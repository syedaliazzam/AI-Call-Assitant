/**
 * Production end-to-end for ADR-0146 (the Answer key follows the other side's audio), as the disposable test account
 * (KITE_E2E_*), in Chrome (Playwright's Chromium): a browser call where the other side's share plays 6 s of a
 * 440 Hz tone (sound with no words, so no "Them" line is ever written) and the microphone plays near-silence
 * (harness/tracks.ts). Ctrl+Enter 1 s after the tone: with ADR-0146 the press is for the other side (trace 'press'
 * trigger 'hotkey'), not the user's own words (trigger 'own-question', as before ADR-0146). Read from the call's
 * light trace (ADR-0145) after End. Codes only. Paid: about 1 minute of Deepgram (4 sockets, about $0.03); no
 * answer is sent (nothing to answer).
 * Run: pnpm --filter web exec playwright test -c tests/e2e-prod/playwright.config.ts press-target.spec.ts
 * Covers: core/answer/ownQuestion.ts pressTarget(), core/audio/audible.ts lastLongSoundAt(), features/live
 *         (LivePage hearing, useLiveAnswers answer()).
 */
import { chromium, expect, test } from '@playwright/test';
import { installTracks } from './harness/tracks';
import { createSession, report, sessionCard, signIn, testAccount } from './helpers';

/** Track paths answered by the test. */
const YOU_PATH = '/__kite-target-you.wav';
/** The other side's track. */
const THEM_PATH = '/__kite-target-them.wav';

/** The tone's start and end in the track, s. */
const TONE = { from: 2, to: 8 } as const;

/**
 * A 16 kHz mono 16-bit WAV.
 *
 * @param seconds Its length.
 * @param sample  The value at a time (s), -1…1.
 * @returns The file's bytes.
 */
function wav(seconds: number, sample: (t: number) => number): Buffer {
  const rate = 16_000;
  const data = Buffer.alloc(seconds * rate * 2);
  for (let i = 0; i < seconds * rate; i += 1) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample(i / rate))) * 32_767), i * 2);
  }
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

test('a press while their sound has no words goes to the other side (ADR-0146)', async () => {
  test.setTimeout(900_000);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    // The microphone: a faint floor (about -60 dBFS), never speech.
    const you = wav(40, () => (Math.random() - 0.5) * 0.002);
    // The other side: a tone at about -20 dBFS between TONE.from and TONE.to, silence otherwise.
    const them = wav(40, (t) =>
      t >= TONE.from && t < TONE.to ? 0.1 * Math.sin(2 * Math.PI * 440 * t) : 0,
    );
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
    const company = `Press Target Co ${Date.now().toString(36)}`;
    await createSession(page, { company, keyTerms: ['Bluefin Route'] });
    await sessionCard(page, company).getByRole('button', { name: 'Start session' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Open in browser' }).click();
    await expect(page.getByText('Speech model ready')).toBeVisible({ timeout: 480_000 });
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByLabel('Live transcript')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(3_000);
    const startWall = await page.evaluate(() =>
      (window as unknown as { __kiteLongStart: () => Promise<number> }).__kiteLongStart(),
    );
    await page.waitForTimeout(Math.max(0, startWall + (TONE.to + 1) * 1_000 - Date.now()));
    await page.keyboard.press('Control+Quote');
    await page.waitForTimeout(4_000);
    await page.getByRole('button', { name: 'End', exact: true }).click();
    await page.waitForTimeout(4_000);
    const result = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith('kite.callTimings.'));
      const calls = JSON.parse(localStorage.getItem(key ?? '') ?? '[]') as {
        lines: { speaker: string }[];
        trace?: [number, string, Record<string, unknown>][];
      }[];
      const call = calls[0];
      const trace = call?.trace ?? [];
      return {
        themLines: (call?.lines ?? []).filter((line) => line.speaker === 'them').length,
        triggers: trace.filter(([, kind]) => kind === 'press').map(([, , f]) => String(f.trigger)),
        decisions: trace
          .filter(([, kind]) => kind === 'press-decision')
          .map(([, , f]) => String(f.decision)),
      };
    });
    const ok = result.themLines === 0 && result.triggers[0] === 'hotkey';
    report('press during their wordless sound goes to them', ok, {
      themLines: result.themLines,
      pressesForThem: result.triggers.filter((t) => t === 'hotkey').length,
      pressesForYou: result.triggers.filter((t) => t.startsWith('own')).length,
    });
    console.info(
      `[press-target] triggers=${result.triggers.join(',')} decisions=${result.decisions.join(',')}`,
    );
    expect(ok).toBe(true);
  } finally {
    await context.close();
  }
});
