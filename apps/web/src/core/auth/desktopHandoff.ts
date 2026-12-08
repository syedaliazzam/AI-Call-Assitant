/**
 * File: apps/web/src/core/auth/desktopHandoff.ts
 * Purpose: ADR-0184: gets the one-time desktop link code for a session the browser may have made a
 *          moment ago. The server only issues a code for a session the account already has, and a
 *          new session reaches the account through sync about 2 s after it is made; asking at once
 *          could get "not found". So this pushes the waiting changes first (and waits for that), then
 *          asks; on "not found" it waits a moment, pushes once more and asks once more. Also says
 *          whether the page may open a link without a click of its own (the browser's user activation).
 * Used by: src/features/handoff/DesktopHandoffPage.tsx
 * Depends on: src/core/auth/desktopLink.ts (requestLinkCode), src/core/sync/client.ts
 *             (pushAccountChangesNow)
 * Architecture: ADR-0052, ADR-0184
 *
 * Codes are never logged or kept.
 */
import { pushAccountChangesNow } from '../sync/client';
import { requestLinkCode, type LinkCodeResult } from './desktopLink';

/** How long to wait before the one retry after "not found", ms. */
export const NOT_FOUND_RETRY_MS = 1_500;

/**
 * The longest the push before the request may take, ms. A slow or stuck push must not keep the
 * button from doing anything: the request is made anyway, and "not found" then gets its retry.
 */
export const FLUSH_LIMIT_MS = 6_000;

/** What prepareSessionLink() uses (tests pass fakes). */
export interface HandoffDeps {
  /** Pushes this page's waiting changes to the account and waits for it (never throws). */
  flush: () => Promise<void>;
  /** Asks the server for a code. */
  request: (sessionId: string) => Promise<LinkCodeResult>;
  /** Waits. */
  wait: (ms: number) => Promise<void>;
}

/** The real dependencies. */
const realDeps: HandoffDeps = {
  flush: () => pushAccountChangesNow(),
  request: (sessionId) => requestLinkCode(sessionId),
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
};

/**
 * Pushes, waiting at most FLUSH_LIMIT_MS.
 *
 * @param deps The dependencies.
 * @returns When the push has finished, failed or taken too long.
 */
function flushWithLimit(deps: HandoffDeps): Promise<void> {
  return Promise.race([deps.flush().catch(() => undefined), deps.wait(FLUSH_LIMIT_MS)]);
}

/**
 * Gets a one-time link code for a session: push, ask, and on "not found" wait, push and ask once more.
 * Any other problem is returned at once (retrying would not help, or would use up the rate limit).
 *
 * @param sessionId The session the link opens.
 * @param deps      Test replacements.
 * @returns The code, or why it could not be made.
 * Called from: DesktopHandoffPage.tsx (on opening, and on each press without a fresh code)
 */
export async function prepareSessionLink(
  sessionId: string,
  deps: HandoffDeps = realDeps,
): Promise<LinkCodeResult> {
  await flushWithLimit(deps);
  const first = await deps.request(sessionId);
  if (first.ok || first.problem !== 'not_found') return first;
  await deps.wait(NOT_FOUND_RETRY_MS);
  await flushWithLimit(deps);
  return deps.request(sessionId);
}

/** The part of the browser's navigator clickStillActive() reads (tests pass a stand-in). */
export interface ActivationSource {
  /** The page's user activation (Chrome, Edge, Firefox, Safari 16.4+); missing in older browsers. */
  userActivation?: {
    /** True for a few seconds after a click or key press. */
    isActive: boolean;
  };
}

/**
 * Whether the page is still inside a click's user activation (Chrome and Edge give a few seconds
 * after a click). Browsers ask for one before opening an app link; without it the page waits for a
 * press of its own button. Where the browser cannot tell, the answer is no.
 *
 * @param nav The navigator (tests pass a stand-in).
 * @returns True while the last click's activation is still active.
 * Called from: DesktopHandoffPage.tsx
 */
export function clickStillActive(
  nav: ActivationSource | undefined = globalThis.navigator,
): boolean {
  return nav?.userActivation?.isActive === true;
}
