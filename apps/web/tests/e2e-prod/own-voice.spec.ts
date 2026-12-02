/**
 * Production check of the personal voice assistant (ADR-0123 amended, ADR-0144): on your own, the user asks aloud
 * and presses Ctrl+Enter (or Ctrl+Shift+Space), and the user's own words are answered. As the test account, in
 * Playwright's Chromium: a session, Connect with a microphone that plays a spoken track (KITE_VOICE_WAV, made with
 * a Windows text-to-speech voice: no person's voice) and a near-silent shared tab (the other side is connected but
 * never speaks, like the Windows app's system sound with no one on the call), then for each spoken line a press
 * at the time the schedule says: right after the words end (the "You" words are then still grey or not shown yet),
 * or seconds later (final). For each press it reports: what the microphone's Deepgram socket had sent back by then
 * (interim and final word counts), what the transcript showed ("You" words, grey words), the press decision from
 * the call's timing trace, whether an answer request was sent with the whole line, and whether it streamed.
 * Numbers only, never words. Manual run only (never in CI): one fast-model request per press (under $0.01 in all).
 *
 * Run: KITE_VOICE_WAV=<track.wav> KITE_VOICE_SCHEDULE=<schedule.json> [KITE_VOICE_LABEL=before] [KITE_VOICE_THEM=hiss]
 *      pnpm --filter web exec playwright test -c tests/e2e-prod/playwright.config.ts own-voice.spec.ts
 * The shared tab plays digital silence (a computer playing nothing, as the desktop app hears it), or with
 * KITE_VOICE_THEM=hiss a faint hiss. In headless Chromium the captured tab carries some sound either way (see
 * voiceTrack.ts quietWav()), so Flux sometimes writes "Them" words and a run then answers the other side, by design.
 * The schedule has questions [{ q, words, start, end, key?, after? }] (s, in the track; key 'enter' (default) or
 * 'space' for Ctrl+Shift+Space; after = seconds after the line's end to press, default 0.3).
 */
import { readFileSync } from 'node:fs';
import { chromium, expect, test } from '@playwright/test';
import { createSession, report, sessionCard, signIn, testAccount } from './helpers';
import { bodyOf, installTrackMicrophone, quietWav, wordCount } from './voiceTrack';

/** Title of the "meeting" tab; Chromium auto-selects it when the page asks to share a tab. */
const THEM_TAB_TITLE = 'Kite own voice Them';

/** Where the page fetches the track from (answered by the test, never by the server). */
const TRACK_PATH = '/__kite-own-voice-test.wav';

/** One spoken line of the track and its press. */
interface Line {
  /** Its number. */
  q: number;
  /** How many words it has. */
  words: number;
  /** Speech start in the track, s. */
  start: number;
  /** Speech end in the track, s. */
  end: number;
  /** The key pressed: 'enter' (Ctrl+Enter, default) or 'space' (Ctrl+Shift+Space). */
  key?: 'enter' | 'space';
  /** Seconds after the line's end to press (default 0.3). */
  after?: number;
}

/** The parts of a Nova-3 Results message read here. */
interface NovaResults {
  /** The message type ('Results' for words). */
  type?: string;
  /** True for a final result, false for an interim one. */
  is_final?: boolean;
  /** The channel's alternatives. */
  channel?: {
    /** Alternatives, best first. */
    alternatives?: {
      /** The words (only checked for being empty; never kept). */
      transcript?: string;
    }[];
  };
}

/** What the transcript and the microphone socket showed at a press (counts only). */
interface AtPress {
  /** Words in the transcript's "You" bubbles. */
  youWords: number;
  /** Of those, grey (still being transcribed). */
  greyWords: number;
  /** Words in the transcript's "Them" bubbles (none expected: nobody else speaks). */
  themWords: number;
  /** Interim results with words the microphone socket had received. */
  interim: number;
  /** Final results with words it had received. */
  finals: number;
}

