/**
 * Simulated calls (v1.1.0, item 27), run end to end with the real answer panel, transcript and overlay,
 * lines from the test and a mocked /api/answer; no sign-in, no spending:
 * a) an interview: a greeting, "say yes when ready", a garbled line, three real questions and a
 *    follow-up;
 * b) a coding round with a problem on screen;
 * c) a slide, a table, a code error and a screen that cannot be read;
 * d) a 40-minute call with silence gaps (hygiene prompts), echo and background speech;
 * e) v1.4 (ADR-0062) timelines with auto-answer on: a thinking pause, the user's "um" mid-question, a
 *    multi-part question asked again on one card, talk about the call, another language, and a remark.
 * Checks that the right questions are answered, with no duplicates; that panels, hotkeys and arrows
 * behave; and that the transcript is readable. Also the home panel and a keyboard pass (item 26).
 * ADR-0082: the overlay's one status bar carries the call's messages ("Still in a call?", the headphones
 * hint, listening paused); its Answer key replaces the removed Answer button; Clear and Ctrl+Backspace
 * clear the answers on both pages; and Ctrl+Alt+Enter is the screenshot and voice question ("Listening…" on the
 * status bar, Escape or a second press cancels, the spoken question is never a "You" line). ADR-0123: Ctrl+Enter
 * answers only the other person on a call (they spoke in the last two minutes), the user's own newest unanswered
 * speech on their own (amended 27 Nov 2026: greetings included, lines since the last answer joined into one); Ctrl+Shift+Space and the chat bar always answer the user; nothing answers the user's speech by
 * itself.
 * All text is invented.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { ANSWER_TYPE_LABELS, type AnswerRequest, type AnswerType } from '@kite/shared';
import { build } from 'esbuild';

/** apps/web. */
const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Every real answer the mocked /api/answer received, in order (warm-ups left out). */
const received: AnswerRequest[] = [];

/** What the mocked server replies to the next screenshot. */
let nextScreen: AnswerType = 'coding';

/** A coding answer in the item 7 shape, with code that runs. */
const CODING_REPLY = [
  'Count the vowels with one pass over the lower-cased text.',
  'Key steps:',
  '- Lower-case the text.',
  '- Count the characters in a set of vowels.',
  '```python',
  'def count_vowels(text):',
  '    return sum(c in "aeiou" for c in text.lower())',
  '',
  'print(count_vowels("Harbor"))',
  '```',
  'Complexity: O(n) time, O(1) space.',
  'Say: I walk the string once and count what is in the vowel set.',
].join('\n');

/** What each kind of screen is answered with. */
const SCREEN_REPLIES: Partial<Record<AnswerType, string>> = {
  coding: CODING_REPLY,
  codefix: [
    'An empty list makes the length zero, so it divides by zero.',
    '- Return zero when the list is empty.',
    '```python',
    'def average(values):',
    '    return sum(values) / len(values) if values else 0',
    '```',
    'Say: It fails on an empty list, so I check for that first.',
  ].join('\n'),
  slide: 'Renewal is on 1 December.\n- 128 seats\n- 6,656 dollars a month\nTip: Confirm the date.',
  table: 'Tickets fell every week.\n- 420 in week 1\n- 95 in week 4',
  unreadable: 'The screen is too blurred to read; share it again larger.',
};

/**
 * Reads a request body.
 *
 * @param req The request.
 * @returns The body text.
 */
async function bodyOf(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
}

/**
 * Serves the pages, the bundles and the mocked /api/answer.
 *
 * @param bundleDir Folder with the bundles.
 * @returns The server and its origin.
 */
