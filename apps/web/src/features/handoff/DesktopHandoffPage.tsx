/**
 * File: apps/web/src/features/handoff/DesktopHandoffPage.tsx
 * Purpose: The page shown after choosing the desktop app (spec S9): it asks the browser to open the app
 *          on this session, says what to do with the browser's own prompt, and offers the same link as
 *          a button, the download, and the way back. A browser cannot tell whether the link worked, so
 *          nothing here guesses. The session is already in the account (ADR-0052; every account has
 *          account sync, ADR-0092), so the link carries a one-time sign-in code (60 s, used once), asked
 *          for fresh on each press, and the app opens on the session signed in. A desktop app before
 *          1.3.0 cannot read such a link: after a few seconds the page says how to update or open the
 *          session from the app. 1.8.0 (ADR-0109): on a Mac the main download is the Mac install steps.
 *          ADR-0184: the session is pushed to the account before the code is asked for (one retry on
 *          "not found"); the link is followed only from a click; each problem is worded for what
 *          happened; an expired link offers "Get a new link".
 * Used by: app/(app)/sessions/[id]/desktop/page.tsx
 * Depends on: @kite/shared (the link), lucide-react, next/link, src/core/auth/desktopHandoff.ts,
 *             src/core/auth/desktopLink.ts (types), src/features/session-setup/labels.ts,
 *             src/features/shell/MacInstall.tsx, src/ui
 * Architecture: docs/design/paramount-ai-ui-spec.md §3 (S9); ADR-0052, ADR-0092, ADR-0109, ADR-0114,
 *               ADR-0184
 */
'use client';

import { desktopSessionLink } from '@kite/shared';
import { ArrowLeft, MonitorDown } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { clickStillActive, prepareSessionLink } from '@/core/auth/desktopHandoff';
import type { LinkCode, LinkCodeProblem } from '@/core/auth/desktopLink';
import { DESKTOP_DOWNLOAD_URL, DESKTOP_INSTALL_ONCE_HINT } from '@/features/session-setup/labels';
import { MAC_INSTALL_TITLE, MacInstallDialog, MacInstallLink } from '@/features/shell/MacInstall';
import { Button, buttonClasses } from '@/ui/Button';
import { useIsMac } from '@/ui/useIsMac';

/** Props for DesktopHandoffPage. */
export interface DesktopHandoffPageProps {
  /** The session's id, from the address. */
  sessionId: string;
}

/** How long before the page says what to do if the app did not open, ms (ADR-0052). */
const NOTHING_OPENED_MS = 6_000;

/**
 * ADR-0184: a code kept for the next press is used only while it has at least this long left, ms, so
 * it cannot expire between the press and the app reading it.
 */
const FRESH_FOR_MS = 15_000;

/**
 * ADR-0184: what the page says when no code could be made, by reason. Each says what happened; only
 * a network failure mentions the connection.
 */
export const LINK_PROBLEM_TEXT: Readonly<Record<LinkCodeProblem, string>> = {
  not_found:
    'The desktop link could not be made: this session has not reached your account yet. Wait a few seconds, then press Open in desktop app again.',
  too_many:
    'The desktop link could not be made: too many links were asked for in the last minute. Wait a minute, then try again.',
  signed_out:
    'The desktop link could not be made: you are signed out here. Sign in again, then try again.',
  offline:
    'The desktop link could not be made: Paramount AI could not be reached. Check your connection and try again.',
  failed: 'The desktop link could not be made. Try again in a moment.',
};

/**
 * Follows a paramountai:// link. A link click is what browsers expect for an app link.
 * @param link The link.
 * Called from: DesktopHandoffPage
 */
function followLink(link: string): void {
  const anchor = document.createElement('a');
  anchor.href = link;
  anchor.click();
}

/**
 * The page. ADR-0184: on opening it gets a code (the session is pushed to the account first) but
 * follows the link only while the click that brought the person here (the dashboard's Desktop app)
 * is still active; otherwise the code waits for a press of Open in desktop app, which follows it at
 * once, inside that click. A code lasts 60 s: once a followed link has expired (for example while the
 * app was still installing), the page offers "Get a new link".
 * @param props See DesktopHandoffPageProps.
 * @returns The page's content.
 * Rendered by: app/(app)/sessions/[id]/desktop/page.tsx
 */
