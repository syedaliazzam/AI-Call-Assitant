/**
 * File: apps/web/src/core/live/earlyAudio.ts
 * Purpose: ADR-0160: hands the audio captured from the Connect click (core/audio/earlyCapture.ts, in the desktop
 *          app's small window) over to the call window, through a BroadcastChannel only this app's own windows of
 *          the same address can hear:
 *          - the Connect card starts the capture and serves it (serveEarlyAudio);
 *          - the call window, about to capture by itself, asks for it (takeEarlyAudio): it gets everything kept so
 *            far and then each new chunk, until it says done;
 *          - the capture stops and is forgotten when the call window has joined it ('done'), when the start failed
 *            or the call ended, when the card closes, and after EARLY_MAX_SECONDS in any case.
 *          Audio travels between this computer's own windows only; it is never stored, sent to a server or logged.
 * Used by: src/features/home/LauncherConnect.tsx (serves), src/features/live/LivePage.tsx (takes);
 *          tests/unit/core/live/earlyAudio.test.ts
 * Depends on: BroadcastChannel (injectable for tests), src/core/audio/earlyCapture.ts
 * Architecture: docs/decisions/ADR-0160-capture-from-the-connect-click.md; ADR-0055 (the call's two windows)
 */
import {
  startEarlyCapture,
  type EarlyCapture,
  type EarlyCaptureOptions,
  type EarlyPiece,
} from '../audio/earlyCapture';
import { EARLY_MAX_SECONDS } from '../stt/earlyJoin';

/** The BroadcastChannel's name. */
export const EARLY_AUDIO_CHANNEL = 'kite-early-audio';

/** How long the call window waits to hear whether there is early audio, ms. */
export const TAKE_WAIT_MS = 300;

/** A message between the two windows. */
export type EarlyAudioMessage =
  | {
      /** The call window asks for the audio, or says it has joined it ('done'). */
      type: 'take' | 'done';
      /** The session. */
      sessionId: string;
    }
  | {
      /** The card's answer: some audio (possibly none yet). */
      type: 'audio';
      /** The session. */
      sessionId: string;
      /** When Connect was clicked (Unix ms). */
      clickedAt: number;
      /** When the first kept audio began (Unix ms), or null before any. */
      startedAt: number | null;
      /** The small window's capture clock (Unix ms minus audio-clock ms), or null before any audio. */
      offsetMs: number | null;
      /** The chunks, oldest first per channel. */
      pieces: EarlyPiece[];
    };

/** The part of BroadcastChannel used here. */
type Channel = Pick<
  BroadcastChannel,
  'postMessage' | 'close' | 'addEventListener' | 'removeEventListener'
>;

/** What this module uses (the page's own objects by default). */
export interface EarlyAudioDeps {
  /** Opens the channel, or null where BroadcastChannel is missing. */
  openChannel: (() => Channel) | null;
  /** Starts the capture. */
  capture: (options: EarlyCaptureOptions) => EarlyCapture;
  /** Unix ms. */
  now: () => number;
}

/**
 * The page's own objects.
 *
 * @returns Default dependencies.
 * Called from: the functions below (default argument)
 */
export function defaultEarlyAudioDeps(): EarlyAudioDeps {
  return {
    openChannel:
      typeof BroadcastChannel === 'function'
        ? () => new BroadcastChannel(EARLY_AUDIO_CHANNEL)
        : null,
    capture: startEarlyCapture,
    now: () => Date.now(),
  };
}

/** The Connect card's side. */
export interface EarlyAudioServer {
  /** Stops the capture and forgets its audio. */
  stop(): void;
}

/**
 * Starts capturing both sides now (the Connect click) and serves the audio to this session's call window.
 *
 * @param sessionId The session.
 * @param options   micDeviceId: the microphone chosen for calls ('' for the default); onListening: told once the
 *                  other side's audio is really arriving.
 * @param deps      See EarlyAudioDeps.
 * @returns The running server, or null where the windows cannot talk to each other.
 * Called from: LauncherConnect.tsx
 */
