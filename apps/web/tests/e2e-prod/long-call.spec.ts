/**
 * Long simulated call on production (live-reliability investigation, 30 Nov 2026), as the disposable test account
 * (KITE_E2E_*), in Chrome (Playwright's Chromium): a session, Connect with a microphone that plays the "you" track
 * and a screen share that plays the "them" track (both Web Audio streams on one clock; see installTracks()) (scripts/make-long-call.ts, about 32 minutes, two voices
 * on the other side), the timeline's key presses (Ctrl+Enter, Ctrl+Shift+Space) at their planned moments, then End.
 * It records, numbers and codes only, never words:
 * - every Deepgram socket the page opened: path, model, diarize, open and close times, frames each way, the longest
 *   wait between two messages, and any Deepgram error message type;
 * - every /api/answer request: when, mode, HTTP status;
 * - the call's timing log and trace (localStorage, "Timing trace" on): press decisions, failovers, socket closes,
 *   gaps;
 * - per scripted line: whether a transcript line of the right channel covers it, and what share of its words the
 *   stored transcript has (read from IndexedDB in the page, compared in the page; only the numbers leave it).
 * Results: eval-results/long-call/result-<label>.json (git-ignored) and a short report on the console.
 * Manual run only (never in CI). Run: KITE_LONG_LABEL=run1 pnpm --filter web exec playwright test
 *   -c tests/e2e-prod/playwright.config.ts long-call.spec.ts
 * Covers: core/stt (cloudStt.ts, deepgram.ts, failover.ts), features/live (useLiveAnswers.ts press decisions).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, expect, test } from '@playwright/test';
import {
  createSession,
  inventedDocument,
  report,
  sessionCard,
  signIn,
  testAccount,
  WEB_DIR,
} from './helpers';

/** Where the generated call is. */
const CALL_DIR = path.join(WEB_DIR, 'eval-results', 'long-call');

/** Paths the page fetches the tracks from (answered by the test, never by the server). */
const YOU_PATH = '/__kite-long-you.wav';
/** The other side's track. */
const THEM_PATH = '/__kite-long-them.wav';

/** One line of the timeline (scripts/make-long-call.ts TimelineLine). */
interface Line {
  /** Number. */
  n: number;
  /** Channel. */
  channel: 'you' | 'them';
  /** Voice. */
  voice: string;
  /** Phase. */
  phase: string;
  /** Words (invented; compared inside the page only). */
  text: string;
  /** A question from the other side. */
  question: boolean;
  /** Start, track s. */
  start: number;
  /** End, track s. */
  end: number;
}

/** One planned press. */
interface Press {
  /** Track s. */
  at: number;
  /** Which key. */
  key: 'answer' | 'own';
  /** Why. */
  why: string;
  /** The line it is for. */
  line: number | null;
}

/** What is recorded about one socket. */
interface SocketInfo {
  /** /v1/listen or /v2/listen. */
  path: string;
  /** The model parameter. */
  model: string;
  /** Whether diarize=true was asked. */
  diarize: boolean;
  /** Opened, wall ms. */
  openedAt: number;
  /** Closed, wall ms, or null. */
  closedAt: number | null;
  /** Frames sent. */
  sent: number;
  /** Frames received. */
  received: number;
  /** Last message, wall ms. */
  lastAt: number;
  /** The longest wait between two received messages, ms. */
  maxGapMs: number;
  /** When that longest wait ended, wall ms. */
  maxGapAt: number;
  /** Deepgram message types that were errors or warnings, with counts. */
  errors: Record<string, number>;
  /** Socket error events. */
  socketErrors: number;
}

/**
 * In the page, before any script: getUserMedia for audio only is answered with a Web Audio stream of the "you"
 * track, and getDisplayMedia (the other side's share) with a Web Audio stream of the "them" track plus a small
 * canvas video track. Both play from one AudioContext, started together by window.__kiteLongStart(), so their
 * timing is exact. Run 1 used a real shared tab instead: headless Chromium's tab capture delivered that tab's
 * audio only in pieces (measured 30 Nov 2026: speech heard in 19 of 49 quarter-seconds), which lost the other
 * side's words before the app saw them.
 *
 * @param paths The tracks' paths (you, them).
 */