export function DesktopHandoffPage({ sessionId }: DesktopHandoffPageProps) {
  const asked = useRef(false);
  // A code got in advance, not used yet (followed by the next press while it is fresh).
  const kept = useRef<LinkCode | null>(null);
  // True while a code is being got; a press meanwhile asks for it to be followed when it comes.
  const preparing = useRef(false);
  const openWanted = useRef(false);
  const [problem, setProblem] = useState<LinkCodeProblem | null>(null);
  const [hint, setHint] = useState(false);
  // When the last followed link's code stops working (Unix ms), or null before any was followed.
  const [sentUntil, setSentUntil] = useState<number | null>(null);
  const [expired, setExpired] = useState(false);
  // ADR-0109: a Mac gets the Mac install steps as the main download.
  const mac = useIsMac();
  const [macSteps, setMacSteps] = useState(false);

  /**
   * Follows the link for one code.
   * @param link The code.
   */
  const follow = useCallback(
    (link: LinkCode) => {
      setProblem(null);
      setExpired(false);
      setSentUntil(link.expiresAt);
      followLink(desktopSessionLink(sessionId, link.code));
      // An app before 1.3.0 ignores a link with a code: say what to do after a moment.
      window.setTimeout(() => setHint(true), NOTHING_OPENED_MS);
    },
    [sessionId],
  );

  /**
   * Gets a code (one request at a time). It is followed when a press asked for it, or while the
   * click that opened this page is still active; otherwise it is kept for the next press.
   */
  const prepare = useCallback(() => {
    if (preparing.current) return;
    preparing.current = true;
    void prepareSessionLink(sessionId).then((result) => {
      preparing.current = false;
      if (!result.ok) {
        openWanted.current = false;
        setProblem(result.problem);
        return;
      }
      setProblem(null);
      if (openWanted.current || clickStillActive()) {
        openWanted.current = false;
        follow(result.link);
      } else {
        kept.current = result.link;
      }
    });
  }, [sessionId, follow]);

  /** The button: follows a fresh kept code at once (inside this click), or gets a new one. */
  const open = useCallback(() => {
    const ready = kept.current;
    kept.current = null;
    if (ready && ready.expiresAt - Date.now() > FRESH_FOR_MS) {
      follow(ready);
      return;
    }
    openWanted.current = true;
    prepare();
  }, [follow, prepare]);

  // Once per visit: get the code ready (and follow it while the dashboard's click is still active).
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    prepare();
  }, [prepare]);

  // ADR-0184: the followed link's code has run out: offer a new link.
  useEffect(() => {
    if (sentUntil === null) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, sentUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [sentUntil]);

  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-6 px-4 py-12 text-center">
      <h1 className="sr-only">Open in desktop app</h1>
      {sentUntil === null ? (
        <p className="text-[15px] leading-relaxed text-ui-text">
          Press <strong className="font-semibold text-ui-heading">Open in desktop app</strong>, then
          click <strong className="font-semibold text-ui-heading">Open Paramount AI</strong> in your
          browser’s prompt.
        </p>
      ) : (
        <p className="text-[15px] leading-relaxed text-ui-text">
          Click <strong className="font-semibold text-ui-heading">Open Paramount AI</strong> in your
          browser’s prompt. No prompt? Use the button below.
        </p>
      )}
      <Button variant="secondary" size="lg" className="w-full max-w-sm" onClick={open}>
        <MonitorDown aria-hidden="true" size={18} strokeWidth={1.75} />
        Open in desktop app
      </Button>
      {problem && (
        <p role="alert" className="text-helper text-ui-danger">
          {LINK_PROBLEM_TEXT[problem]}
        </p>
      )}
      {expired ? (
        <div role="status" className="flex flex-col items-center gap-2">
          <p className="text-helper text-ui-muted">
            That link has expired (links work for 60 seconds). If the app was still installing, or
            nothing opened, get a new link.
          </p>
          <Button variant="primary" size="md" onClick={open}>
            Get a new link
          </Button>
        </div>
      ) : (
        hint && (
          <p role="status" className="text-helper text-ui-muted">
            Nothing opened? Update the desktop app (it updates itself when you restart it), or open
            it and press Start on this session there.
          </p>
        )
      )}

      <section
        aria-label="Get the desktop app"
        className="flex w-full flex-col gap-3 rounded-card border border-ui-border p-5 text-left"
      >
        <h2 className="text-label text-ui-heading">Don’t have the desktop app yet?</h2>
        {/* ADR-0109: the main button matches this computer; the other system's link sits under it. */}
        {mac ? (
          <Button variant="primary" size="lg" className="w-full" onClick={() => setMacSteps(true)}>
            {MAC_INSTALL_TITLE}
          </Button>
        ) : (
          <>
            {/* ADR-0114: the installer itself (/download/windows), in the same tab. */}
            <a href={DESKTOP_DOWNLOAD_URL} className={buttonClasses('primary', 'lg', 'w-full')}>
              Download for Windows
            </a>
            {/* The hint names the Start menu and the Desktop icon: Windows only. */}
            <p className="text-helper text-ui-muted">{DESKTOP_INSTALL_ONCE_HINT}</p>
          </>
        )}
        {mac ? (
          <a
            href={DESKTOP_DOWNLOAD_URL}
            className="self-center rounded-control text-helper text-ui-muted underline underline-offset-4 hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
          >
            Need it for Windows?
          </a>
        ) : (
          <MacInstallLink className="self-center text-helper text-ui-muted" />
        )}
        <MacInstallDialog open={macSteps} onClose={() => setMacSteps(false)} />
      </section>

      <Link
        href="/"
        className="inline-flex items-center gap-1.5 rounded-control text-[15px] text-ui-muted hover:text-ui-text focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
      >
        <ArrowLeft aria-hidden="true" size={16} />
        Back to dashboard
      </Link>
    </div>
  );
}
