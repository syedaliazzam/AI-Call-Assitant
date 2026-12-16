/**
 * File: apps/desktop/tests/visual/overlay-drag.ts
 * Purpose: ADR-0197 check of dragging the overlay onto its six positions with the real mouse, in a real desktop shell:
 *          from the top centre it grabs bar 1 near its left end, in the middle and near its right end, rests a moment
 *          early in the drag (as a person lining it up does), drops the pointer on each other position's zone, and
 *          checks that the overlay stays there, keeps its size and that the position is remembered. Prints PASS or FAIL
 *          per drag; the exit code is 1 when one failed.
 *          Usage: start the rig (apps/web/tests/visual/overlay-rig.ts), `pnpm --filter @kite/desktop build`, then
 *                 `pnpm --filter web exec tsx ../desktop/tests/visual/overlay-drag.ts [rig address]`
 * Used by: the developer before a release (it moves the real mouse: leave the computer alone meanwhile)
 * Depends on: @playwright/test (_electron), the overlay rig, src/snapZones.ts (where the zones are); PowerShell on
 *             Windows, osascript on a Mac (the mouse)
 * Architecture: docs/decisions/ADR-0197-overlay-drop-follows-the-pointer.md
 *
 * Temporary profile; update checks off. On Windows it presses only when the window under the pointer is the test app's
 * own, so a locked or covered screen is never clicked. All text is invented.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import type { Rectangle } from 'electron';
import { snapZones } from '../../src/snapZones';

/** This checkout's apps/desktop. */
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The rig. */
const RIG = process.argv[2] || 'http://localhost:3123';