async function serve(bundleDir: string): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    void (async () => {
      if (req.method === 'POST' && req.url === '/api/answer') {
        const request = JSON.parse(await bodyOf(req)) as AnswerRequest;
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const event = (name: string, data: unknown) =>
          res.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
        if (request.mode !== 'warm') {
          received.push(request);
          if (request.mode === 'screenshot') {
            event('meta', { meta: { type: nextScreen, target: 'call', source: 'general' } });
            event('delta', { text: SCREEN_REPLIES[nextScreen] ?? '' });
          } else if (/SLOWLY/.test(request.question ?? '')) {
            // Time to see the card before the first word.
            await new Promise((resolve) => setTimeout(resolve, 1_500));
            event('meta', { meta: { type: 'behavioural', target: 'call', source: 'docs' } });
            event('delta', { text: 'A slow answer arrives.\n- A short point.' });
          } else if (/GRONK|TUESDAY POTATO/.test(request.question ?? '')) {
            // Words the rules let through, or a second press on noise: Claude says it is noise.
            event('meta', { meta: { type: 'garbled', target: 'call', source: 'general' } });
          } else if (
            /NOTHING EVER/.test(request.question ?? '') ||
            (/OCTOPUS/.test(request.question ?? '') &&
              received.filter((item) => /OCTOPUS/.test(item.question ?? '')).length === 1)
          ) {
            // ADR-0144: the model says there is nothing to answer, with no text (the first time only for OCTOPUS).
            event('meta', { meta: { type: 'none', target: 'kite', source: 'general' } });
          } else {
            event('meta', { meta: { type: 'behavioural', target: 'call', source: 'docs' } });
            event('delta', {
              text: `Answer ${received.length} comes first.\n- A short point.\n- Another point.`,
            });
          }
        }
        event('done', {
          usage: {
            input_tokens: 10,
            output_tokens: 20,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 900,
          },
          ms: { auth: 1, toStreamOpen: 2, streamOpenToFirstText: 3, toFirstText: 4, total: 5 },
        });
        res.end();
        return;
      }
      if (req.url === '/harness/simcall.js' || req.url === '/harness/compact.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        res.end(readFileSync(path.join(bundleDir, path.basename(req.url))));
        return;
      }
      if (req.url === '/harness/simcall.css') {
        res.writeHead(200, { 'Content-Type': 'text/css' });
        res.end(readFileSync(path.join(bundleDir, 'simcall.css')));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      const script = req.url?.startsWith('/compact') ? 'compact' : 'simcall';
      res.end(
        '<!doctype html><html><head><meta charset="utf-8"><title>Paramount AI simulated call</title></head>' +
          `<body><div id="root"></div><script type="module" src="/harness/${script}.js"></script></body></html>`,
      );
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return { server, origin: `http://127.0.0.1:${port}` };
}

let bundleDir = '';
let server: Server | null = null;
let browser: Browser | null = null;
let origin = '';
let context: BrowserContext;
let page: Page;

test.beforeAll(async () => {
  bundleDir = mkdtempSync(path.join(tmpdir(), 'kite-sim-test-'));
  await build({
    entryPoints: [
      path.join(WEB_DIR, 'tests', 'integration', 'harness', 'simcall.tsx'),
      path.join(WEB_DIR, 'tests', 'integration', 'harness', 'compact.tsx'),
    ],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    outdir: bundleDir,
    tsconfig: path.join(WEB_DIR, 'tsconfig.json'),
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    alias: {
      'next/link': path.join(WEB_DIR, 'tests', 'integration', 'harness', 'next-link-stub.tsx'),
      'next/navigation': path.join(
        WEB_DIR,
        'tests',
        'integration',
        'harness',
        'next-navigation-stub.ts',
      ),
    },
    logLevel: 'error',
  });
  ({ server, origin } = await serve(bundleDir));
  browser = await chromium.launch();
});

test.beforeEach(async () => {
  received.length = 0;
  context = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
  page = await context.newPage();
});

test.afterEach(async () => {
  await context.close();
});

test.afterAll(async () => {
  await browser?.close();
  server?.close();
  if (bundleDir) rmSync(bundleDir, { recursive: true, force: true });
});

/**
 * Opens the call, and a clock for its lines: each one a few seconds after the last, ending now.
 *
 * @param view The view ('call' or 'desktop').
 * @param query Extra address parameters (Mac 1.8.1 / Windows 1.7.5: '&screens=2' for a shell that names screens).
 * @returns say(), which adds a line; press(), which waits for the answer panel to be free.
 */
async function openCall(view: 'call' | 'desktop' = 'call', query = '') {
  await page.goto(`${origin}/?view=${view}${query}`);
  await expect(page.getByRole('button', { name: 'Answer', exact: true }).first()).toBeVisible();
  await page.locator('body').click();
  let ago = 110;
  return {
    say: async (speaker: 'you' | 'them', text: string) => {
      ago -= 6;
      await page.evaluate(
        ([who, words, seconds]) =>
          window.kiteSim.say(who as 'you' | 'them', words as string, seconds as number),
        [speaker, text, ago] as const,
      );
    },
  };
}

/**
 * The questions asked so far, as the mocked server got them.
 *
 * @returns The questions.
 */
const questions = () => received.map((request) => request.question ?? '');

/**
 * The answers on screen.
 *
 * @returns Their cards.
 */
const cards = () => page.getByRole('region', { name: 'Answers', exact: true }).locator('article');

/**
 * ADR-0082: asks for an answer from the overlay, as its Answer key (Ctrl+Enter) does with the overlay
 * focused (bar 1 has no Answer button any more).
 *
 * @param overlay The overlay's page.
 * @returns When the key has been pressed.
 */
async function answerFromOverlay(overlay: Page): Promise<void> {
  await overlay.locator('body').click({ position: { x: 2, y: 2 } });
  await overlay.keyboard.press('Control+Enter');
}

test('a) interview: only real questions are answered, once each', async () => {
  const { say } = await openCall();
  // A greeting and an instruction: nothing to answer, and no request spent.
  await say('them', 'HI THANKS FOR JOINING TODAY');
  await say('you', 'THANKS FOR HAVING ME TODAY');
  await say('them', 'SAY YES WHEN READY');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('No question to answer yet', { exact: false })).toBeVisible();
  expect(received).toHaveLength(0);
  await expect(cards()).toHaveCount(0);

  // A garbled line: says so, and spends nothing; a second press asks, and Claude says it is noise.
  await say('you', 'YES I AM READY NOW');
  await say('them', 'GRONK BLIMP SPROCKET WIBBLE FLANGE');
  await page.keyboard.press('Control+Enter');
  const garbled = page.getByText("Didn't catch the question clearly", { exact: false });
  await expect(garbled).toBeVisible();
  expect(received).toHaveLength(0);
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => received.length).toBe(1);
  await expect(garbled).toBeVisible();
  await expect(cards()).toHaveCount(0);
  received.length = 0;

  // Words the rules cannot tell from a question: Claude's garbled type is the second net.
  await say('them', 'WHAT THE TUESDAY POTATO OF THE RIVER SINGS UNDER');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => received.length).toBe(1);
  await expect(garbled).toBeVisible();
  await expect(cards()).toHaveCount(0);
  received.length = 0;

  // Three real questions and a follow-up.
  const Q1 = 'TELL ME ABOUT A TIME YOU LED A MIGRATION';
  const Q2 = 'HOW DID YOU TEST THE NEW EXPORT';
  const Q3 = 'WHY DID YOU CHOOSE GO FOR IT';
  const FOLLOW_UP = 'AND HOW LONG DID THAT TAKE';
  await say('them', Q1);
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('heading', { name: 'Answer line' }).first()).toContainText(
    'Answer 1',
  );
  await say('you', 'YES SO LAST YEAR WE MOVED THE BILLING EXPORT');

  // "Give me a second" after it: Answer goes back to that question, and shows what is there.
  await say('them', 'GIVE ME A SECOND');
  await page.keyboard.press('Control+Enter');
  await expect(cards()).toHaveCount(1);
  expect(received).toHaveLength(1);

  for (const [index, question] of [Q2, Q3, FOLLOW_UP].entries()) {
    await say('them', question);
    await page.keyboard.press('Control+Enter');
    await expect(cards()).toHaveCount(index + 2);
    await expect.poll(() => received.length).toBe(index + 2);
    // Newest at the top of the list (the card under the answer is the one before).
    await expect(page.getByRole('heading', { name: 'Answer line' }).first()).toContainText(
      `Answer ${index + 2}`,
    );
  }
  expect(questions()).toEqual([Q1, Q2, Q3, FOLLOW_UP]);

  // The same question again within a minute is one entry, showing the newest answer.
  await say('them', 'AND HOW LONG DID THAT TAKE YOU');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => received.length).toBe(5);
  await expect(cards()).toHaveCount(4);
  await expect(page.getByRole('heading', { name: 'Answer line' }).first()).toContainText(
    'Answer 5',
  );

  // The arrows move between this call's questions.
  const selected = page.locator('article[aria-current="true"]');
  await expect(selected).toContainText('Answer 5');
  await page.keyboard.press('Control+Alt+ArrowLeft');
  await expect(selected).toContainText('Answer 3');
  await page.keyboard.press('Control+Alt+ArrowRight');
  await expect(selected).toContainText('Answer 5');

  // The transcript reads well: oldest first, named, questions marked, the noise out of the way.
  const transcript = page
    .getByRole('log', { name: 'Live transcript' })
    .or(page.getByLabel('Live transcript'));
  const bubbles = transcript.getByRole('listitem', { name: /said$/ });
  await expect(bubbles.first()).toContainText('Dana');
  await expect(bubbles.first()).toContainText('Hi thanks for joining today');
  await expect(transcript.getByRole('button', { name: /^Unclear speech/ })).toHaveText(
    'Unclear speech (1)',
  );
  await expect(transcript.getByRole('img', { name: 'Question' }).first()).toBeVisible();
  await expect(transcript.getByRole('button', { name: 'Answer this' }).first()).toBeVisible();

  // Pressing it on the greeting answers the greeting, because it was asked for.
  received.length = 0;
  await bubbles.first().hover();
  await bubbles.first().getByRole('button', { name: 'Answer this' }).click();
  await expect.poll(() => received.length).toBe(1);
  expect(questions()[0]).toMatch(/hi thanks for joining/i);

  // Clear transcript keeps the answers.
  const before = await cards().count();
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+Shift+Backspace');
  await expect(bubbles).toHaveCount(0);
  await expect(cards()).toHaveCount(before);

  // ADR-0123: Ctrl+Shift+Space answers the user's own last spoken question (ADR-0082 to ADR-0123 it listened
  // for a voice question; until 1.6.3 it opened the typed box): nothing listens and the box is not focused.
  await page.keyboard.press('Control+Shift+Space');
  await page.waitForTimeout(500);
  await expect(page.getByRole('button', { name: 'Stop listening' })).toHaveCount(0);
  await expect(page.getByLabel('Type a question')).not.toBeFocused();
});

