/**
 * Tests apps/web/src/features/handoff/DesktopHandoffPage.tsx (ADR-0184): on opening, the page gets a code
 * (prepareSessionLink: push, then request) but follows the link only while the click that brought the
 * person here is still active; otherwise a press of Open in desktop app follows the code it got in
 * advance at once (inside the click); a "not found" problem is worded for what happened (not "check your
 * connection"); once a followed link's 60 s code has run out, "Get a new link" gets and follows a new
 * one. Rendered in happy-dom; codes are invented.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkCodeResult } from '@/core/auth/desktopLink';

/** What each prepareSessionLink() call returns, in order. */
const answers: LinkCodeResult[] = [];
const prepare = vi.fn(
  async () => answers.shift() ?? { ok: false as const, problem: 'failed' as const },
);
/** Whether the browser reports an active click. */
let active = false;

vi.mock('@/core/auth/desktopHandoff', () => ({
  prepareSessionLink: prepare,
  clickStillActive: () => active,
}));
vi.mock('@/ui/useIsMac', () => ({ useIsMac: () => false }));
vi.mock('@/features/shell/MacInstall', () => ({
  MAC_INSTALL_TITLE: 'Install on Mac',
  MacInstallDialog: () => null,
  MacInstallLink: () => null,
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const { DesktopHandoffPage } = await import('@/features/handoff/DesktopHandoffPage');

let host: HTMLDivElement;
let root: Root;
/** The paramountai:// links followed. */
let followed: string[];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  answers.length = 0;
  prepare.mockClear();
  active = false;
  followed = [];
  // The page follows a link by clicking an anchor; record it instead of navigating.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    followed.push(this.href);
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/**
 * A code that lasts 60 s from now.
 *
 * @param code The code.
 * @returns The result.
 */
const code = (code: string): LinkCodeResult => ({
  ok: true,
  link: { code, expiresAt: Date.now() + 60_000 },
});

/** Renders the page and lets its first request finish. */
async function render(): Promise<void> {
  await act(async () => {
    root.render(<DesktopHandoffPage sessionId="s1" />);
  });
}

/**
 * Presses a button by its text.
 *
 * @param text The button's text.
 */
async function press(text: string): Promise<void> {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
  if (!button) throw new Error(`no button ${text}`);
  await act(async () => {
    button.click();
  });
}

describe('DesktopHandoffPage (ADR-0184)', () => {
  it('without an active click: gets the code, follows it only on the press, without a new request', async () => {
    answers.push(code('AAA'));
    await render();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(followed).toEqual([]);
    expect(host.textContent).toContain('Press Open in desktop app');

    await press('Open in desktop app');
    expect(followed).toEqual(['paramountai://session/s1/AAA']);
    // Followed inside the click: no second request was needed.
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('No prompt? Use the button below.');
  });

  it("follows at once while the dashboard's click is still active", async () => {
    active = true;
    answers.push(code('BBB'));
    await render();
    expect(followed).toEqual(['paramountai://session/s1/BBB']);
  });

  it('words not_found for what happened, not as a connection problem', async () => {
    answers.push({ ok: false, problem: 'not_found' });
    await render();
    const alert = host.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('this session has not reached your account yet');
    expect(alert.textContent).not.toContain('connection');
    expect(followed).toEqual([]);
  });

  it('offers "Get a new link" once the followed code has expired, and that follows a new code', async () => {
    answers.push(code('CCC'));
    await render();
    await press('Open in desktop app');
    expect(host.textContent).not.toContain('Get a new link');

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(host.textContent).toContain('That link has expired');

    answers.push(code('DDD'));
    await press('Get a new link');
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(followed).toEqual(['paramountai://session/s1/CCC', 'paramountai://session/s1/DDD']);
    expect(host.textContent).not.toContain('That link has expired');
  });

  it('asks for a new code when the one kept is about to expire', async () => {
    answers.push(code('OLD'));
    await render();
    await act(async () => {
      vi.advanceTimersByTime(50_000);
    });
    answers.push(code('NEW'));
    await press('Open in desktop app');
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(followed).toEqual(['paramountai://session/s1/NEW']);
  });
});