/** Where each drag ends. */
const TARGETS = ['top-left', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'] as const;

/** Where bar 1 is held. */
const GRABS = ['left end', 'middle', 'right end'] as const;

/** How far from the window's sides bar 1 is held, in DIPs: a press on the very edge resizes the window (Windows). */
const EDGE_CLEAR = 16;

/**
 * How far the pointer is moved when it starts on the zone it is meant to drop on, in DIPs: more than the 48 a drag has
 * to bring the overlay closer to count (TOWARDS_MIN in src/snapZones.ts).
 */
const TOWARDS = 100;

/** How long the pointer rests early in the drag, in ms: longer than any timer that used to end a Mac drag. */
const REST_MS = 700;

/** A point on the screen. */
interface Point {
  /** From the left. */
  x: number;
  /** From the top. */
  y: number;
}

/**
 * Waits.
 *
 * @param ms Milliseconds.
 * @returns When done.
 */
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The PowerShell script of one drag.
 *
 * @param from Where the button goes down, in screen pixels.
 * @param to   Where it comes up.
 * @param pid  The test app's process: without its window under the pointer nothing is pressed.
 * @returns The script.
 */
function windowsDrag(from: Point, to: Point, pid: number): string {
  return [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -Namespace K -Name U -ReferencedAssemblies System.Drawing -MemberDefinition \'[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.UIntPtr e); [DllImport("user32.dll")] public static extern System.IntPtr WindowFromPoint(System.Drawing.Point p); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);\'',
    '[K.U]::SetProcessDPIAware() | Out-Null',
    '$s = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
    // Real moves, not SetCursorPos: the overlay hears of the pointer only through them while clicks pass through it.
    'function Move-To($x, $y) { [K.U]::mouse_event(0x8001, [uint32][Math]::Ceiling($x * 65536 / $s.Width), [uint32][Math]::Ceiling($y * 65536 / $s.Height), 0, [UIntPtr]::Zero) }',
    `$fx = ${from.x}; $fy = ${from.y}; $tx = ${to.x}; $ty = ${to.y}`,
    'for ($i = 12; $i -ge 0; $i--) { Move-To ($fx + $i) ($fy - $i); Start-Sleep -Milliseconds 25 }',
    'Start-Sleep -Milliseconds 500',
    '$owner = 0; [K.U]::GetWindowThreadProcessId([K.U]::WindowFromPoint((New-Object System.Drawing.Point $fx, $fy)), [ref]$owner) | Out-Null',
    `if ($owner -ne ${pid}) { Write-Output 'covered'; exit }`,
    '[K.U]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 80',
    `for ($i = 1; $i -le 40; $i++) { Move-To ([int]($fx + ($tx - $fx) * $i / 40)) ([int]($fy + ($ty - $fy) * $i / 40)); Start-Sleep -Milliseconds 12; if ($i -eq 8) { Start-Sleep -Milliseconds ${REST_MS} } }`,
    'Start-Sleep -Milliseconds 250',
    '[K.U]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)',
    "Write-Output 'dragged'",
  ].join('; ');
}

/**
 * The JavaScript for Automation script of one drag on a Mac.
 *
 * @param from Where the button goes down, in screen points.
 * @param to   Where it comes up.
 * @returns The script.
 */
function macDrag(from: Point, to: Point): string {
  return [
    "ObjC.import('CoreGraphics');",
    // 5 moved, 1 left down, 6 dragged, 2 left up (CGEventType).
    'const post = (type, x, y) => $.CGEventPost(0, $.CGEventCreateMouseEvent(null, type, { x, y }, 0));',
    `const f = ${JSON.stringify(from)}; const t = ${JSON.stringify(to)};`,
    'for (let i = 12; i >= 0; i--) { post(5, f.x + i, f.y - i); delay(0.025); }',
    'delay(0.5); post(1, f.x, f.y); delay(0.08);',
    `for (let i = 1; i <= 40; i++) { post(6, f.x + ((t.x - f.x) * i) / 40, f.y + ((t.y - f.y) * i) / 40); delay(0.012); if (i === 8) delay(${REST_MS / 1000}); }`,
    'delay(0.25); post(2, t.x, t.y);',
    "'dragged';",
  ].join('\n');
}

/**
 * Drags with the real mouse.
 *
 * @param from Where the button goes down.
 * @param to   Where it comes up.
 * @param pid  The test app's process.
 * @returns What the script said: 'dragged', or why not.
 */
function drag(from: Point, to: Point, pid: number): string {
  const done =
    process.platform === 'darwin'
      ? spawnSync('osascript', ['-l', 'JavaScript', '-e', macDrag(from, to)], { encoding: 'utf8' })
      : spawnSync('powershell', ['-NoProfile', '-Command', windowsDrag(from, to, pid)], {
          encoding: 'utf8',
          windowsHide: true,
        });
  return `${done.stdout}${done.stderr}`.trim().slice(0, 300);
}

/**
 * The overlay's bounds and its display's work area.
 *
 * @param app The shell.
 * @returns Both, in DIPs.
 */
async function windowPlace(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows().find((one) =>
      one.webContents.getURL().includes('/compact/'),
    )!;
    const bounds = win.getBounds();
    return { bounds, area: screen.getDisplayMatching(bounds).workArea };
  });
}

/**
 * A point of bar 1 that drags the window (no button there), clear of the window's sides.
 *
 * @param overlay The overlay's page.
 * @param grab    Which part of the bar.
 * @returns The point, in the page.
 */
async function grabPoint(overlay: Page, grab: (typeof GRABS)[number]): Promise<Point> {
  return overlay.evaluate(
    ({ which, clear }) => {
      const bar = document
        .querySelector('[aria-label="Overlay controls"]')!
        .getBoundingClientRect();
      const y = bar.top + bar.height / 2;
      const free: number[] = [];
      const right = Math.min(bar.right, window.innerWidth - clear);
      for (let x = Math.max(bar.left, clear); x < right; x += 1) {
        let at: Element | null = document.elementFromPoint(x, y);
        let region = '';
        while (at && !region) {
          const own = getComputedStyle(at).getPropertyValue('-webkit-app-region');
          if (own === 'drag' || own === 'no-drag') region = own;
          at = at.parentElement;
        }
        if (region === 'drag') free.push(x);
      }
      const centre = bar.left + bar.width / 2;
      const middle = free.reduce(
        (best, x) => (Math.abs(x - centre) < Math.abs(best - centre) ? x : best),
        free[0]!,
      );
      return {
        x: which === 'left end' ? free[0]! : which === 'right end' ? free.at(-1)! : middle,
        y,
      };
    },
    { which: grab, clear: EDGE_CLEAR },
  );
}

