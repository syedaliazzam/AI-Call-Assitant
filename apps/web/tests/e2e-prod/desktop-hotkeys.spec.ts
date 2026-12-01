/**
 * Desktop hotkeys on the real Windows app (live-reliability investigation, 30 Nov 2026): the installed Paramount AI
 * program (KITE_INSTALLED_EXE, e.g. Windows 1.7.6) with a temporary profile, signed in as the end-to-end TEST
 * account, against production. Real key presses come from Windows itself (harness/realKeys.ps1, keybd_event), sent
 * only while the test's own "target" window (the stand-in for a meeting app) or a Paramount AI window is in front.
 * For every key of the table it records whether the shell holds it (globalShortcut.isRegistered), whether a press
 * reaches the call page (a second onHotkey listener) or does its overlay action, and, for the answer keys, what the
 * press decided (the call's timing trace) and whether an answer request went out. Lifecycle steps: call start,
 * presses with another app in front, the overlay hidden and shown, quick presses while switching apps, End, a second
 * call in the same app run, another app holding Ctrl+Enter at call start and letting it go mid-call, and a reload
 * of the call window.
 * Not covered (cannot be done on this machine without harm): sleep and wake, Bluetooth device changes. Screenshot
 * keys are checked for registration only (a press would send this computer's real screen to the answer model).
 * "Them" is this computer's real sound (kept quiet), so Ctrl+Enter answers the user's own words (ADR-0123).
 * Prints numbers and codes only; results go to eval-results/desktop-hotkeys/result.json (git-ignored).
 * Run: KITE_INSTALLED_EXE="%LOCALAPPDATA%\Programs\kite\Paramount AI.exe"
 *      pnpm --filter web exec playwright test -c tests/e2e-prod/playwright.config.ts desktop-hotkeys.spec.ts
 * Covers: apps/desktop/src/hotkeys.ts, main.ts (did-navigate, closed); apps/web/src/platform/desktop.ts onHotkey;
 *         features/live/LiveAnswers.tsx and useLiveAnswers.ts (press handling).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { RECORDINGS, report, signIn, testAccount, WEB_DIR } from './helpers';

/** The program under test. */
const PROGRAM = process.env.KITE_INSTALLED_EXE;

/** The key helper. */
const KEYS_SCRIPT = path.join(WEB_DIR, 'tests', 'e2e-prod', 'harness', 'realKeys.ps1');

/** Where results go (git-ignored). */
const OUT_DIR = path.join(WEB_DIR, 'eval-results', 'desktop-hotkeys');

/** A fresh profile folder for this run. */
const PROFILE_DIR = mkdtempSync(path.join(tmpdir(), 'kite-hotkeys-'));

/** The invented session. */
const SESSION = { id: randomUUID(), company: `Hotkey Test Co ${Date.now().toString(36)}` };

/** Windows keys of each action, as realKeys.ps1 names them. */
const KEYS: Record<string, string> = {
  answer: 'ctrl+enter',
  screenshot: 'ctrl+shift+enter',
  chat: 'ctrl+shift+space',
  'screenshot-send': 'ctrl+alt+enter',
  'clear-transcript': 'ctrl+shift+backspace',
  clear: 'ctrl+backspace',
  prev: 'ctrl+left',
  next: 'ctrl+right',
  'zoom-in': 'ctrl+=',
  'zoom-out': 'ctrl+-',
  'zoom-reset': 'ctrl+0',
  'overlay-toggle': 'ctrl+alt+y',
  'script-bar': 'ctrl+alt+s',
  'click-through': 'ctrl+alt+x',
  record: 'ctrl+alt+r',
  'overlay-spot-left': 'ctrl+shift+left',
  'overlay-spot-right': 'ctrl+shift+right',
  'overlay-row-top': 'ctrl+shift+up',
  'overlay-row-bottom': 'ctrl+shift+down',
  'overlay-up': 'ctrl+alt+shift+up',
  'overlay-down': 'ctrl+alt+shift+down',
  'overlay-left': 'ctrl+alt+shift+left',
  'overlay-right': 'ctrl+alt+shift+right',
  'ask-kite': 'ctrl+alt+k',
};

/** Electron accelerators of the same actions (the shell's table on Windows). */
const ACCELERATORS: Record<string, string> = Object.fromEntries(
  Object.entries(KEYS).map(([action, keys]) => [
    action,
    keys
      .split('+')
      .map((part) =>
        part === 'ctrl'
          ? 'CommandOrControl'
          : part === 'alt'
            ? 'Alt'
            : part === 'shift'
              ? 'Shift'
              : part === 'enter'
                ? 'Enter'
                : part === 'space'
                  ? 'Space'
                  : part === 'backspace'
                    ? 'Backspace'
                    : part.length === 1
                      ? part.toUpperCase()
                      : part[0]!.toUpperCase() + part.slice(1),
      )
      .join('+'),
  ]),
);