test('b) coding round: a problem on screen gets the coding shape, from the screen alone (ADR-0107)', async () => {
  const { say } = await openCall('desktop');
  nextScreen = 'coding';
  const asked = 'OKAY HERE IS THE PROBLEM CAN YOU SOLVE THIS ONE';
  await say('them', asked);
  await page.keyboard.press('Control+Shift+Enter');
  await expect(cards()).toHaveCount(1);
  expect(received[0]!.mode).toBe('screenshot');
  expect(received[0]!.image).toMatch(/^data:image\/jpeg;base64,/);
  // ADR-0107 (19 Nov 2026): Ctrl+Shift+Enter answers the screen alone: no spoken question and no transcript
  // go with it (a "Them" line such as "Can you see it now?" used to become the question). Until ADR-0121 this
  // test still expected the line just said as the question, so it failed on main since ADR-0107.
  expect(received[0]!.screenOnly).toBe(true);
  expect(received[0]!.question).toBeUndefined();
  expect(JSON.stringify(received[0])).not.toContain(asked);

  const card = cards().first();
  await expect(card.getByRole('heading', { name: 'Answer line' })).toContainText(
    'one pass over the lower-cased text',
  );
  await expect(card.getByText('Key steps', { exact: true })).toBeVisible();
  await expect(
    card.getByRole('list', { name: 'Answer details' }).getByRole('listitem'),
  ).toHaveCount(2);
  await expect(card.locator('pre')).toContainText('def count_vowels');
  await expect(card.getByRole('button', { name: 'Copy code' })).toBeVisible();
  await expect(card.getByLabel('Complexity')).toContainText('O(n) time');
  await expect(card.getByLabel('How to say it')).toContainText('vowel set');
  // In the order of item 7.
  const order = await card.evaluate((element) => {
    const text = element.textContent ?? '';
    return ['Key steps', 'def count_vowels', 'Complexity:', 'I walk the string'].map((part) =>
      text.indexOf(part),
    );
  });
  expect(order.every((at) => at >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
});

test('Mac 1.8.1 / Windows 1.7.5: the card names the screen; "Wrong screen?" takes the next one on the same card', async () => {
  const { say } = await openCall('desktop', '&screens=2');
  nextScreen = 'slide';
  await say('them', 'WHAT DO YOU MAKE OF WHAT IS ON THE SCREEN');
  await page.keyboard.press('Control+Shift+Enter');
  await expect(cards()).toHaveCount(1);
  const card = cards().first();
  await expect(card.getByRole('heading', { name: 'Answer line' })).toContainText(
    'Renewal is on 1 December',
  );
  await expect(card.getByRole('img', { name: 'Screenshot this answer is about' })).toBeVisible();
  await expect(card.locator('[data-screen-name]')).toHaveText('Screen 1 of 2');
  nextScreen = 'table';
  await card.getByRole('button', { name: /Wrong screen/ }).click();
  // Asked again on the same card, screen-only like the first, from the other screen.
  await expect(cards()).toHaveCount(1);
  await expect(cards().first().locator('[data-screen-name]')).toHaveText('Screen 2 of 2');
  await expect(cards().first().getByRole('heading', { name: 'Answer line' })).toContainText(
    'Tickets fell every week',
  );
  expect(received.map((request) => request.mode)).toEqual(['screenshot', 'screenshot']);
  expect(received[1]!.screenOnly).toBe(true);
  expect(received[1]!.image).toMatch(/^data:image\/jpeg;base64,/);
});

test('an older desktop app (1.7.4 / 1.8.0): the screenshot card shows the thumbnail, no screen and no "Wrong screen?"', async () => {
  const { say } = await openCall('desktop');
  nextScreen = 'slide';
  await say('them', 'WHAT DO YOU MAKE OF WHAT IS ON THE SCREEN');
  await page.keyboard.press('Control+Shift+Enter');
  await expect(cards()).toHaveCount(1);
  const card = cards().first();
  await expect(card.getByRole('heading', { name: 'Answer line' })).toContainText(
    'Renewal is on 1 December',
  );
  await expect(card.getByRole('img', { name: 'Screenshot this answer is about' })).toBeVisible();
  await expect(card.locator('[data-screen-name]')).toHaveCount(0);
  await expect(card.getByRole('button', { name: /Wrong screen/ })).toHaveCount(0);
});

test('c) screens: each kind in its own shape, never merged', async () => {
  const { say } = await openCall('desktop');
  await say('them', 'WHAT DO YOU MAKE OF WHAT IS ON THE SCREEN');
  const KINDS: { type: AnswerType; words: string }[] = [
    { type: 'slide', words: 'Renewal is on 1 December' },
    { type: 'table', words: 'Tickets fell every week' },
    { type: 'codefix', words: 'divides by zero' },
    { type: 'unreadable', words: 'too blurred to read' },
  ];
  for (const [index, { type, words }] of KINDS.entries()) {
    nextScreen = type;
    await page.keyboard.press('Control+Shift+Enter');
    await expect(cards()).toHaveCount(index + 1);
    const card = cards().first();
    await expect(card.getByRole('heading', { name: 'Answer line' })).toContainText(words);
    await expect(card.getByLabel('About this answer')).toContainText(ANSWER_TYPE_LABELS[type]);
  }
  expect(received.map((request) => request.mode)).toEqual(new Array(4).fill('screenshot'));
  // The code error's corrected code is there; the unreadable screen is one line with nothing guessed.
  await expect(cards().first().getByRole('list', { name: 'Answer details' })).toHaveCount(0);
  await page.keyboard.press('Control+Alt+ArrowLeft');
  await expect(cards().nth(1).locator('pre')).toContainText('if values else 0');
  await expect(page.locator('article[aria-current="true"]')).toContainText('divides by zero');
});

test('d) a 40-minute call: hygiene prompts, echo, background speech', async () => {
  test.setTimeout(180_000);
  await context.clock.install();
  await page.goto(`${origin}/?view=call`);
  await expect(page.getByRole('button', { name: 'Answer', exact: true }).first()).toBeVisible();
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  // ADR-0118: bar 2, the transcript bar; the call's messages have their own line under it.
  const strip = overlay.getByRole('group', { name: 'Status bar' }).first();
  await expect(strip).toBeVisible();
  /**
   * The warning line's message with this key (statusLine.ts).
   *
   * @param key The message's key.
   * @returns Its locator.
   */
  const message = (key: string) => overlay.locator(`[data-status="${key}"]`);

  /**
   * Adds a line.
   *
   * @param speaker    Who spoke.
   * @param text       What they said.
   * @param secondsAgo When it ended.
   * @returns When the page has it.
   */
  const say = (speaker: 'you' | 'them', text: string, secondsAgo = 0) =>
    page.evaluate(
      ([who, words, seconds]) =>
        window.kiteSim.say(who as 'you' | 'them', words as string, seconds as number),
      [speaker, text, secondsAgo] as const,
    );

  await say('them', 'LET US START WITH THE PILOT RESULTS', 30);

  // Ten quiet minutes: asks.
  await context.clock.fastForward('10:30');
  await expect(message('still-here')).toContainText('Still in a call?');
  await message('still-here').getByRole('button', { name: 'Yes' }).click();
  await expect(message('still-here')).toHaveCount(0);

  // The other person speaks again; the speakers echo it three times; one real reply stays.
  const ECHOES = [
    'THE NIGHT SHIFT LIKED THE NEW ROUTES A LOT',
    'WE SAW FEWER LATE DELIVERIES IN THE NORTH',
    'THE DRIVERS ASKED FOR THE SAME PLAN AGAIN',
  ];
  for (const [index, line] of ECHOES.entries()) {
    const ago = 60 - index * 15;
    await say('them', line, ago);
    await say('you', line, ago - 1);
  }
  await say('you', 'THAT IS GOOD TO HEAR FROM THEM', 5);
  const transcript = page.getByLabel('Live transcript');
  await expect(transcript.getByRole('listitem', { name: 'You said' })).toHaveCount(1);
  // One hint, once, on the warning line (ADR-0082: short words; ADR-0118: its own line).
  await expect(message('headphones')).toHaveText(/Speakers echoing — use headphones/);
  await message('headphones').getByRole('button', { name: 'OK' }).click();
  await expect(message('headphones')).toHaveCount(0);

  // Background speech collapses, and it is not "someone on the call" for the transcript's sake.
  await say('them', 'GRONK BLIMP SPROCKET WIBBLE FLANGE', 4);
  await say('you', 'HMM BRR TSK PFFT SHH MM', 2);
  await expect(transcript.getByRole('button', { name: /^Unclear speech/ })).toHaveText(
    'Unclear speech (2)',
  );

  // The overlay's transcript panel shows the same, under bar 2 (ADR-0118). ADR-0085: it is open on a device's
  // first call (this fresh profile), so bar 2's level button offers to hide it.
  await expect(
    overlay.getByRole('button', { name: 'Close the full transcript', exact: true }),
  ).toBeVisible();
  await expect(
    overlay.getByRole('button', { name: 'Hide the transcript', exact: true }),
  ).toBeVisible();
  const panel = overlay.getByRole('region', { name: 'Transcript panel' });
  await expect(panel.getByLabel('Live transcript')).toContainText('Dana');
  await expect(panel.getByRole('button', { name: /^Unclear speech/ })).toBeVisible();

  // Thirty quiet minutes: pauses, once, with Resume. Until then the call is not lost.
  await context.clock.fastForward('31:00');
  await expect.poll(() => page.evaluate(() => window.kiteSim.pauses())).toBe(1);
  await overlay.getByRole('button', { name: 'Close the full transcript', exact: true }).click();
  await expect(message('paused')).toContainText('Listening is paused');
  await message('paused').getByRole('button', { name: 'Resume' }).click();
  await expect.poll(() => page.evaluate(() => window.kiteSim.resumes())).toBe(1);
  await expect(message('paused')).toHaveCount(0);

  // After all that, a question still gets its answer, in both views.
  received.length = 0;
  await say('them', 'WHAT WOULD THE NEXT STEP BE FOR THE PILOT');
  // ADR-0082: no Answer button on the overlay; its key does it.
  await answerFromOverlay(overlay);
  await expect.poll(() => received.length).toBe(1);
  await expect(overlay.getByRole('heading', { name: 'Answer line' })).toContainText('Answer 1');
  await expect(page.getByRole('heading', { name: 'Answer line' })).toContainText('Answer 1');
  // The timer has run the whole call.
  await expect(overlay.getByRole('timer', { name: 'Call time' })).toContainText(/^4\d:\d\d$/);
});

test('the overlay: panels open with an answer, the arrows move, Clear clears the answers (ADR-0082)', async () => {
  const { say } = await openCall();
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  const answerPanel = overlay.getByRole('region', { name: 'Latest answer' });
  // Closed until an answer starts.
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  await expect(answerPanel).toHaveCount(0);

  await say('them', 'HOW DID YOU TEST THE NEW EXPORT');
  await answerFromOverlay(overlay);
  await expect(answerPanel).toBeVisible();
  await expect(answerPanel.getByRole('heading', { name: 'Answer line' })).toContainText('Answer 1');
  await say('them', 'WHY DID YOU CHOOSE GO FOR IT');
  await answerFromOverlay(overlay);
  await expect(answerPanel.getByRole('heading', { name: 'Answer line' })).toContainText('Answer 2');

  await answerPanel.getByRole('button', { name: 'Previous question' }).click();
  await expect(answerPanel.getByRole('heading', { name: 'Answer line' })).toContainText('Answer 1');
  await answerPanel.getByRole('button', { name: 'Next question' }).click();
  await expect(answerPanel.getByRole('heading', { name: 'Answer line' })).toContainText('Answer 2');
  // Bar 1 keeps Exit on screen, at the narrowest width too (9 Nov 2026: one press ends the call, so
  // it is measured, not pressed).
  for (const width of [680, 560]) {
    await overlay.setViewportSize({ width, height: 452 });
    const exit = await overlay.getByRole('button', { name: 'End call' }).boundingBox();
    expect(exit!.x + exit!.width).toBeLessThanOrEqual(width);
  }
  await overlay.setViewportSize({ width: 680, height: 660 });

  // The question shows at once, with Thinking… and Stop, before the first word.
  await say('them', 'WHAT WOULD YOU DO SLOWLY AT THE START');
  await answerFromOverlay(overlay);
  await expect(answerPanel.getByText('Thinking…')).toBeVisible();
  await expect(answerPanel.getByLabel('Question', { exact: true })).toContainText(
    'What would you do slowly at the start',
  );
  await expect(answerPanel.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(answerPanel.getByRole('heading', { name: 'Answer line' })).toContainText(
    'A slow answer arrives',
  );
  await expect(answerPanel.getByRole('button', { name: 'Stop' })).toHaveCount(0);

  // ADR-0082: Clear clears the answers: none on the overlay, none in the call window, until the next one.
  await answerPanel.getByRole('button', { name: 'Clear answers' }).click();
  await expect(overlay.getByRole('heading', { name: 'Answer line' })).toHaveCount(0);
  await expect(cards()).toHaveCount(0);
  await say('them', 'HOW WOULD YOU ROLL IT OUT TO THE OTHER TEAMS');
  await answerFromOverlay(overlay);
  await expect(answerPanel.getByRole('heading', { name: 'Answer line' })).toContainText('Answer 4');
  await expect(cards()).toHaveCount(1);
  // Ctrl+Backspace does the same from the overlay's keyboard.
  await overlay.keyboard.press('Control+Alt+Backspace');
  await expect(overlay.getByRole('heading', { name: 'Answer line' })).toHaveCount(0);
  await expect(cards()).toHaveCount(0);
  await say('them', 'AND WHAT WOULD YOU MEASURE FIRST');
  await answerFromOverlay(overlay);
  await expect(answerPanel.getByRole('heading', { name: 'Answer line' })).toContainText('Answer 5');

  // Both panels at once: transcript above answer in a window under 600 CSS px (ADR-0119: from 600 they sit
  // side by side, whatever bar 1's width; 780 stacked here until then).
  await overlay.setViewportSize({ width: 560, height: 700 });
  // ADR-0085: the transcript was open from the start (a device's first call); the answer opened beside it.
  await expect(
    overlay.getByRole('button', { name: 'Close the full transcript', exact: true }),
  ).toBeVisible();
  const transcriptPanel = overlay.getByRole('region', { name: 'Transcript panel' });
  await expect(transcriptPanel).toBeVisible();
  await expect(answerPanel).toBeVisible();
  const [top, bottom] = await Promise.all([
    transcriptPanel.boundingBox(),
    answerPanel.boundingBox(),
  ]);
  expect(top!.y).toBeLessThan(bottom!.y);

  // Remembered next time the overlay opens.
  await overlay.reload();
  await expect(overlay.getByRole('region', { name: 'Transcript panel' })).toBeVisible();
  await expect(overlay.getByRole('region', { name: 'Latest answer' })).toBeVisible();
});

/**
 * v1.4 (ADR-0062): opens the call with auto-answer on, and a way to say a line that ends now.
 *
 * @returns speak(), which adds a line ending now; since(), the questions sent after a mark.
 */
async function openAutoCall() {
  await page.goto(`${origin}/?view=call&auto=1`);
  await expect(page.getByRole('button', { name: 'Answer', exact: true }).first()).toBeVisible();
  await page.locator('body').click();
  return {
    speak: async (speaker: 'you' | 'them', text: string, ms = 1_500, nonEnglish = false) => {
      await page.evaluate(
        ([who, words, duration, other]) =>
          window.kiteSim.speak(
            who as 'you' | 'them',
            words as string,
            duration as number,
            other as boolean,
          ),
        [speaker, text, ms, nonEnglish] as const,
      );
    },
    mark: () => received.length,
    since: (mark: number) => received.slice(mark).map((request) => request.question ?? ''),
  };
}

/**
 * Waits a while (real time: the auto-answer rules wait on the clock).
 *
 * @param ms How long.
 * @returns A promise that settles after the wait.
 */
const pause = (ms: number) => page.waitForTimeout(ms);

test('e) v1.4 timelines: whole questions, one answer each, no answers to talk about the call', async () => {
  const call = await openAutoCall();

  // 1. A thinking pause after a line that sounds cut off: no answer at 1.2 s; one, with both parts,
  //    after the rest.
  let mark = call.mark();
  await call.speak('them', 'COULD YOU WALK ME THROUGH THE MOST COMPLEX SYSTEM YOU HAVE BUILT AND');
  await pause(2_200);
  expect(call.since(mark)).toEqual([]);
  await call.speak('them', 'WHAT YOU WOULD CHANGE ABOUT IT TODAY');
  await expect.poll(() => call.since(mark).length, { timeout: 5_000 }).toBe(1);
  expect(call.since(mark)[0]).toContain('MOST COMPLEX SYSTEM');
  expect(call.since(mark)[0]).toContain('CHANGE ABOUT IT TODAY');
  await pause(2_000);
  expect(call.since(mark)).toHaveLength(1);

  // 2. The user's "um" in the middle does not cut the question in two.
  await call.speak('you', 'THAT WAS THE BILLING EXPORT REBUILD LAST YEAR', 3_000);
  mark = call.mark();
  await call.speak('them', 'TELL ME ABOUT A TIME A DEPLOYMENT WENT WRONG');
  await call.speak('you', 'UM', 300);
  await pause(400);
  await call.speak('them', 'AND HOW YOU FOUND THE CAUSE');
  await expect.poll(() => call.since(mark).length, { timeout: 5_000 }).toBe(1);
  expect(call.since(mark)[0]).toContain('DEPLOYMENT WENT WRONG');
  expect(call.since(mark)[0]).toContain('FOUND THE CAUSE');
  await pause(2_000);
  expect(call.since(mark)).toHaveLength(1);

  // 3. A multi-part question: the first part is answered, the second asks again on the same card.
  await call.speak('you', 'WE FOUND IT IN THE QUEUE METRICS AND ROLLED BACK', 3_000);
  mark = call.mark();
  const before = await cards().count();
  await call.speak('them', 'THREE QUICK THINGS FIRST HOW BIG IS THE TEAM');
  await expect.poll(() => call.since(mark).length, { timeout: 5_000 }).toBe(1);
  await call.speak('them', 'SECOND WHAT DOES YOUR ON CALL ROTATION LOOK LIKE');
  await expect.poll(() => call.since(mark).length, { timeout: 5_000 }).toBe(2);
  expect(call.since(mark)[1]).toContain('HOW BIG IS THE TEAM');
  expect(call.since(mark)[1]).toContain('ON CALL ROTATION');
  await expect(cards()).toHaveCount(before + 1);

  // 4. Talk about the call is never answered by itself.
  await call.speak('you', 'ABOUT TWELVE PEOPLE AND A WEEKLY ROTATION', 3_000);
  mark = call.mark();
  await call.speak('them', 'SORRY CAN YOU HEAR ME OKAY I THINK MY CONNECTION DROPPED FOR A SECOND');
  await pause(1_000);
  await call.speak('them', 'CAN YOU REPEAT THAT');
  await pause(3_500);
  expect(call.since(mark)).toEqual([]);

  // 5. Another language shows its mark and is never answered.
  await call.speak('them', 'MERA NAAM HAI PICHLE SAAL KAAM KAR RAHA', 2_500, true);
  await pause(3_500);
  expect(call.since(mark)).toEqual([]);
  await expect(page.getByText(/non-English speech/i).first()).toBeVisible();

  // 6. A remark after a question: pressing Answer shows the existing answer, no new request.
  await call.speak('them', 'WHY DO YOU WANT TO LEAVE YOUR CURRENT COMPANY');
  await expect.poll(() => call.since(mark).length, { timeout: 5_000 }).toBe(1);
  await call.speak('you', 'I WANT TO WORK ON LARGER SYSTEMS', 2_000);
  await call.speak('them', 'STOP SMIRKING');
  await pause(500);
  await page.keyboard.press('Control+Enter');
  await pause(1_500);
  expect(call.since(mark)).toHaveLength(1);
});

/**
 * Batch D (ADR-0079): opens a call on the cloud-transcription question rules.
 *
 * @param auto True to turn auto-answer on.
 * @returns turn(), which adds a line as cloud transcription gives it, and the saved answers' links.
 */
async function openNewestCall(auto: boolean) {
  await page.goto(`${origin}/?view=call&rules=newest${auto ? '&auto=1' : ''}`);
  await expect(page.getByRole('button', { name: 'Answer', exact: true }).first()).toBeVisible();
  await page.locator('body').click();
  return {
    turn: async (
      speaker: 'you' | 'them',
      text: string,
      options: { startAfterThemMs?: number; grey?: boolean; endOfTurn?: boolean } = {},
    ) => {
      await page.evaluate(
        ([who, words, extra]) =>
          window.kiteSim.turn(
            who as 'you' | 'them',
            words as string,
            extra as { startAfterThemMs?: number; grey?: boolean; endOfTurn?: boolean },
          ),
        [speaker, text, options] as const,
      );
    },
    saved: () => page.evaluate(() => window.kiteSim.saved()),
  };
}

test('f) Batch D, auto-answer off: no re-ask of a finished press, a press always answers, grey re-asked once in place', async () => {
  const call = await openNewestCall(false);
  let mark = received.length;
  const since = () => received.slice(mark).map((request) => request.question ?? '');

  // P0-B (D1): a press on finished words is not asked again when they go on into a new question.
  await call.turn('them', 'HOW WOULD YOU SCALE THE SERVICE?', { endOfTurn: true });
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => since().length, { timeout: 5_000 }).toBe(1);
  await call.turn('them', 'AND WHAT ABOUT CACHING?', { startAfterThemMs: 800, endOfTurn: true });
  await pause(1_500);
  expect(since()).toHaveLength(1);
  // P1-G: the press answers the new question, on its own card.
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => since().length, { timeout: 5_000 }).toBe(2);
  expect(since()[1]).toContain('CACHING');
  expect(since()[1]).not.toContain('SCALE');
  await expect(cards()).toHaveCount(2);

  // P0-B/P0-C: a press on grey words is asked again once, on the same card, when they finish the sentence.
  await call.turn('you', 'I WOULD ADD A READ THROUGH CACHE IN FRONT OF THE DATABASE');
  await pause(300);
  mark = received.length;
  await call.turn('them', 'TELL ME ABOUT THE TIME YOU', { grey: true });
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => since().length, { timeout: 5_000 }).toBe(1);
  // ADR-0147: they say the rest after the press (a line's end is when turn() sends it), so its words end well
  // after the press: they went on, and the card is asked again.
  await pause(1_000);
  await call.turn('them', 'TELL ME ABOUT THE TIME YOU LED A MIGRATION.', { endOfTurn: true });
  await expect.poll(() => since().length, { timeout: 5_000 }).toBe(2);
  expect(since()[1]).toContain('LED A MIGRATION');
  await expect(cards()).toHaveCount(3);
  // Never a second re-ask of the same card.
  await call.turn('them', 'WHAT WAS THE HARDEST PART?', { startAfterThemMs: 500, endOfTurn: true });
  await pause(1_500);
  expect(since()).toHaveLength(2);
  // P1-G: a press answers it, on its own card, without the finished sentence again.
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => since().length, { timeout: 5_000 }).toBe(3);
  expect(since()[2]).toContain('HARDEST PART');
  expect(since()[2]).not.toContain('MIGRATION');
  await expect(cards()).toHaveCount(4);
});