function installTracks(paths: { you: string; them: string }): void {
  const devices = navigator.mediaDevices;
  const original = devices.getUserMedia.bind(devices);
  let audio: AudioContext | null = null;
  const outs: Record<'you' | 'them', MediaStreamAudioDestinationNode | null> = {
    you: null,
    them: null,
  };
  const buffers: Record<'you' | 'them', Promise<AudioBuffer> | null> = { you: null, them: null };
  const ready = (which: 'you' | 'them') => {
    const context = audio ?? new AudioContext({ sampleRate: 48_000 });
    audio = context;
    const destination = outs[which] ?? context.createMediaStreamDestination();
    outs[which] = destination;
    buffers[which] ??= fetch(paths[which])
      .then((response) => response.arrayBuffer())
      .then((bytes) => context.decodeAudioData(bytes));
    return { context, destination };
  };
  devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    if (constraints?.audio && !constraints.video) {
      const made = ready('you');
      await made.context.resume();
      return made.destination.stream.clone();
    }
    return original(constraints);
  };
  devices.getDisplayMedia = async () => {
    const made = ready('them');
    await made.context.resume();
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')?.fillRect(0, 0, 320, 180);
    const video = canvas.captureStream(1).getVideoTracks()[0]!;
    return new MediaStream([video, ...made.destination.stream.clone().getAudioTracks()]);
  };
  (window as unknown as { __kiteLongStart: () => Promise<number> }).__kiteLongStart = async () => {
    const you = ready('you');
    const them = ready('them');
    await you.context.resume();
    const [youBuffer, themBuffer] = await Promise.all([buffers.you!, buffers.them!]);
    const at = you.context.currentTime + 0.1;
    for (const [buffer, destination] of [
      [youBuffer, you.destination],
      [themBuffer, them.destination],
    ] as const) {
      const source = you.context.createBufferSource();
      source.buffer = buffer;
      source.connect(destination);
      source.start(at);
    }
    return Date.now() + 100;
  };
}