/**
 * Where a drag ends: the middle of the target's zone, or, when the drag starts on that zone already, further towards
 * its side of the screen, as a person pulls the overlay there.
 *
 * @param target The position.
 * @param zone   Its zone, in DIPs.
 * @param from   Where the drag starts, in DIPs.
 * @returns The point, in whole DIPs.
 */
function dropPoint(target: string, zone: Rectangle, from: Point): Point {
  const middle = { x: zone.x + zone.width / 2, y: zone.y + zone.height / 2 };
  const inside =
    from.x >= zone.x &&
    from.x < zone.x + zone.width &&
    from.y >= zone.y &&
    from.y < zone.y + zone.height;
  const x = !inside
    ? middle.x
    : target.endsWith('left')
      ? Math.max(zone.x + 8, Math.min(middle.x, from.x - TOWARDS))
      : Math.min(zone.x + zone.width - 8, Math.max(middle.x, from.x + TOWARDS));
  return { x: Math.round(x), y: Math.round(middle.y) };
}

/**
 * Runs every drag.
 *
 * @returns How many failed.
 */
async function main(): Promise<number> {
  const profile = mkdtempSync(path.join(tmpdir(), 'kite-overlay-drag-'));
  // Set when this runs from an editor built on Electron: it would start Electron as plain Node.
  const { ELECTRON_RUN_AS_NODE: _runAsNode, ...env } = process.env;
  const app = await electron.launch({
    args: [APP_DIR, `--kite-url=${RIG}`, `--user-data-dir=${profile}`],
    cwd: APP_DIR,
    env: { ...(env as Record<string, string>), KITE_NO_UPDATE_CHECK: '1' },
  });
  let failures = 0;
  try {
    const panel = await app.firstWindow();
    await panel.waitForLoadState();
    await panel.evaluate(() => window.kiteDesktop!.openPagesWindow!('/'));
    let overlay: Page | undefined;
    for (let i = 0; i < 60 && !overlay; i += 1) {
      overlay = app.windows().find((page) => page.url().includes('/compact/'));
      if (!overlay) await wait(500);
    }
    if (!overlay) throw new Error('The overlay did not open');
    await overlay.waitForSelector('[aria-label="Overlay controls"]');
    await wait(2_000);
    const pid = await app.evaluate(() => process.pid);
    for (const grab of GRABS) {
      for (const target of TARGETS) {
        await overlay.evaluate(() => window.kiteDesktop!.setOverlayPosition!('top-center'));
        await wait(900);
        const { bounds, area } = await windowPlace(app);
        const spot = await grabPoint(overlay, grab);
        const zone = snapZones(area, bounds.width, bounds.height).find(
          (one) => one.preset === target,
        )!.rect;
        const start = { x: Math.round(bounds.x + spot.x), y: Math.round(bounds.y + spot.y) };
        // Windows takes the mouse in screen pixels, a Mac in DIPs.
        const [from, to] = await app.evaluate(
          ({ screen }, points) =>
            points.map((point) =>
              process.platform === 'win32' ? screen.dipToScreenPoint(point) : point,
            ),
          [start, dropPoint(target, zone, start)],
        );
        const said = drag(from!, to!, pid);
        await wait(900);
        const end = (await windowPlace(app)).bounds;
        const at = await overlay.evaluate(() => window.kiteDesktop!.getOverlayPosition!());
        const stored = JSON.parse(readFileSync(path.join(profile, 'kite-shell.json'), 'utf8')) as {
          overlayPositions?: Record<string, string>;
        };
        const remembered = Object.values(stored.overlayPositions ?? {}).includes(target);
        const sameWidth = end.width === bounds.width;
        const ok = said === 'dragged' && at === target && remembered && sameWidth;
        if (!ok) failures += 1;
        console.info(
          `${ok ? 'PASS' : 'FAIL'}  held by the ${grab}, dropped on ${target}: at ${at}, ${end.x},${end.y}, ` +
            `width ${bounds.width} → ${end.width}, remembered ${remembered}${said === 'dragged' ? '' : `, mouse: ${said}`}`,
        );
      }
    }
  } finally {
    await app.close().catch(() => undefined);
    rmSync(profile, { recursive: true, force: true });
  }
  return failures;
}

main().then(
  (failures) => process.exit(failures === 0 ? 0 : 1),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
