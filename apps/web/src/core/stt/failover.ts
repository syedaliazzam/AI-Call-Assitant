/**
 * File: apps/web/src/core/stt/failover.ts
 * Purpose: When one channel moves from Deepgram to the on-device engine and back (ADR-0076, investigation
 *          C9). Pure rules, one instance per channel; cloudStt.ts acts on them:
 *          - to the on-device engine: the socket errored or closed, the device is offline, the token could not
 *            be had, or the socket's send queue holds more than MAX_BUFFERED_MS of audio;
 *          - ADR-0151: a stalled stream (no message for STALL_MS while this channel's level shows speech) or a
 *            stuck one (messages, but no audio processed for NO_PROGRESS_MS while speech keeps arriving) is
 *            reconnected directly, once per RECONNECT_AGAIN_MS; a second one in that time goes to the on-device
 *            engine as before;
 *          - back to Deepgram: a new socket (tried after RETRY_DELAYS_MS) has been healthy for HEALTHY_MS,
 *            and both engines are at a pause (never mid-line). ADR-0152: a channel that never had a working
 *            socket in this call (a slow token at Connect) retries on QUICK_RETRY_DELAYS_MS and goes back after
 *            QUICK_RETURN_MS.
 * Used by: src/core/stt/cloudStt.ts; tests/unit/core/stt/failover.test.ts
 * Depends on: nothing (pure; times are passed in)
 * Architecture: docs/investigations/2026-11-13-production-readiness.md C9; ADR-0076, ADR-0151, ADR-0152
 */

/** No Deepgram message for this long while the channel has speech: the socket is stalled, ms. */
export const STALL_MS = 3_000;

/** A socket that has been open and healthy this long may take the channel back, ms. */
export const HEALTHY_MS = 30_000;

/** More audio than this waiting to be sent means the connection cannot keep up, ms. */
export const MAX_BUFFERED_MS = 5_000;

/** Waits before each background retry, ms (the last one repeats). */
export const RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000];

/**
 * ADR-0152: a channel that has not had a working Deepgram socket yet in this call (its token or first handshake
 * failed at the start, for example a slow server) is retried on this shorter schedule (the last one repeats)…
 */
export const QUICK_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 3_000, 5_000, 10_000];

/**
 * ADR-0152: …and goes back to Deepgram once its probe has been open this long, ms (instead of HEALTHY_MS), still
 * only at a pause. There is no unstable connection to guard against: Deepgram simply was not reachable yet. Before
 * ADR-0152 a slow token at Connect kept "Them" on the on-device engine for about 45 s (measured 1 Dec 2026).
 */
export const QUICK_RETURN_MS = 2_000;

/**
 * ADR-0151: Deepgram keeps sending messages but its processed audio has not moved for this long while the
 * channel's sound keeps arriving: the stream is stuck (a 17 s gap during a long monologue, 1 Dec 2026), ms.
 */
export const NO_PROGRESS_MS = 10_000;

/** ADR-0151: how many seconds with sound that stuck stretch needs (speech "clearly arriving", not a click). */
export const NO_PROGRESS_SOUND_S = 6;

/**
 * ADR-0151: a stalled or stuck stream is reconnected directly (a new socket; the audio since its last result is
 * sent again). A second one within this long moves the channel to the on-device engine instead, as before, ms.
 */
export const RECONNECT_AGAIN_MS = 60_000;

/** Why a channel moved to the on-device engine (or, ADR-0151, why its stream was reconnected). */
export type FailoverReason =
  | 'closed'
  | 'stalled'
  | 'offline'
  | 'token'
  | 'buffered'
  | 'open-failed'
  // ADR-0151: messages kept coming, but no audio was processed for NO_PROGRESS_MS while there was sound.
  | 'no-progress';

/** Which engine a channel uses now. */
export type ChannelEngine = 'deepgram' | 'local';

/** One channel's failover state. */
export class ChannelFailover {
  /** The engine in use. */
  engine: ChannelEngine = 'deepgram';
  /** When Deepgram last sent anything on the active socket (or it opened), or null. */
  private lastMessageAt: number | null = null;
  /** The first speech heard after the last message, or null. */
  private soundSince: number | null = null;
  /** How many retries have failed since the switch. */
  private failures = 0;
  /** When the next retry is due (Unix ms), or null while one runs or the channel is on Deepgram. */
  private retryAt: number | null = null;
  /** When the probe socket opened (Unix ms), or null. */
  private probeOpenedAt: number | null = null;
  /** ADR-0152: whether a socket of this channel has ever been open on Deepgram in this call. */
  private everOpened = false;
  /** ADR-0152: this stay on the on-device engine began before any socket worked (quick retries and return). */
  private quick = false;
  /** ADR-0152: when the channel moved to the on-device engine (Unix ms), or null on Deepgram. */
  private localSince: number | null = null;
  /** ADR-0151: the processed-to point last seen on the active socket (Unix ms), or null before any. */
  private progressValue: number | null = null;
  /** ADR-0151: when that point last moved, or the socket opened (Unix ms), or null. */
  private progressAt: number | null = null;
  /** ADR-0151: how many once-a-second checks had sound since the point last moved. */
  private soundSeconds = 0;
  /** ADR-0151: when the stream was last reconnected directly (Unix ms), or null. */
  private reconnectedAt: number | null = null;

  /**
   * The socket opened (at Connect, a direct reconnect, or a probe after a failover).
   *
   * @param now Unix ms.
   * Called from: cloudStt.ts
   */
  opened(now: number): void {
    this.lastMessageAt = now;
    this.soundSince = null;
    this.progressValue = null;
    this.progressAt = now;
    this.soundSeconds = 0;
    if (this.engine === 'local') {
      this.probeOpenedAt = now;
      this.retryAt = null;
    } else {
      this.everOpened = true;
    }
  }