test('long simulated call: transcript gaps, sockets and press decisions', async () => {
  test.setTimeout(3_600_000);
  const label = process.env.KITE_LONG_LABEL ?? 'run';
  const timeline = JSON.parse(readFileSync(path.join(CALL_DIR, 'timeline.json'), 'utf8')) as {
    seconds: number;
    lines: Line[];
    presses: Press[];
  };
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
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

    // Sockets (codes and counts only).
    const sockets: SocketInfo[] = [];
    page.on('websocket', (socket) => {
      const url = new URL(socket.url());
      if (!url.pathname.includes('/listen')) return;
      const now = Date.now();
      const info: SocketInfo = {
        path: url.pathname,
        model: url.searchParams.get('model') ?? '?',
        diarize: url.searchParams.get('diarize') === 'true',
        openedAt: now,
        closedAt: null,
        sent: 0,
        received: 0,
        lastAt: now,
        maxGapMs: 0,
        maxGapAt: 0,
        errors: {},
        socketErrors: 0,
      };
      sockets.push(info);
      socket.on('framesent', () => {
        info.sent += 1;
      });
      socket.on('framereceived', (frame) => {
        const at = Date.now();
        if (at - info.lastAt > info.maxGapMs) {
          info.maxGapMs = at - info.lastAt;
          info.maxGapAt = at;
        }
        info.lastAt = at;
        info.received += 1;
        if (typeof frame.payload !== 'string') return;
        try {
          const message = JSON.parse(frame.payload) as { type?: string; code?: string };
          if (
            message.type === 'Error' ||
            message.type === 'Warning' ||
            message.type === 'ConfigureFailure'
          ) {
            const key = `${message.type}:${message.code ?? '?'}`;
            info.errors[key] = (info.errors[key] ?? 0) + 1;
          }
        } catch {
          // Not JSON: ignore.
        }
      });
      socket.on('socketerror', () => {
        info.socketErrors += 1;
      });
      socket.on('close', () => {
        info.closedAt = Date.now();
      });
    });
    // Answer requests (mode and status only).
    const answers: { at: number; mode: string; status: number }[] = [];
    page.on('response', (response) => {
      const request = response.request();
      if (request.method() !== 'POST' || !response.url().endsWith('/api/answer')) return;
      let mode = '?';
      try {
        const raw = request.postDataBuffer();
        const text =
          raw && request.headers()['content-encoding'] !== 'gzip' ? raw.toString('utf8') : null;
        if (text) mode = (JSON.parse(text) as { mode?: string }).mode ?? '?';
        else if (raw) mode = 'gzip';
      } catch {
        // Unreadable body: mode stays '?'.
      }
      answers.push({ at: Date.now(), mode, status: response.status() });
    });
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.name));

    await signIn(page, testAccount());
    await page.evaluate(() => {
      localStorage.setItem('kite.startInOverlay', 'off');
      localStorage.setItem('kite.trace', '1');
    });
    const company = `Long Call Co ${Date.now().toString(36)}`;
    await createSession(page, {
      company,
      keyTerms: ['Bluefin Route', 'Harbor Lane', 'Northwind Logistics'],
      document: inventedDocument(),
    });
    await sessionCard(page, company).getByRole('button', { name: 'Start session' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Open in browser' }).click();
    await expect(page.getByText('Speech model ready')).toBeVisible({ timeout: 480_000 });
    const sessionId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
    await page.bringToFront();
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByLabel('Live transcript')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(4_000);
    // Both tracks start together, on one audio clock.
    const startWall = await page.evaluate(() =>
      (window as unknown as { __kiteLongStart: () => Promise<number> }).__kiteLongStart(),
    );
    const trackWall = (t: number) => startWall + t * 1000;

    // The presses, at their planned moments.
    const pressed: { at: number; key: string; why: string; line: number | null }[] = [];
    for (const press of [...timeline.presses].sort((a, b) => a.at - b.at)) {
      const wait = trackWall(press.at) - Date.now();
      if (wait > 0) await page.waitForTimeout(wait);
      await page.keyboard.press(press.key === 'own' ? 'Control+Shift+Space' : 'Control+Enter');
      pressed.push({ at: Date.now(), key: press.key, why: press.why, line: press.line });
    }
    await page.waitForTimeout(Math.max(0, trackWall(timeline.seconds) + 5_000 - Date.now()));
    await page.getByRole('button', { name: 'End', exact: true }).click();
    await page.waitForTimeout(5_000);

    // The call's timing log (numbers and codes only).
    const log = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith('kite.callTimings.'));
      const calls = JSON.parse(localStorage.getItem(key ?? '') ?? '[]') as Record<
        string,
        unknown
      >[];
      return calls[0] ?? null;
    });

    // Coverage of each scripted line, computed in the page: only numbers come back.
    const coverage = await page.evaluate(
      async (input: { lines: Line[]; startWall: number; sessionId: string }) => {
        const words = (text: string) =>
          text
            .toLowerCase()
            .replace(/[^a-z0-9' ]+/g, ' ')
            .split(/\s+/)
            .filter((word) => word.length > 0);
        const databases = await indexedDB.databases();
        const stored: {
          speaker: string;
          text: string;
          tStart: number;
          tEnd: number;
          sessionId: string;
        }[] = [];
        for (const info of databases) {
          if (!info.name) continue;
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(info.name!);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          if (db.objectStoreNames.contains('utterances')) {
            const all = await new Promise<unknown[]>((resolve, reject) => {
              const request = db.transaction('utterances').objectStore('utterances').getAll();
              request.onsuccess = () => resolve(request.result as unknown[]);
              request.onerror = () => reject(request.error);
            });
            for (const row of all as typeof stored)
              if (row.sessionId === input.sessionId) stored.push(row);
          }
          db.close();
        }
        return {
          storedLines: stored.length,
          lines: input.lines.map((line) => {
            const from = input.startWall + line.start * 1000 - 2_000;
            const to = input.startWall + line.end * 1000 + 2_000;
            const near = stored.filter(
              (row) => row.speaker === line.channel && row.tEnd >= from && row.tStart <= to,
            );
            const heard = new Set(near.flatMap((row) => words(row.text)));
            const said = words(line.text);
            const found = said.filter((word) => heard.has(word)).length;
            return {
              n: line.n,
              overlapping: near.length,
              recall: said.length === 0 ? 1 : Math.round((found / said.length) * 100) / 100,
            };
          }),
        };
      },
      { lines: timeline.lines, startWall, sessionId },
    );

    const result = {
      label,
      startWall,
      sockets,
      answers,
      pressed,
      pageErrors,
      coverage,
      log,
      lines: timeline.lines.map(({ text: _text, ...rest }) => rest),
    };
    writeFileSync(path.join(CALL_DIR, `result-${label}.json`), JSON.stringify(result), 'utf8');
    const lost = coverage.lines.filter((line) => line.overlapping === 0 || line.recall < 0.3);
    report(`${label} lines covered`, lost.length === 0, {
      lines: coverage.lines.length,
      lost: lost.length,
      stored: coverage.storedLines,
    });
    report(
      `${label} sockets`,
      sockets.every((socket) => socket.closedAt !== null),
      {
        sockets: sockets.length,
      },
    );
    report(`${label} answers`, true, {
      requests: answers.length,
      failed: answers.filter((answer) => answer.status >= 400).length,
    });
  } finally {
    await context.close();
  }
});