test('g) Batch D, auto-answer on: a re-ask that adds a new question gets a new card; the first is kept and saved', async () => {
  const call = await openNewestCall(true);
  const mark = received.length;
  const since = () => received.slice(mark).map((request) => request.question ?? '');
  const savedBefore = (await call.saved()).length;

  await call.turn('them', 'HOW WOULD YOU SCALE THE SERVICE?', { endOfTurn: true });
  await expect.poll(() => since().length, { timeout: 5_000 }).toBe(1);
  await expect(cards()).toHaveCount(1);
  await expect(cards().first()).toContainText('comes first');
  // The question goes on within 2 s of the first answer's speech: asked again, on a NEW card.
  await call.turn('them', 'AND WHAT ABOUT CACHING?', { startAfterThemMs: 1_000, endOfTurn: true });
  await expect.poll(() => since().length, { timeout: 5_000 }).toBe(2);
  expect(since()[1]).toContain('SCALE');
  expect(since()[1]).toContain('CACHING');
  await expect(cards()).toHaveCount(2);
  // Both answers are saved; the second is linked to the first (Review keeps them apart).
  await expect
    .poll(async () => (await call.saved()).slice(savedBefore), { timeout: 5_000 })
    .toEqual([{ rerunOf: false }, { rerunOf: true }]);
  // At most one re-ask per card.
  await call.turn('them', 'AND MONITORING?', { startAfterThemMs: 300, endOfTurn: true });
  await pause(1_500);
  expect(since().filter((question) => question.includes('SCALE'))).toHaveLength(2);
});