let app: ElectronApplication;
let panel: Page;
let target: ChildProcess | null = null;
/** Everything recorded, written at the end. */
const results: Record<string, unknown>[] = [];

/**
 * Presses keys for real.
 *
 * @param keys        The combination, e.g. 'ctrl+enter'.
 * @param focusTarget True to bring the target window to the front first.
 * @returns 'target' or 'kite' (where it was sent), or 'blocked'.
 */
function pressKeys(keys: string, focusTarget: boolean): string {
  const run = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      KEYS_SCRIPT,
      '-Mode',
      'send',
      '-Keys',
      keys,
      ...(focusTarget ? ['-FocusTarget'] : []),
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  const out = run.stdout.trim();
  return out.startsWith('SENT:') ? out.slice(5) : 'blocked';
}

/**
 * Which of the table's keys the shell holds now.
 *
 * @returns accelerator → registered.
 */
async function held(): Promise<Record<string, boolean>> {
  return app.evaluate(({ globalShortcut }, accelerators) => {
    const out: Record<string, boolean> = {};
    for (const [action, accelerator] of Object.entries(accelerators)) {
      out[action] = globalShortcut.isRegistered(accelerator);
    }
    return out;
  }, ACCELERATORS);
}

/**
 * The windows' state.
 *
 * @returns Path, visibility and bounds of each.
 */
function windows() {
  return app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      path: new URL(window.webContents.getURL() || 'about:blank').pathname,
      visible: window.isVisible(),
      minimized: window.isMinimized(),
      focused: window.isFocused(),
      bounds: window.getBounds(),
    })),
  );
}

/**
 * The call window's page.
 *
 * @returns It, or undefined.
 */
function callPage(): Page | undefined {
  return app.windows().find((window) => window.url().includes('/live/'));
}

/**
 * The overlay's page.
 *
 * @returns It, or undefined.
 */
function overlayPage(): Page | undefined {
  return app.windows().find((window) => window.url().includes('/compact/'));
}

/**
 * Adds a second hotkey listener to the call page, which records each action it receives (actions only).
 *
 * @param page The call page.
 */
async function listen(page: Page): Promise<void> {
  await page.evaluate(() => {
    const scope = window as unknown as {
      /** The actions received, with when. */
      __hk?: [number, string][];
      /** The shell's bridge (only onHotkey is used). */
      kiteDesktop: {
        /** Adds a hotkey listener; returns a function that removes it. */
        onHotkey: (handler: (action: string) => void) => () => void;
      };
    };
    if (scope.__hk) return;
    const list: [number, string][] = [];
    scope.__hk = list;
    scope.kiteDesktop.onHotkey((action) => list.push([Date.now(), action]));
  });
}

/**
 * The actions the call page has received since a moment.
 *
 * @param page  The call page.
 * @param since Unix ms.
 * @returns The actions.
 */
async function received(page: Page, since: number): Promise<string[]> {
  return page.evaluate(
    (from) =>
      ((window as unknown as { __hk?: [number, string][] }).__hk ?? [])
        .filter(([at]) => at >= from)
        .map(([, action]) => action),
    since,
  );
}

/**
 * Sends sync operations from the signed-in panel (as desktop.spec.ts).
 *
 * @param ops The operations.
 * @returns The HTTP status.
 */
function push(ops: unknown[]): Promise<number> {
  return panel.evaluate(async (body) => {
    const response = await fetch('/api/sync/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ops: body }),
    });
    return response.status;
  }, ops);
}

/**
 * Starts a call from the panel and waits for the overlay and the call page.
 *
 * @returns The call page and the overlay page.
 */
async function startCall(): Promise<{ call: Page; overlay: Page }> {
  await panel.bringToFront();
  await panel
    .getByRole('list', { name: 'Sessions' })
    .getByRole('button', { name: new RegExp(SESSION.company) })
    .click();
  await expect(panel.getByRole('heading', { name: 'Connect Call Session' })).toBeVisible();
  await panel.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect
    .poll(() => overlayPage() !== undefined && callPage() !== undefined, { timeout: 480_000 })
    .toBe(true);
  const overlay = overlayPage()!;
  await overlay.waitForLoadState();
  await expect(overlay.getByRole('toolbar', { name: 'Overlay controls' })).toBeVisible({
    timeout: 60_000,
  });
  const call = callPage()!;
  await call.waitForLoadState();
  await listen(call);
  // The shell turns the keys on when the live view mounts: give it a moment.
  await expect.poll(async () => (await held()).answer, { timeout: 30_000 }).toBe(true);
  return { call, overlay };
}