  /**
   * A message arrived on the active socket.
   *
   * @param now Unix ms.
   * Called from: cloudStt.ts
   */
  message(now: number): void {
    this.lastMessageAt = now;
    this.soundSince = null;
  }

  /**
   * The channel's level showed speech.
   *
   * @param now Unix ms.
   * Called from: cloudStt.ts (from the capture's meters)
   */
  sound(now: number): void {
    if (this.soundSince === null) this.soundSince = now;
  }

  /**
   * Whether Deepgram has been silent for STALL_MS while speech kept arriving (only on Deepgram).
   *
   * @param now Unix ms.
   * @returns True when the stream should be reconnected (ADR-0151) or the channel moved.
   * Called from: cloudStt.ts (once a second)
   */
  stalled(now: number): boolean {
    if (this.engine !== 'deepgram' || this.lastMessageAt === null || this.soundSince === null) {
      return false;
    }
    return now - this.soundSince >= STALL_MS && now - this.lastMessageAt >= STALL_MS;
  }

  /**
   * ADR-0151: the once-a-second look at the active socket: how far it has processed, and whether this second had
   * sound.
   *
   * @param now         Unix ms.
   * @param processedTo The socket's processed-to point (Unix ms), or null before any result.
   * @param heard       True when the channel's meter had sound in the last second.
   * Called from: cloudStt.ts tick()
   */
  checkProgress(now: number, processedTo: number | null, heard: boolean): void {
    if (this.engine !== 'deepgram') return;
    if (processedTo !== this.progressValue) {
      this.progressValue = processedTo;
      this.progressAt = now;
      this.soundSeconds = 0;
      return;
    }
    if (heard) this.soundSeconds += 1;
  }

  /**
   * ADR-0151: whether the stream is stuck: nothing processed for NO_PROGRESS_MS while at least NO_PROGRESS_SOUND_S
   * seconds of sound arrived (only on Deepgram).
   *
   * @param now Unix ms.
   * @returns True when the stream should be reconnected.
   * Called from: cloudStt.ts tick()
   */
  stuck(now: number): boolean {
    return (
      this.engine === 'deepgram' &&
      this.progressAt !== null &&
      now - this.progressAt >= NO_PROGRESS_MS &&
      this.soundSeconds >= NO_PROGRESS_SOUND_S
    );
  }

  /**
   * ADR-0151: whether a stalled or stuck stream may be reconnected directly now (none in the last
   * RECONNECT_AGAIN_MS); if so, the reconnect is noted.
   *
   * @param now Unix ms.
   * @returns True to reconnect; false to move to the on-device engine instead.
   * Called from: cloudStt.ts
   */
  mayReconnect(now: number): boolean {
    if (this.reconnectedAt !== null && now - this.reconnectedAt < RECONNECT_AGAIN_MS) return false;
    this.reconnectedAt = now;
    this.lastMessageAt = null;
    this.soundSince = null;
    this.progressAt = null;
    this.soundSeconds = 0;
    return true;
  }

  /**
   * The channel moved to the on-device engine (or a probe failed): the next retry is scheduled.
   *
   * @param now Unix ms.
   * Called from: cloudStt.ts
   */
  failed(now: number): void {
    if (this.engine === 'local') this.failures += 1;
    else {
      // ADR-0152: the move itself: quick when no socket has worked yet in this call.
      this.quick = !this.everOpened;
      this.localSince = now;
    }
    this.engine = 'local';
    this.probeOpenedAt = null;
    this.lastMessageAt = null;
    this.soundSince = null;
    this.progressAt = null;
    const delays = this.quick ? QUICK_RETRY_DELAYS_MS : RETRY_DELAYS_MS;
    const delay = delays[Math.min(this.failures, delays.length - 1)]!;
    this.retryAt = now + delay;
  }

  /**
   * Whether a background retry should start now (on the on-device engine, no probe running).
   *
   * @param now Unix ms.
   * @returns True once the retry is due; it is then marked as running.
   * Called from: cloudStt.ts (once a second)
   */
  retryDue(now: number): boolean {
    if (this.engine !== 'local' || this.retryAt === null || now < this.retryAt) return false;
    this.retryAt = null;
    return true;
  }

  /**
   * Whether the probe has been healthy long enough to take the channel back.
   *
   * @param now   Unix ms.
   * @param pause True when both engines are at a pause on this channel.
   * @returns True to switch back now.
   * Called from: cloudStt.ts (once a second)
   */
  canReturn(now: number, pause: boolean): boolean {
    const healthy = this.quick ? QUICK_RETURN_MS : HEALTHY_MS;
    return (
      this.engine === 'local' &&
      this.probeOpenedAt !== null &&
      now - this.probeOpenedAt >= healthy &&
      pause
    );
  }

  /**
   * ADR-0152: what the trace says about the stay on the on-device engine (read before returned()).
   *
   * @param now Unix ms.
   * @returns Whether it was a quick (start-of-call) one, and how long it lasted, ms.
   * Called from: cloudStt.ts toCloud()
   */
  stay(now: number): { quick: boolean; localMs: number } {
    return { quick: this.quick, localMs: this.localSince === null ? 0 : now - this.localSince };
  }

  /**
   * The channel is back on Deepgram.
   *
   * @param now Unix ms.
   * Called from: cloudStt.ts
   */
  returned(now: number): void {
    this.engine = 'deepgram';
    this.failures = 0;
    this.retryAt = null;
    this.probeOpenedAt = null;
    this.lastMessageAt = now;
    this.soundSince = null;
    this.everOpened = true;
    this.quick = false;
    this.localSince = null;
    this.progressValue = null;
    this.progressAt = now;
    this.soundSeconds = 0;
  }
}