test('ADR-0082 / ADR-0123: Ctrl+Alt+Enter listens on the status bar, Escape cancels, and sends the screenshot with the spoken question', async () => {
  await openCall('desktop');
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  // ADR-0122: no message box until Chat opens the chat bar.
  await expect(overlay.getByLabel('Type a question')).toHaveCount(0);
  // ADR-0118: the warning line under bar 2 (no longer inside it).
  const listening = overlay.locator('[data-status="listening"]');
  const before = received.length;

  // Ctrl+Alt+Enter: the status bar says it is listening, with Cancel; no box opens.
  await overlay.locator('body').click({ position: { x: 2, y: 2 } });
  await overlay.keyboard.press('Control+Alt+Enter');
  await expect(listening).toContainText('Listening… (Esc cancels)');
  await expect(listening.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await expect(overlay.getByRole('textbox')).toHaveCount(0);
  // Escape cancels: what is said afterwards is not sent.
  await overlay.keyboard.press('Escape');
  await expect(listening).toHaveCount(0);
  await page.evaluate(() => window.kiteSim.dictate('THIS MUST NOT BE SENT'));
  await overlay.waitForTimeout(1_700);
  expect(received.length).toBe(before);

  // Pressed again while listening, it cancels too; so does the status bar's Cancel.
  await overlay.keyboard.press('Control+Alt+Enter');
  await expect(listening).toBeVisible();
  await overlay.keyboard.press('Control+Alt+Enter');
  await expect(listening).toHaveCount(0);
  await overlay.keyboard.press('Control+Alt+Enter');
  await listening.getByRole('button', { name: 'Cancel' }).click();
  await expect(listening).toHaveCount(0);

  // Spoken: a screenshot first, then the spoken question; both go together, never as a "You" line.
  await overlay.locator('body').click({ position: { x: 2, y: 2 } });
  await overlay.keyboard.press('Control+Alt+Enter');
  await expect(listening).toBeVisible();
  await page.evaluate(() => window.kiteSim.dictate('WHAT IS ON MY SCREEN'));
  await expect.poll(() => received.length, { timeout: 4_000 }).toBe(before + 1);
  expect(received.at(-1)!.question).toBe('WHAT IS ON MY SCREEN');
  expect(received.at(-1)!.mode).toBe('screenshot');
  expect(received.at(-1)!.image).toMatch(/^data:image\/jpeg;base64,/);
  await expect(page.getByLabel('Live transcript')).not.toContainText(/on my screen/i);
  // ADR-0123: the user's own words: "Your question:" on the overlay's card.
  await expect(overlay.locator('[data-question-label="yours"]')).toHaveText('Your question:');
});

test('ADR-0123: on a call Ctrl+Enter answers only them, even after you ask aloud; Ctrl+Shift+Space and Chat answer you', async () => {
  const { say } = await openCall('desktop');
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();

  // They ask: the hint says Ctrl+Enter answers them, and it does.
  await say('them', 'WHAT WOULD YOU CHANGE IN YOUR LAST PROJECT?');
  await expect(overlay.locator('[data-press-hint="them"]')).toBeVisible();
  await answerFromOverlay(overlay);
  await expect.poll(() => received.length).toBe(1);
  expect(received[0]!.mode).toBe('answer');
  expect(received[0]!.question).toMatch(/LAST PROJECT/);
  await expect(overlay.locator('[data-question-label="theirs"]')).toHaveText('Question:');

  // I ask aloud during the call: Ctrl+Enter still answers them (the earlier card), never my words.
  await say('you', 'HOW LONG SHOULD MY ANSWER TO THAT BE?');
  await expect(overlay.locator('[data-press-hint="them"]')).toBeVisible();
  await answerFromOverlay(overlay);
  await overlay.waitForTimeout(800);
  expect(questions().some((question) => /HOW LONG SHOULD MY ANSWER/.test(question))).toBe(false);
  expect(received.every((request) => request.mode === 'answer')).toBe(true);

  // Ctrl+Shift+Space: my own last spoken question, as mine (mode chat, "Your question:").
  await overlay.keyboard.press('Control+Shift+Space');
  await expect.poll(() => received.at(-1)?.question).toBe('HOW LONG SHOULD MY ANSWER TO THAT BE?');
  expect(received.at(-1)!.mode).toBe('chat');
  await expect(overlay.locator('[data-question-label="yours"]')).toHaveText('Your question:');
  // It does not listen for a new voice question any more.
  await expect(overlay.locator('[data-status="listening"]')).toHaveCount(0);

  // Chat during the call: a typed private question.
  await overlay.getByRole('button', { name: 'Chat', exact: true }).click();
  const box = overlay.getByRole('textbox', { name: 'Type a question' });
  await box.click();
  await box.fill('WHAT IS A GOOD FOLLOW-UP QUESTION?');
  await box.press('Enter');
  await expect.poll(() => received.at(-1)?.question).toBe('WHAT IS A GOOD FOLLOW-UP QUESTION?');
  expect(received.at(-1)!.mode).toBe('chat');
});

test('ADR-0123: on your own Ctrl+Enter answers your newest words once (two lines joined); the hint follows the 2-minute window', async () => {
  await openCall('desktop');
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  const hint = (who: 'them' | 'you') => overlay.locator(`[data-press-hint="${who}"]`);

  // They last spoke 119 s ago: still on the call. A second later it is two minutes: on your own.
  await page.evaluate(() => window.kiteSim.say('them', 'TELL ME ABOUT YOUR TEAM.', 119));
  await expect(hint('them')).toBeVisible();
  await expect(hint('you')).toBeVisible({ timeout: 5_000 });

  // ADR-0123 amended: two lines in a row (a question, then ordinary talk) are one turn: one answer covering both.
  await page.evaluate(() =>
    window.kiteSim.say('you', 'EXPLAIN THE CAP THEOREM IN TWO SENTENCES.', 10),
  );
  await page.evaluate(() => window.kiteSim.say('you', 'OKAY THAT MAKES SENSE.', 2));
  await answerFromOverlay(overlay);
  await expect
    .poll(() => received.at(-1)?.question)
    .toBe('EXPLAIN THE CAP THEOREM IN TWO SENTENCES. OKAY THAT MAKES SENSE.');
  const joined = received.length;
  expect(received.at(-1)!.mode).toBe('chat');
  await expect(overlay.locator('[data-question-label="yours"]')).toHaveText('Your question:');

  // Nothing new said: the same card again, no second request (Ctrl+Enter or Ctrl+Shift+Space).
  await answerFromOverlay(overlay);
  await overlay.keyboard.press('Control+Shift+Space');
  await overlay.waitForTimeout(800);
  expect(received.length).toBe(joined);

  // A greeting is answered too (on your own everything said is for the assistant), and only the new words go.
  await page.evaluate(() => window.kiteSim.say('you', 'HEY THERE.', 1));
  await answerFromOverlay(overlay);
  await expect.poll(() => received.at(-1)?.question).toBe('HEY THERE.');
  expect(received.length).toBe(joined + 1);
  expect(received.at(-1)!.mode).toBe('chat');

  // They speak again: back on the call, and Ctrl+Enter answers them.
  await page.evaluate(() => window.kiteSim.speak('them', 'WHAT IS YOUR NOTICE PERIOD?', 1_500));
  await expect(hint('them')).toBeVisible();
  await answerFromOverlay(overlay);
  await expect.poll(() => received.at(-1)?.question ?? '').toMatch(/NOTICE PERIOD/);
  expect(received.at(-1)!.mode).toBe('answer');
});

test('ADR-0123: with no other side at all, Ctrl+Enter answers you; with nothing asked it says so and sends nothing', async () => {
  await openCall('desktop');
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  await expect(overlay.locator('[data-press-hint="you"]')).toBeVisible();
  await answerFromOverlay(overlay);
  await expect(page.getByText(/Nothing of yours to answer yet/).first()).toBeVisible();
  expect(received.length).toBe(0);
  await page.evaluate(() => window.kiteSim.speak('you', 'WHAT IS A MONAD?', 1_200));
  await answerFromOverlay(overlay);
  await expect.poll(() => received.at(-1)?.question).toBe('WHAT IS A MONAD?');
  expect(received.at(-1)!.mode).toBe('chat');
  // ADR-0123 amended: Ctrl+Shift+Space on your own answers what was said since, small talk included.
  await page.evaluate(() => window.kiteSim.speak('you', 'GOOD MORNING.', 1_000));
  await overlay.keyboard.press('Control+Shift+Space');
  await expect.poll(() => received.at(-1)?.question).toBe('GOOD MORNING.');
  expect(received.at(-1)!.mode).toBe('chat');
  expect(received.length).toBe(2);
});

test('ADR-0144: on your own, words written from a silent other side do not turn Ctrl+Enter to them; real speech does', async () => {
  await openCall('desktop', '&hearing=1');
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  const hint = (who: 'them' | 'you') => overlay.locator(`[data-press-hint="${who}"]`);
  const level = (channel: 'you' | 'them', value: number) =>
    page.evaluate(([who, at]) => window.kiteSim.level(who as 'you' | 'them', at as number), [
      channel,
      value,
    ] as const);

  // The other side is connected but silent (its meter reads 0), and the speech engine still writes words for it
  // (Flux did on production, 30 Nov 2026). Then I ask aloud: Ctrl+Enter answers me, not those words.
  await level('them', 0);
  await page.evaluate(() => window.kiteSim.turn('them', 'YES SARAH YOU ARE THERE.'));
  await level('you', 0.6);
  await page.evaluate(() => window.kiteSim.turn('you', 'WHAT IS THE CAPITAL OF FRANCE?'));
  await expect(hint('you')).toBeVisible();
  await page.locator('body').click();
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => received.at(-1)?.question).toBe('WHAT IS THE CAPITAL OF FRANCE?');
  expect(received.at(-1)!.mode).toBe('chat');
  expect(questions().some((question) => /SARAH/.test(question))).toBe(false);

  // The other side really speaks (sound on their meter): on a call, Ctrl+Enter answers them, as before.
  await level('them', 0.5);
  await page.evaluate(() => window.kiteSim.turn('them', 'WHAT IS YOUR NOTICE PERIOD?'));
  await level('them', 0.4);
  await expect(hint('them')).toBeVisible();
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => received.at(-1)?.question ?? '').toMatch(/NOTICE PERIOD/);
  expect(received.at(-1)!.mode).toBe('answer');
});