/**
 * Ends the call from the overlay and waits for the panel.
 *
 * @param overlay The overlay page.
 */
async function endCall(overlay: Page): Promise<void> {
  const closed = overlay.waitForEvent('close', { timeout: 30_000 });
  // Clicked in the page itself: a moved or narrowed overlay (the move keys above) must not stall the test.
  await overlay.evaluate(() => {
    const end = [...document.querySelectorAll('button')].find((button) =>
      /end call/i.test(button.getAttribute('aria-label') ?? button.textContent ?? ''),
    );
    end?.click();
  });
  await closed;
  await expect
    .poll(async () => (await windows()).some((w) => w.path.startsWith('/live/')), {
      timeout: 90_000,
    })
    .toBe(false);
}

/**
 * The newest saved call's press events from the timing trace (codes only).
 *
 * @returns [Unix ms, kind, fields] of press, press-decision and socket/failover events.
 */
async function savedTrace(): Promise<unknown[]> {
  return panel.evaluate(() => {
    const key = Object.keys(localStorage).find((name) => name.startsWith('kite.callTimings.'));
    const calls = JSON.parse(localStorage.getItem(key ?? '') ?? '[]') as {
      trace?: [number, string, Record<string, unknown>][];
      answers?: { trigger: string; status: string; askedAt: number }[];
    }[];
    const call = calls[0];
    return [
      (call?.trace ?? []).filter(([, kind]) =>
        /^(press|press-decision|socket-|failover|labels-|voice-socket|gap|token)/.test(kind),
      ),
      (call?.answers ?? []).map((a) => [a.askedAt, a.trigger, a.status]),
    ];
  });
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  if (!PROGRAM) throw new Error('KITE_INSTALLED_EXE is needed (the installed Paramount AI.exe)');
  mkdirSync(OUT_DIR, { recursive: true });
  const { ELECTRON_RUN_AS_NODE: _runAsNode, ...parentEnv } = process.env;
  app = await electron.launch({
    executablePath: PROGRAM,
    args: [
      `--user-data-dir=${PROFILE_DIR}`,
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${RECORDINGS.you}`,
    ],
    env: { ...parentEnv, KITE_NO_UPDATE_CHECK: '1' },
  });
  panel = await app.firstWindow();
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'));
  expect(path.resolve(userData)).toBe(path.resolve(PROFILE_DIR));
  await signIn(panel, testAccount(), true, true);
  const notice = panel.getByRole('dialog', { name: 'Using Paramount AI' });
  if (await notice.isVisible().catch(() => false))
    await panel.getByRole('button', { name: 'Got it' }).click();
  // The timing trace, in this profile (the call window shares the panel's origin and storage).
  await panel.evaluate(() => localStorage.setItem('kite.trace', '1'));
  expect(
    await push([
      {
        op: 'put',
        kind: 'session',
        id: SESSION.id,
        baseRev: null,
        record: {
          id: SESSION.id,
          type: 'regular',
          company: SESSION.company,
          role: 'Hotkey test',
          description: 'An invented session for the hotkey test.',
          preferences: {
            language: 'en',
            model: 'fast',
            style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
            keyTerms: '',
          },
          instructions: '',
          saveTranscript: false,
          autoAnswer: false,
          createdAt: Date.now() - 60_000,
          status: 'not-started',
          lastActiveAt: null,
        },
      },
    ]),
  ).toBe(200);
  await expect
    .poll(
      async () => {
        await panel.evaluate(() => window.dispatchEvent(new Event('focus')));
        await panel.waitForTimeout(1_500);
        return (await panel.getByRole('list', { name: 'Sessions' }).allTextContents()).join(' ');
      },
      { timeout: 60_000 },
    )
    .toContain(SESSION.company);
  // The stand-in for the meeting app: a plain window the keys are pressed in.
  target = spawn(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', KEYS_SCRIPT, '-Mode', 'target'],
    { windowsHide: true, stdio: 'ignore' },
  );
  // PowerShell compiles the helper first (several seconds): wait until the target takes a harmless Shift press.
  // Not fatal: while someone uses the computer, Windows may not let the target come to the front; key presses are
  // then recorded as 'blocked' (never sent elsewhere) and the registration checks still run.
  await expect
    .poll(() => pressKeys('shift', true), { timeout: 30_000, intervals: [2_000] })
    .toBe('target')
    .catch(() => results.push({ step: 'target-focus', ok: false }));
});

test.afterAll(async () => {
  // ADR-0149: the shell's own log file (desktop 1.7.7 and later): which events it wrote, by name only.
  const shellLog = await app
    ?.evaluate(({ app: electronApp }) => electronApp.getPath('logs'))
    .then((dir) => readFileSync(path.join(dir, 'shell.log'), 'utf8'))
    .catch(() => '');
  const events: Record<string, number> = {};
  for (const line of (shellLog ?? '').split('\n').filter(Boolean)) {
    const name = line.split(' ')[1] ?? '?';
    events[name] = (events[name] ?? 0) + 1;
  }
  results.push({ step: 'shell-log', events });
  writeFileSync(path.join(OUT_DIR, 'result.json'), JSON.stringify(results, null, 1), 'utf8');
  target?.kill();
  await push([{ op: 'delete', kind: 'session', id: SESSION.id }]).catch(() => undefined);
  await app?.close().catch(() => undefined);
  rmSync(PROFILE_DIR, { recursive: true, force: true });
});

test('1. before a call: no call key held (Ask AI only, Windows)', async () => {
  const keys = await held();
  results.push({ step: 'before-call', held: keys });
  report('before call: call keys held', true, {
    held: Object.entries(keys).filter(([action, on]) => on && action !== 'ask-kite').length,
    askKite: keys['ask-kite'] ? 1 : 0,
  });
});

test('2. first call: every key, from another app in front', async () => {
  const { call, overlay } = await startCall();
  const keys = await held();
  results.push({ step: 'call1-start', held: keys });
  report('call 1: keys held at start', Object.values(keys).every(Boolean), {
    held: Object.values(keys).filter(Boolean).length,
    of: Object.keys(keys).length,
  });
  // The fake microphone's words reach the transcript before the answer key is tried.
  await call.waitForTimeout(20_000);
  const rows: Record<string, unknown>[] = [];
  /**
   * Presses one action's keys with the target window in front and records what happened.
   *
   * @param action The action.
   * @param check  Optional: reads the effect for shell-side actions.
   */
  const one = async (action: string, check?: () => Promise<unknown>) => {
    const before = check ? await check() : null;
    const at = Date.now();
    const sent = pressKeys(KEYS[action]!, true);
    await call.waitForTimeout(1_500);
    const got = await received(call, at);
    const after = check ? await check() : null;
    rows.push({
      action,
      sent,
      toPage: got.filter((a) => a === action).length,
      effect: check ? JSON.stringify(before) !== JSON.stringify(after) : null,
    });
  };
  const overlayBounds = async () =>
    (await windows()).find((w) => w.path.startsWith('/compact/'))?.bounds;
  const overlayVisible = async () =>
    (await windows()).find((w) => w.path.startsWith('/compact/'))?.visible;
  await one('answer');
  await call.waitForTimeout(6_000);
  await one('chat');
  await call.waitForTimeout(6_000);
  for (const action of ['prev', 'next', 'zoom-in', 'zoom-out', 'zoom-reset']) await one(action);
  for (const action of ['script-bar', 'script-bar', 'click-through', 'click-through'])
    await one(action);
  // Record is checked for registration only: its consent prompt would stay open over End.
  await one('ask-kite');
  await one('overlay-toggle', overlayVisible);
  await one('overlay-toggle', overlayVisible);
  for (const action of [
    'overlay-row-bottom',
    'overlay-row-top',
    'overlay-spot-left',
    'overlay-spot-right',
    'overlay-down',
    'overlay-up',
    'overlay-left',
    'overlay-right',
  ])
    await one(action, overlayBounds);
  await one('clear');
  await one('clear-transcript');
  results.push({ step: 'call1-every-key', rows });
  report('call 1: page actions received', true, {
    sent: rows.filter((r) => r.sent !== 'blocked').length,
    blocked: rows.filter((r) => r.sent === 'blocked').length,
    toPage: rows.filter((r) => (r.toPage as number) > 0).length,
  });

  // The overlay hidden, then Answer from the other app; then shown again.
  pressKeys(KEYS['overlay-toggle']!, true);
  await call.waitForTimeout(1_000);
  const hiddenAt = Date.now();
  const hiddenSent = pressKeys(KEYS.answer!, true);
  await call.waitForTimeout(2_000);
  const hiddenGot = (await received(call, hiddenAt)).filter((a) => a === 'answer').length;
  pressKeys(KEYS['overlay-toggle']!, true);
  await call.waitForTimeout(1_000);
  results.push({ step: 'call1-overlay-hidden-answer', sent: hiddenSent, toPage: hiddenGot });

  // Quick presses while switching between the overlay and the other app (Answer, 6 times, 300 ms apart).
  const quickAt = Date.now();
  const quickSent: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    if (i % 2 === 0) quickSent.push(pressKeys(KEYS.answer!, true));
    else {
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('/compact/'))
          ?.focus();
      });
      await call.waitForTimeout(200);
      quickSent.push(pressKeys(KEYS.answer!, false));
    }
    await call.waitForTimeout(300);
  }
  await call.waitForTimeout(3_000);
  results.push({
    step: 'call1-quick-switching',
    sent: quickSent,
    toPage: (await received(call, quickAt)).filter((a) => a === 'answer').length,
  });

  await endCall(overlay);
  const afterEnd = await held();
  results.push({ step: 'call1-after-end', held: afterEnd, trace: await savedTrace() });
  report('call 1 ended: call keys released', true, {
    stillHeld: Object.entries(afterEnd).filter(([a, on]) => on && a !== 'ask-kite').length,
  });
});

test('3. second call, with Ctrl+Enter held by another app at Connect', async () => {
  const flag = path.join(OUT_DIR, 'hold.flag');
  writeFileSync(flag, 'x');
  const holder = spawn(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      KEYS_SCRIPT,
      '-Mode',
      'hold',
      '-Keys',
      'ctrl+enter',
      '-Flag',
      flag,
    ],
    { windowsHide: true },
  );
  const heldByOther = await new Promise<string>((resolve) => {
    holder.stdout!.on('data', (data: Buffer) => resolve(data.toString().trim()));
    setTimeout(() => resolve('timeout'), 10_000);
  });
  const { call, overlay } = await startCall().catch(async () => {
    // startCall waits for Answer to be held, which it cannot be: wait for the windows instead.
    await expect
      .poll(() => overlayPage() !== undefined && callPage() !== undefined, { timeout: 120_000 })
      .toBe(true);
    await listen(callPage()!);
    return { call: callPage()!, overlay: overlayPage()! };
  });
  await call.waitForTimeout(15_000);
  const keys = await held();
  const takenNotice = await overlay.getByText(/in use by another app|taken|another app/i).count();
  const at1 = Date.now();
  const sent1 = pressKeys(KEYS.answer!, true);
  await call.waitForTimeout(2_000);
  const got1 = (await received(call, at1)).filter((a) => a === 'answer').length;
  // The other app lets go of the key mid-call.
  rmSync(flag, { force: true });
  // ADR-0149 (Windows 1.7.7): the shell tries a taken key again every 10 s.
  await call.waitForTimeout(13_000);
  const at2 = Date.now();
  const sent2 = pressKeys(KEYS.answer!, true);
  await call.waitForTimeout(2_000);
  const got2 = (await received(call, at2)).filter((a) => a === 'answer').length;
  const keysAfterRelease = await held();
  results.push({
    step: 'call2-held-by-other-app',
    holder: heldByOther,
    shellHoldsAnswer: keys.answer,
    takenNotice,
    pressWhileHeld: { sent: sent1, toPage: got1 },
    pressAfterOtherAppReleased: {
      sent: sent2,
      toPage: got2,
      shellHoldsAnswer: keysAfterRelease.answer,
    },
  });
  report('call 2: Answer held by another app at Connect', true, {
    shellHolds: keys.answer ? 1 : 0,
    toPageWhileHeld: got1,
    toPageAfterRelease: got2,
  });

  // A reload of the call window mid-call (a crash recovery or a stale page would do the same).
  const reloadAt = Date.now();
  await call.reload();
  await call.waitForLoadState();
  await call.waitForTimeout(15_000);
  const afterReload = await held();
  const state = await windows();
  results.push({
    step: 'call2-reload',
    held: afterReload,
    windows: state.map((w) => ({ path: w.path.split('/')[1], visible: w.visible })),
  });
  await listen(call).catch(() => undefined);
  const sent3 = pressKeys(KEYS.answer!, true);
  await call.waitForTimeout(2_000);
  results.push({
    step: 'call2-press-after-reload',
    sent: sent3,
    toPage: (await received(call, reloadAt)).filter((a) => a === 'answer').length,
  });
  report('call 2: after a reload of the call window', true, {
    answerHeld: afterReload.answer ? 1 : 0,
    keysHeld: Object.values(afterReload).filter(Boolean).length,
  });
  const live = overlayPage();
  if (live) await endCall(live).catch(() => undefined);
  results.push({ step: 'call2-after-end', held: await held(), trace: await savedTrace() });
  holder.kill();
});