export function serveEarlyAudio(
  sessionId: string,
  options: Pick<EarlyCaptureOptions, 'micDeviceId' | 'onListening'>,
  deps: EarlyAudioDeps = defaultEarlyAudioDeps(),
): EarlyAudioServer | null {
  const channel = deps.openChannel?.();
  if (!channel) return null;
  const clickedAt = deps.now();
  let taken = false;
  let stopped = false;

  /**
   * Sends audio to the call window.
   *
   * @param pieces The chunks.
   */
  const send = (pieces: EarlyPiece[]) => {
    const message: EarlyAudioMessage = {
      type: 'audio',
      sessionId,
      clickedAt,
      startedAt: capture.startedAt(),
      offsetMs: capture.offsetMs(),
      pieces,
    };
    channel.postMessage(message);
  };
  const capture: EarlyCapture = deps.capture({
    ...options,
    onPiece: (piece) => {
      if (taken && !stopped) send([piece]);
    },
  });
  const onMessage = (event: Event) => {
    const data = (event as MessageEvent<unknown>).data as Partial<EarlyAudioMessage> | null;
    if (!data || data.sessionId !== sessionId) return;
    if (data.type === 'done') stop();
    else if (data.type === 'take' && !stopped) {
      taken = true;
      send(capture.pieces());
    }
  };
  channel.addEventListener('message', onMessage);
  // Whatever happens, nothing is captured for longer than the longest start.
  const timer = setTimeout(() => stop(), EARLY_MAX_SECONDS * 1000);

  /** Stops everything (idempotent). */
  function stop(): void {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    channel!.removeEventListener('message', onMessage);
    channel!.close();
    capture.stop();
  }

  return { stop };
}

/** What the call window learned from the card. */
export interface EarlyAudioStart {
  /** When Connect was clicked (Unix ms). */
  clickedAt: number;
  /** When the first kept audio began (Unix ms), or null when none has arrived yet. */
  startedAt: number | null;
  /** What was kept so far. */
  pieces: EarlyPiece[];
  /** The small window's capture clock, or null before any audio. */
  offsetMs: number | null;
}

/** The call window's side. */
export interface EarlyAudioTaker {
  /** The card's first answer, or null when there is no early audio (no card, or no answer in TAKE_WAIT_MS). */
  first: Promise<EarlyAudioStart | null>;
  /**
   * Receives the audio: what came so far, then each new chunk.
   *
   * @param handler Called with the chunks and the clock they are on.
   */
  onPieces(handler: (pieces: EarlyPiece[], offsetMs: number) => void): void;
  /** Joined (or given up): the card stops capturing and forgets its audio. */
  done(): void;
}

/**
 * Asks the Connect card for the audio it has captured since the click.
 *
 * @param sessionId The session.
 * @param deps      See EarlyAudioDeps.
 * @returns The taker.
 * Called from: LivePage connect() (a desktop call started from the Connect card)
 */
export function takeEarlyAudio(
  sessionId: string,
  deps: Pick<EarlyAudioDeps, 'openChannel'> = defaultEarlyAudioDeps(),
): EarlyAudioTaker {
  const channel = deps.openChannel?.() ?? null;
  let handler: ((pieces: EarlyPiece[], offsetMs: number) => void) | null = null;
  let waiting: { pieces: EarlyPiece[]; offsetMs: number }[] = [];
  let settle: (start: EarlyAudioStart | null) => void = () => undefined;
  const first = new Promise<EarlyAudioStart | null>((resolve) => {
    settle = resolve;
  });
  const onMessage = (event: Event) => {
    const data = (event as MessageEvent<unknown>).data as Partial<EarlyAudioMessage> | null;
    if (!data || data.type !== 'audio' || data.sessionId !== sessionId || !data.pieces) return;
    const { pieces, offsetMs = null, startedAt = null, clickedAt = 0 } = data;
    settle({ clickedAt, startedAt, pieces, offsetMs });
    if (pieces.length === 0 || offsetMs === null) return;
    if (handler) handler(pieces, offsetMs);
    else waiting.push({ pieces, offsetMs });
  };
  channel?.addEventListener('message', onMessage);
  const ask: EarlyAudioMessage = { type: 'take', sessionId };
  channel?.postMessage(ask);
  if (channel) setTimeout(() => settle(null), TAKE_WAIT_MS);
  else settle(null);
  let finished = false;
  return {
    first,
    onPieces(next) {
      handler = next;
      for (const batch of waiting) next(batch.pieces, batch.offsetMs);
      waiting = [];
    },
    done() {
      if (finished) return;
      finished = true;
      const done: EarlyAudioMessage = { type: 'done', sessionId };
      channel?.postMessage(done);
      channel?.removeEventListener('message', onMessage);
      channel?.close();
      handler = null;
      waiting = [];
    },
  };
}