test('ADR-0144: on your own, a press right after you speak waits for your words (none shown yet, then grey) and answers them', async () => {
  await openCall('desktop', '&hearing=1');
  // The presses come from the overlay, as the desktop app's keys do.
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  // No sound on the microphone: a press with nothing said says so at once and sends nothing, as before.
  await answerFromOverlay(overlay);
  await expect(page.getByText(/Nothing of yours to answer yet/).first()).toBeVisible();
  expect(received.length).toBe(0);

  // I say "Hey there." and press at once: the microphone heard me, but no word is transcribed yet. Grey words
  // come 0.6 s later and the finished line 0.4 s after that: the press waits and answers the whole line, once.
  await page.evaluate(() => window.kiteSim.level('you', 0.6));
  await answerFromOverlay(overlay);
  await page.waitForTimeout(600);
  expect(received.length).toBe(0);
  await page.evaluate(() => window.kiteSim.turn('you', 'HEY', { grey: true }));
  await page.waitForTimeout(400);
  await page.evaluate(() => window.kiteSim.turn('you', 'HEY THERE.'));
  await expect.poll(() => received.at(-1)?.question).toBe('HEY THERE.');
  expect(received.at(-1)!.mode).toBe('chat');
  expect(received.length).toBe(1);
  await expect(page.getByText(/Nothing of yours to answer yet/)).toHaveCount(0);

  // After an answer, a new short question and a press right away: the new words are answered (before ADR-0144
  // the press found nothing new yet and showed the earlier card again).
  await page.evaluate(() => window.kiteSim.level('you', 0.6));
  await overlay.locator('body').click({ position: { x: 2, y: 2 } });
  await overlay.keyboard.press('Control+Shift+Space');
  await page.waitForTimeout(700);
  await page.evaluate(() => window.kiteSim.turn('you', 'WHAT IS A MONAD?'));
  await expect.poll(() => received.at(-1)?.question).toBe('WHAT IS A MONAD?');
  expect(received.at(-1)!.mode).toBe('chat');
  expect(received.length).toBe(2);
});

