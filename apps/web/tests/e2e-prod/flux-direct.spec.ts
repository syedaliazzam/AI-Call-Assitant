/**
 * Flux on its own (live-reliability investigation, 30 Nov 2026): the first KITE_FLUX_SECONDS (default 300) of the
 * long call's "them" track (scripts/make-long-call.ts) sent straight to Deepgram Flux from Node, at real-time speed,
 * with the same listen URL the app builds (core/stt/deepgram.ts buildListenUrl, FluxAssembler) and a token from
 * production's /api/stt/token as the test account (KITE_E2E_*). It tells whether "Them" lines missing in
 * long-call.spec.ts were lost in the app's audio path or by Flux itself. Numbers only: per scripted line, whether a
 * final line covers it, its word recall, and how long after the words ended the final arrived.
 * Manual run only. Paid: about $0.0068 per minute of audio sent.
 * Run: pnpm --filter web exec playwright test -c tests/e2e-prod/playwright.config.ts flux-direct.spec.ts
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, test } from '@playwright/test';
import { readWav } from '../../scripts/lib/call-audio';
import { buildListenUrl, FluxAssembler, type DeepgramMessage } from '../../src/core/stt/deepgram';
import { report, signIn, testAccount, WEB_DIR } from './helpers';

/** The generated call. */
const CALL_DIR = path.join(WEB_DIR, 'eval-results', 'long-call');

test('Flux alone on the long call track', async () => {
  test.setTimeout(1_200_000);
  const seconds = Number(process.env.KITE_FLUX_SECONDS ?? 300);
  const timeline = JSON.parse(readFileSync(path.join(CALL_DIR, 'timeline.json'), 'utf8')) as {
    lines: { n: number; channel: string; text: string; start: number; end: number }[];
  };
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  const page = await browser.newPage();
  await signIn(page, testAccount());
  const reply = await page.evaluate(async () => {
    const response = await fetch('/api/stt/token', { method: 'POST', cache: 'no-store' });
    return (await response.json()) as {
      /** The temporary token (never printed). */
      token: string;
      /** Deepgram's host. */
      host: string;
      /** The models; only the other side's is used. */
      models: {
        /** The "Them" model (Flux). */
        them: string;
      };
    };
  });
  await browser.close();
  const url = buildListenUrl({
    host: reply.host,
    model: reply.models.them,
    language: 'en',
    keyterms: ['Bluefin Route', 'Harbor Lane', 'Northwind Logistics'],
    optional: true,
  });
  const wav = readWav(path.join(CALL_DIR, 'them.wav'));
  const samples = wav.samples.subarray(0, Math.min(wav.samples.length, seconds * wav.rate));
  const finals: { tStart: number; tEnd: number; text: string; at: number }[] = [];
  let startWall = 0;
  const flux = new FluxAssembler((s) => Math.round(s * 1000));
  const socket = new WebSocket(url, ['bearer', reply.token]);
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error('socket failed'));
  });
  socket.onmessage = (event) => {
    if (typeof event.data !== 'string') return;
    for (const out of flux.handle(JSON.parse(event.data) as DeepgramMessage)) {
      if (out.type === 'final')
        finals.push({
          tStart: out.tStart,
          tEnd: out.tEnd,
          text: out.text,
          at: Date.now() - startWall,
        });
    }
  };
  const chunk = 1_280;
  startWall = Date.now();
  for (let i = 0; i < samples.length; i += chunk) {
    const part = samples.subarray(i, i + chunk);
    const pcm = new Int16Array(part.length);
    for (let j = 0; j < part.length; j += 1)
      pcm[j] = Math.max(-32768, Math.min(32767, Math.round(part[j]! * 32767)));
    socket.send(pcm.buffer);
    const due = startWall + ((i + chunk) / wav.rate) * 1000;
    const wait = due - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  }
  socket.send(JSON.stringify({ type: 'CloseStream' }));
  await new Promise((resolve) => setTimeout(resolve, 6_000));
  socket.close();
  const words = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9' ]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  const them = timeline.lines.filter((line) => line.channel === 'them' && line.end < seconds - 6);
  let covered = 0;
  const lags: number[] = [];
  const recalls: number[] = [];
  for (const line of them) {
    const near = finals.filter(
      (f) => f.tEnd >= line.start * 1000 - 2_000 && f.tStart <= line.end * 1000 + 2_000,
    );
    const heard = new Set(near.flatMap((f) => words(f.text)));
    const said = words(line.text);
    const recall = said.filter((w) => heard.has(w)).length / said.length;
    recalls.push(recall);
    if (near.length > 0) {
      covered += 1;
      lags.push(Math.min(...near.map((f) => f.at)) - line.end * 1000);
    }
  }
  lags.sort((a, b) => a - b);
  report('flux direct: them lines covered', covered === them.length, {
    lines: them.length,
    covered,
    finals: finals.length,
    meanRecall: Math.round(
      (recalls.reduce((a, b) => a + b, 0) / Math.max(1, recalls.length)) * 100,
    ),
    lagP50ms: lags[Math.floor(lags.length / 2)] ?? -1,
    lagMaxMs: lags.at(-1) ?? -1,
  });
});