test('own voice: solo speech → press → answer', async () => {
  test.setTimeout(600_000);
  const wav = process.env.KITE_VOICE_WAV;
  const schedulePath = process.env.KITE_VOICE_SCHEDULE;
  if (!wav || !schedulePath) throw new Error('KITE_VOICE_WAV and KITE_VOICE_SCHEDULE are needed');
  const lines = (JSON.parse(readFileSync(schedulePath, 'utf8')) as { questions: Line[] }).questions;
  const label = process.env.KITE_VOICE_LABEL ?? 'run';

  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [
      '--use-fake-ui-for-media-stream',
      `--auto-select-tab-capture-source-by-title=${THEM_TAB_TITLE}`,
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  try {
    const track = readFileSync(wav);
    await context.route(`**${TRACK_PATH}`, (route) =>
      route.fulfill({ status: 200, contentType: 'audio/wav', body: track }),
    );
    await context.addInitScript(installTrackMicrophone, TRACK_PATH);
    const page = context.pages()[0] ?? (await context.newPage());
    // The microphone's transcript socket: Nova-3 on /v1/listen without diarize (the labeller has diarize=true;
    // the voice stream is Flux on /v2/listen). Counts of results with words only.
    const mic = { interim: 0, finals: 0, sockets: 0 };
    page.on('websocket', (socket) => {
      const url = new URL(socket.url());
      if (url.pathname !== '/v1/listen' || url.searchParams.get('diarize') === 'true') return;
      mic.sockets += 1;
      socket.on('framereceived', (frame) => {
        if (typeof frame.payload !== 'string') return;
        try {
          const message = JSON.parse(frame.payload) as NovaResults;
          if (message.type !== 'Results') return;
          if (!message.channel?.alternatives?.[0]?.transcript?.trim()) return;
          if (message.is_final) mic.finals += 1;
          else mic.interim += 1;
        } catch {
          // Not JSON: ignore.
        }
      });
    });
    // The answer requests: when, the mode, the question's word count, and the reply's status.
    const sent: { wall: number; mode: string; words: number; status: number | null }[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'POST' || !request.url().endsWith('/api/answer')) return;
      const body = bodyOf(request);
      const item = {
        wall: Date.now(),
        mode: body?.mode ?? '?',
        words: typeof body?.question === 'string' ? wordCount(body.question) : 0,
        status: null as number | null,
      };
      sent.push(item);
      void request.response().then((response) => {
        item.status = response?.status() ?? -1;
      });
    });

    await signIn(page, testAccount());
    await page.evaluate(() => {
      localStorage.setItem('kite.startInOverlay', 'off');
      localStorage.setItem('kite.trace', '1');
    });
    const company = `Own Voice Co ${Date.now().toString(36)}`;
    await createSession(page, { company, keyTerms: [] });
    await sessionCard(page, company).getByRole('button', { name: 'Start session' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Open in browser' }).click();
    await expect(page.getByText('Speech model ready')).toBeVisible({ timeout: 480_000 });
    const them = await context.newPage();
    // The shared tab plays near-silence: the other side is connected but nobody speaks (on your own).
    await them.setContent(
      `<title>${THEM_TAB_TITLE}</title><audio autoplay loop src="data:audio/wav;base64,${quietWav(process.env.KITE_VOICE_THEM === 'hiss' ? 20 : 0)}"></audio>`,
    );
    await page.bringToFront();
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByLabel('Live transcript')).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(4_000);
    const startWall = await page.evaluate(() =>
      (window as unknown as { __kiteVoiceStart: () => Promise<number> }).__kiteVoiceStart(),
    );

    /**
     * Counts the transcript's "You" words and grey words now (never the words themselves).
     *
     * @returns The counts.
     */
    const snapshot = async (): Promise<AtPress> => {
      const counts = await page.evaluate(() => {
        const count = (text: string) =>
          text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
        let youWords = 0;
        let greyWords = 0;
        let themWords = 0;
        for (const bubble of document.querySelectorAll('[aria-label="Them said"]')) {
          themWords += count(bubble.lastElementChild?.textContent ?? '');
        }
        for (const bubble of document.querySelectorAll('[aria-label="You said"]')) {
          const body = bubble.lastElementChild;
          youWords += count(body?.textContent ?? '');
          for (const grey of body?.querySelectorAll('.italic') ?? []) {
            greyWords += count(grey.textContent ?? '');
          }
        }
        return { youWords, greyWords, themWords };
      });
      return { ...counts, interim: mic.interim, finals: mic.finals };
    };

    const atPress: { line: Line; wall: number; seen: AtPress }[] = [];
    for (const line of lines) {
      const at = startWall + (line.end + (line.after ?? 0.3)) * 1000;
      const wait = at - Date.now();
      if (wait > 0) await page.waitForTimeout(wait);
      await page.bringToFront();
      const seen = await snapshot();
      const wall = Date.now();
      await page.keyboard.press(line.key === 'space' ? 'Control+Shift+Quote' : 'Control+Quote');
      atPress.push({ line, wall, seen });
    }
    // The last press's answer.
    await page.waitForTimeout(12_000);
    const end = await snapshot();
    await page.getByRole('button', { name: 'End', exact: true }).click();
    await page.waitForTimeout(2_000);

    // The call's timing trace: press decisions and notices (kinds only), and the answers' first words.
    const trace = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith('kite.callTimings.'));
      if (!key) return null;
      const calls = JSON.parse(localStorage.getItem(key) ?? '[]') as {
        trace?: [number, string, Record<string, unknown>][];
        answers?: {
          sentAt?: number;
          firstWordAt?: number | null;
          status?: string;
          trigger?: string;
          mode?: string;
        }[];
        lines?: {
          speaker: string;
          tStart: number;
          tEnd: number;
          finalAt: number;
          engine?: string;
        }[];
      }[];
      const call = calls[0];
      return {
        // The final lines' speakers and times (no words).
        lines: (call?.lines ?? []).map((line) => ({
          speaker: line.speaker,
          tStart: line.tStart,
          tEnd: line.tEnd,
          finalAt: line.finalAt,
          engine: line.engine ?? '',
        })),
        events: (call?.trace ?? [])
          .filter(([, kind]) => kind === 'press' || kind === 'press-decision' || kind === 'notice')
          .map(([at, kind, fields]) => ({
            at,
            kind,
            what: String(fields.decision ?? fields.trigger ?? fields.kind ?? ''),
          })),
        answers: (call?.answers ?? []).map((answer) => ({
          sentAt: answer.sentAt ?? 0,
          firstWordAt: answer.firstWordAt ?? null,
          status: answer.status ?? '',
          trigger: answer.trigger ?? '',
          mode: answer.mode ?? '',
        })),
      };
    });

    report(`${label} microphone socket`, mic.sockets > 0 && end.finals > 0, {
      sockets: mic.sockets,
      interim: end.interim,
      finals: end.finals,
      youWordsAtEnd: end.youWords,
      themWordsAtEnd: end.themWords,
    });
    // Each final line: speaker, engine and times in track seconds (where the words fell, and when they arrived).
    for (const line of trace?.lines ?? []) {
      const s = (wall: number) => ((wall - startWall) / 1000).toFixed(2);
      console.log(
        `  ${label} line ${line.speaker} ${line.engine} ${s(line.tStart)}-${s(line.tEnd)}s final at ${s(line.finalAt)}s`,
      );
    }
    // Each answer of the call: what asked, its mode and status, and when it was sent (codes and times only).
    for (const answer of trace?.answers ?? []) {
      const s = (wall: number) => ((wall - startWall) / 1000).toFixed(2);
      const first = answer.firstWordAt === null ? 'none' : `${s(answer.firstWordAt)}s`;
      console.log(
        `  ${label} answer ${answer.trigger} ${answer.mode} ${answer.status} sent at ${s(answer.sentAt)}s first word ${first}`,
      );
    }
    let answered = 0;
    for (const [index, press] of atPress.entries()) {
      const next = atPress[index + 1]?.wall ?? Number.POSITIVE_INFINITY;
      const decision = trace?.events.find(
        (event) =>
          event.kind === 'press-decision' && event.at >= press.wall - 50 && event.at < next,
      );
      const request = sent.find(
        (item) => item.mode === 'chat' && item.wall >= press.wall - 50 && item.wall < next,
      );
      // A press sent as the other person's question (mode 'answer') went to the wrong side.
      const asThem = sent.filter(
        (item) => item.mode === 'answer' && item.wall >= press.wall - 50 && item.wall < next,
      ).length;
      const streamed = request
        ? trace?.answers.find((answer) => Math.abs(answer.sentAt - request.wall) < 500)
        : undefined;
      const whole = request !== undefined && request.words >= press.line.words - 1;
      const ok = whole && request?.status === 200 && streamed?.firstWordAt != null;
      if (ok) answered += 1;
      report(
        `${label} q${press.line.q} ${press.line.key ?? 'enter'} +${press.line.after ?? 0.3}s`,
        ok,
        {
          youWordsAtPress: press.seen.youWords,
          greyWordsAtPress: press.seen.greyWords,
          themWordsAtPress: press.seen.themWords,
          micInterimAtPress: press.seen.interim,
          micFinalsAtPress: press.seen.finals,
          decision: decision ? 1 : 0,
          requestSent: request ? 1 : 0,
          sentAsThem: asThem,
          requestWords: request?.words ?? 0,
          spokenWords: press.line.words,
          status: request?.status ?? 0,
          firstWord: streamed?.firstWordAt != null ? 1 : 0,
          ...(request ? { pressToSentMs: request.wall - press.wall } : {}),
        },
      );
      // The decision's name is a fixed code (own-answer, own-none, own-answered), never the user's words.
      console.log(
        `  ${label} q${press.line.q} decision: ${decision?.what ?? 'none'}, answer: ${streamed?.status ?? 'none'}`,
      );
    }
    for (const event of trace?.events ?? []) {
      if (event.kind === 'notice') console.log(`  ${label} notice: ${event.what}`);
    }
    report(`${label} summary`, answered === atPress.length, { answered, presses: atPress.length });
    expect(answered).toBe(atPress.length);
  } finally {
    await context.close();
  }
});