test('ADR-0144: your own question answered "nothing to answer" is asked again once, silently; a second one is dropped', async () => {
  await openCall('desktop');
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  // The first reply is "none" with no text: asked again, and the second reply is shown on the card.
  await page.evaluate(() =>
    window.kiteSim.speak('you', 'TELL ME A FUN FACT ABOUT OCTOPUS.', 1_200),
  );
  await answerFromOverlay(overlay);
  await expect.poll(() => received.length).toBe(2);
  expect(received.every((request) => request.mode === 'chat')).toBe(true);
  expect(received.map((request) => request.question)).toEqual([
    'TELL ME A FUN FACT ABOUT OCTOPUS.',
    'TELL ME A FUN FACT ABOUT OCTOPUS.',
  ]);
  await expect(overlay.getByText('Answer 2 comes first.')).toBeVisible();
  await expect(page.getByText(/Nothing to answer/)).toHaveCount(0);

  // "None" both times: dropped with the notice, after one retry only.
  await page.evaluate(() => window.kiteSim.speak('you', 'NOTHING EVER COMES BACK.', 1_200));
  await answerFromOverlay(overlay);
  await expect.poll(() => received.length).toBe(4);
  await overlay.waitForTimeout(800);
  expect(received.length).toBe(4);
});

test('ADR-0123: nothing ever answers your own speech by itself, even with auto-answer on', async () => {
  await page.goto(`${origin}/?view=desktop&auto=1`);
  await expect(page.getByRole('button', { name: 'Answer', exact: true }).first()).toBeVisible();
  // Their question is auto-answered, as before.
  await page.evaluate(() => window.kiteSim.speak('them', 'WHAT IS YOUR NOTICE PERIOD?', 1_500));
  await expect.poll(() => received.length, { timeout: 8_000 }).toBeGreaterThan(0);
  expect(received.at(-1)!.mode).toBe('answer');
  // Mine never is: on the call, and on my own.
  await page.evaluate(() => window.kiteSim.speak('you', 'WHAT SHOULD I SAY ABOUT SALARY?', 1_500));
  await page.waitForTimeout(4_000);
  await page.evaluate(() => window.kiteSim.say('them', 'OKAY.', 200));
  await page.evaluate(() =>
    window.kiteSim.speak('you', 'EXPLAIN HOW TO NEGOTIATE A RAISE.', 1_500),
  );
  await page.waitForTimeout(4_000);
  expect(questions().some((question) => /SALARY|NEGOTIATE/.test(question))).toBe(false);
  expect(received.every((request) => request.mode === 'answer')).toBe(true);
});

