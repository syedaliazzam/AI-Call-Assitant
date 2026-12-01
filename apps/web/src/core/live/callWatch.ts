/**
 * File: apps/web/src/core/live/callWatch.ts
 * Purpose: ADR-0151 (safety net): notices a call that says "connected" but is no longer transcribed, and decides
 *          what to do: recover it once by itself, or tell the user ("Transcription stopped — Reconnect"). Pure
 *          rules: the live page passes what it sees once a second and acts on the answer.
 *          - Lost: the capture is gone, the cloud transcription is gone or stopped, or a channel meant to be on
 *            Deepgram has no socket and none opening (cloudStt.ts deadChannel()).
 *          - Not lost: while connecting or ending, while listening is paused (ADR-0044: the capture detaches on
 *            purpose), or while a channel already shows its own "stopped… Reconnect" error.
 *          - A loss must be seen on LOSS_CONFIRM_TICKS checks in a row (a mic or tab swap re-attaches a channel
 *            for a moment), then: the first time, or once AUTO_RECOVER_AGAIN_MS have passed since the last
 *            automatic recovery, 'recover'; otherwise 'stopped'.
 * Used by: src/features/live/LivePage.tsx; tests/unit/core/live/callWatch.test.ts
 * Depends on: nothing (pure; times are passed in)
 * Architecture: docs/decisions/ADR-0151-the-call-stays-alive.md
 */

/** Checks in a row (one a second) that must see the same loss before anything is done. */
export const LOSS_CONFIRM_TICKS = 2;

/**
 * After an automatic recovery, a new loss within this long is not recovered by itself again (the notice shows
 * instead, so a call that keeps breaking is not reconnected in a loop), ms.
 */
export const AUTO_RECOVER_AGAIN_MS = 120_000;

/** What is missing: the capture, the cloud transcription, or one channel's Deepgram socket. */
export type CallLoss = 'capture' | 'cloud' | 'socket';

/** What the page sees, once a second while connected. */
export interface CallView {
  /** The call is connected (not connecting, not ended). */
  connected: boolean;
  /** End is running. */
  ending: boolean;
  /** Listening is paused (ADR-0044); the capture is detached on purpose. */
  paused: boolean;
  /** A channel already shows its own "stopped… Reconnect" error. */
  channelError: boolean;
  /** The call's capture exists. */
  hasCapture: boolean;
  /** This call uses cloud transcription. */
  cloudCall: boolean;
  /** The cloud transcription object exists and was not stopped (false when missing). */
  cloudAlive: boolean;
  /** A channel meant to be on Deepgram with no socket and none opening, or null. */
  deadChannel: 'you' | 'them' | null;
}

/**
 * What, if anything, is lost.
 *
 * @param view What the page sees.
 * @returns The loss, or null when the call is transcribed (or not watched now).
 * Called from: LivePage.tsx (once a second while connected); tests
 */
export function callLoss(view: CallView): CallLoss | null {
  if (!view.connected || view.ending || view.paused || view.channelError) return null;
  if (!view.hasCapture) return 'capture';
  if (!view.cloudCall) return null;
  if (!view.cloudAlive) return 'cloud';
  return view.deadChannel !== null ? 'socket' : null;
}

/** What to do about a loss. */
export type CallWatchAction = 'recover' | 'stopped';

/** The watch of one call (a new one per call; a reconnect keeps it). */
export class CallWatch {
  /** Checks in a row that saw a loss. */
  private lostTicks = 0;
  /** When the call was last recovered by itself (Unix ms), or null. */
  private recoveredAt: number | null = null;

  /**
   * One check.
   *
   * @param now  Unix ms.
   * @param loss callLoss() now.
   * @returns 'recover' (try once by itself), 'stopped' (tell the user), or null (nothing to do yet).
   * Called from: LivePage.tsx
   */
  check(now: number, loss: CallLoss | null): CallWatchAction | null {
    if (loss === null) {
      this.lostTicks = 0;
      return null;
    }
    this.lostTicks += 1;
    if (this.lostTicks < LOSS_CONFIRM_TICKS) return null;
    this.lostTicks = 0;
    if (this.recoveredAt === null || now - this.recoveredAt >= AUTO_RECOVER_AGAIN_MS) {
      this.recoveredAt = now;
      return 'recover';
    }
    return 'stopped';
  }
}