test('ADR-0121: a screenshot voice question the user talks over sends the image once', async () => {
  await openCall('desktop');
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  const listening = overlay.locator('[data-status="listening"]');
  const before = received.length;

  // Ctrl+Alt+Enter: a screenshot, then the question in two utterances. The second comes within the hold
  // (0.3 s) of the first, which is what cancels a held answer (ADR-0101).
  await overlay.locator('body').click({ position: { x: 2, y: 2 } });
  await overlay.keyboard.press('Control+Alt+Enter');
  await expect(listening).toBeVisible();
  // 150 ms apart, as speech arrives: the held answer of the first part has been sent by then.
  await page.evaluate(async () => {
    window.kiteSim.dictate('WHAT DOES THIS');
    await new Promise((resolve) => setTimeout(resolve, 150));
    window.kiteSim.dictate('ERROR MEAN');
  });
  await expect
    .poll(() => received.slice(before).filter((request) => request.image).length, {
      timeout: 4_000,
    })
    .toBeGreaterThan(0);
  // Time for any other request to arrive.
  await overlay.waitForTimeout(1_000);
  const withImage = received.slice(before).filter((request) => request.image);
  // Before ADR-0121 the first, cancelled attempt was sent (and billed) with the image too: two requests.
  expect(withImage.map((request) => request.question)).toEqual(['WHAT DOES THIS ERROR MEAN']);
  expect(withImage[0]!.mode).toBe('screenshot');
  await expect(overlay.getByRole('heading', { name: 'Answer line' })).toBeVisible();
});

test('keyboard pass: every control of the overlay and the panel can be reached and used', async () => {
  const { say } = await openCall();
  const overlay = await context.newPage();
  await overlay.goto(`${origin}/compact-harness`);
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible();
  await say('them', 'HOW DID YOU TEST THE NEW EXPORT');
  await answerFromOverlay(overlay);
  await expect(overlay.getByRole('region', { name: 'Latest answer' })).toBeVisible();

  /**
   * Tabs through a page until focus comes back round.
   *
   * @param target The page.
   * @returns What each stop is called, and whether it showed a focus ring.
   */
  const tabStops = async (target: Page) => {
    await target.locator('body').click({ position: { x: 2, y: 2 } });
    const stops: { name: string; ring: boolean }[] = [];
    for (let i = 0; i < 40; i += 1) {
      await target.keyboard.press('Tab');
      const stop = await target.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        if (!element || element === document.body) return null;
        const style = getComputedStyle(element);
        return {
          name:
            element.getAttribute('aria-label') ??
            element.textContent?.trim().slice(0, 30) ??
            element.tagName,
          ring: style.boxShadow !== 'none' || style.outlineStyle !== 'none',
        };
      });
      if (!stop) continue;
      if (stops.some((seen) => seen.name === stop.name)) break;
      stops.push(stop);
    }
    return stops;
  };
  const stops = await tabStops(overlay);
  const names = stops.map((stop) => stop.name);
  // ADR-0082: no Answer or Screenshot buttons; the status bar's controls follow bar 1's. ADR-0122: Chat is
  // back on bar 1, reachable by the keyboard.
  expect(names).not.toContain('Answer');
  expect(names).toContain('Chat');
  for (const expected of [
    'Auto answer',
    'Overlay menu',
    'Exit: end call',
    // ADR-0085: the transcript panel is open on a device's first call, so its level button hides it.
    'Hide the transcript',
    'Clear transcript',
    'Clear answers',
    'Copy the answer',
    'Good answer',
  ]) {
    expect(names.join(' | '), expected).toContain(expected);
  }
  for (const stop of stops) expect(stop.ring, `${stop.name} shows where focus is`).toBe(true);

  // A key can open the menu, and Escape closes it.
  await overlay.getByRole('button', { name: 'Overlay menu' }).focus();
  await overlay.keyboard.press('Enter');
  await expect(overlay.getByRole('group', { name: 'Overlay settings' })).toBeVisible();
  await overlay.keyboard.press('Escape');
  await expect(overlay.getByRole('group', { name: 'Overlay settings' })).toHaveCount(0);

  // Exit can be reached and pressed from the keyboard (web 9 Nov 2026: one press ends the call, so it is
  // checked last, on the button itself).
  await overlay.getByRole('button', { name: 'End call' }).focus();
  await expect(overlay.getByRole('button', { name: 'End call' })).toBeFocused();
});
