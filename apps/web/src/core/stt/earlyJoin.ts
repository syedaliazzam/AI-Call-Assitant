/**
 * File: apps/web/src/core/stt/earlyJoin.ts
 * Purpose: ADR-0160: puts the audio captured from the Connect click (core/audio/earlyCapture.ts, in the desktop
 *          app's small window) in front of the call window's own capture, so nothing said while the call window
 *          opened is lost, nothing is sent twice, and the order is kept:
 *          - the call window's own chunks wait (at most JOIN_WAIT_MS) until the early audio reaches the moment its
 *            own capture began;
 *          - the early audio is cut at exactly that moment and re-cut into 80 ms chunks on the call's own audio
 *            clock (missing stretches become silence, so Deepgram's stream time stays the capture time);
 *          - both channels then go out merged in time order, "Them" first, as live chunks do, so the echo canceller
 *            and the coupling gate see them as usual;
 *          - from then on own chunks pass straight through, and late early audio is dropped.
 *          Audio stays in memory only and is never logged.
 * Used by: src/core/stt/audio.worker.ts; tests/unit/core/stt/earlyJoin.test.ts
 * Depends on: src/core/audio/resample.ts (TARGET_SAMPLE_RATE), src/core/stt/protocol.ts (ChannelId)
 * Architecture: docs/decisions/ADR-0160-capture-from-the-connect-click.md
 */
import { TARGET_SAMPLE_RATE } from '../audio/resample';
import type { ChannelId } from './protocol';

/** The most early audio kept per channel, seconds (the Connect card gives up on a start after 60 s). */
export const EARLY_MAX_SECONDS = 60;

/** The longest the call window's own chunks wait for the last of the early audio, ms. */
export const JOIN_WAIT_MS = 1_500;

/** Samples per joined chunk: 80 ms, as the cloud worklet sends. */
const CHUNK = (TARGET_SAMPLE_RATE * 80) / 1000;

/** Both channels, "Them" first (its sound is the echo reference for "You"). */
const CHANNELS: readonly ChannelId[] = ['them', 'you'];

/** A stretch of one channel's audio ending at a time on an audio clock. */
interface Piece {
  /** 16 kHz samples. */
  samples: Float32Array;
  /** When the last sample was captured, audio-clock seconds. */
  endTime: number;
}

/** One channel's waiting audio. */
interface Waiting {
  /** Early pieces, oldest first (the small window's audio clock). */
  early: Piece[];
  /** The call window's own chunks, held until the join. */
  own: Piece[];
}

/** How much early audio each channel got at the join, ms. */
export type EarlyJoined = Record<ChannelId, number>;

/**
 * When a piece began.
 *
 * @param piece The piece.
 * @returns Audio-clock seconds.
 */
const startOf = (piece: Piece): number => piece.endTime - piece.samples.length / TARGET_SAMPLE_RATE;

/** Joins the early audio and the call window's own audio. */
export class EarlyJoin {
  /** True from begin() until the join (own chunks are held meanwhile). */
  private joining = false;
  /** True once no more early audio is coming. */
  private ended = false;
  /** Unix ms minus audio-clock ms of the small window's capture, or null before any early audio. */
  private earlyOffsetMs: number | null = null;
  /** When the first own chunk arrived (the wait's start), ms on the caller's clock. */
  private firstOwnAt: number | null = null;
  /** The waiting audio. */
  private waiting: Record<ChannelId, Waiting> = {
    them: { early: [], own: [] },
    you: { early: [], own: [] },
  };

  /**
   * @param emit     Receives the chunks in order (the call's own audio clock); `early` marks the early audio.
   * @param offsetMs The call's own capture clock (Unix ms minus audio-clock ms), or null before any own chunk.
   * @param onJoined Told just before the joined audio is emitted, with how much each channel got.
   */
  constructor(
    private readonly emit: (
      channel: ChannelId,
      samples: Float32Array,
      endTime: number,
      early: boolean,
    ) => void,
    private readonly offsetMs: () => number | null,
    private readonly onJoined: (joined: EarlyJoined) => void,
  ) {}

  /**
   * Early audio is coming: own chunks wait for it.
   *
   * Called from: audio.worker.ts ('early-begin')
   */
  begin(): void {
    this.clear();
    this.joining = true;
  }

  /**
   * Takes early audio. Audio already taken (sent twice) and audio after the join are dropped.
   *
   * @param channel  Which channel.
   * @param samples  16 kHz samples.
   * @param endTime  Capture time of the last sample (the small window's audio clock, seconds).
   * @param offsetMs That clock's Unix ms minus audio-clock ms.
   * @param now      The caller's clock, ms.
   * Called from: audio.worker.ts ('early')
   */
  early(
    channel: ChannelId,
    samples: Float32Array,
    endTime: number,
    offsetMs: number,
    now: number,
  ): void {
    if (!this.joining || this.ended) return;
    this.earlyOffsetMs = offsetMs;
    const list = this.waiting[channel].early;
    const last = list.at(-1);
    const piece = { samples, endTime };
    // Half a millisecond of rounding is allowed; anything further back was already taken.
    if (last && startOf(piece) < last.endTime - 0.0005) return;
    list.push(piece);
    while (list.length > 0 && list[0]!.endTime <= endTime - EARLY_MAX_SECONDS) list.shift();
    this.check(now);
  }

  /**
   * No more early audio is coming.
   *
   * @param now The caller's clock, ms.
   * Called from: audio.worker.ts ('early-end')
   */
  end(now: number): void {
    if (!this.joining) return;
    this.ended = true;
    this.check(now);
  }

  /**
   * Takes one of the call window's own chunks: held until the join, passed straight on after it.
   *
   * @param channel Which channel.
   * @param samples 16 kHz samples.
   * @param endTime Capture time of the last sample (the call's audio clock, seconds).
   * @param now     The caller's clock, ms.
   * Called from: audio.worker.ts (each worklet chunk)
   */
  own(channel: ChannelId, samples: Float32Array, endTime: number, now: number): void {
    if (!this.joining) {
      this.emit(channel, samples, endTime, false);
      return;
    }
    this.waiting[channel].own.push({ samples, endTime });
    this.firstOwnAt ??= now;
    this.check(now);
  }

  /**
   * Joins now with whatever arrived.
   *
   * Called from: audio.worker.ts ('detach'); check()
   */
  release(): void {
    if (!this.joining) return;
    this.joining = false;
    const out: { channel: ChannelId; piece: Piece; early: boolean }[] = [];
    const joined: EarlyJoined = { you: 0, them: 0 };
    for (const channel of CHANNELS) {
      const chunks = this.joinChannel(channel);
      joined[channel] = Math.round((chunks.length * CHUNK * 1000) / TARGET_SAMPLE_RATE);
      for (const piece of chunks) out.push({ channel, piece, early: true });
      for (const piece of this.waiting[channel].own) out.push({ channel, piece, early: false });
    }
    this.clear();
    // Time order; a stable sort keeps "Them" before "You" for equal times (its sound is the reference).
    out.sort((a, b) => a.piece.endTime - b.piece.endTime);
    this.onJoined(joined);
    for (const { channel, piece, early } of out) {
      this.emit(channel, piece.samples, piece.endTime, early);
    }
  }

  /**
   * Forgets everything waiting (End, or a new start).
   *
   * Called from: audio.worker.ts ('stop'); begin(), release()
   */
  clear(): void {
    this.joining = false;
    this.ended = false;
    this.earlyOffsetMs = null;
    this.firstOwnAt = null;
    this.waiting = { them: { early: [], own: [] }, you: { early: [], own: [] } };
  }

  /**
   * Joins when it can: both channels' early audio reaches where their own audio begins, or no early audio is left
   * to come, or the wait is over.
   *
   * @param now The caller's clock, ms.
   */
  private check(now: number): void {
    if (!this.joining || this.firstOwnAt === null) return;
    const nothingEarly = CHANNELS.every((channel) => this.waiting[channel].early.length === 0);
    const reached = CHANNELS.every((channel) => {
      const { early, own } = this.waiting[channel];
      if (own.length === 0) return false;
      if (this.ended) return true;
      const cut = this.cutTime(channel);
      return cut !== null && early.length > 0 && early.at(-1)!.endTime >= cut;
    });
    if (reached || (this.ended && nothingEarly) || now - this.firstOwnAt >= JOIN_WAIT_MS) {
      this.release();
    }
  }

  /**
   * Where a channel's own audio begins, on the small window's audio clock.
   *
   * @param channel Which channel.
   * @returns Seconds, or null before its first own chunk or any early audio.
   */
  private cutTime(channel: ChannelId): number | null {
    const first = this.waiting[channel].own[0];
    const offset = this.offsetMs();
    if (!first || offset === null || this.earlyOffsetMs === null) return null;
    return (startOf(first) * 1000 + offset - this.earlyOffsetMs) / 1000;
  }

  /**
   * A channel's early audio up to where its own begins, as 80 ms chunks on the call's audio clock. The chunks are
   * laid back from that moment, so they meet the own audio exactly (less than one chunk of the very start is left
   * out).
   *
   * @param channel Which channel.
   * @returns The chunks, oldest first (empty without early audio or own audio).
   */
  private joinChannel(channel: ChannelId): Piece[] {
    const { early, own } = this.waiting[channel];
    const cut = this.cutTime(channel);
    if (cut === null || early.length === 0) return [];
    const from = startOf(early[0]!);
    // A hundredth of a sample of slack, so rounding never costs a whole chunk.
    const total = Math.floor((cut - from) * TARGET_SAMPLE_RATE + 0.01);
    const count = Math.min(
      Math.floor(total / CHUNK),
      Math.floor((EARLY_MAX_SECONDS * TARGET_SAMPLE_RATE) / CHUNK),
    );
    if (count <= 0) return [];
    // Silence where a stretch is missing: the stream's length must match the time that passed.
    const length = count * CHUNK;
    const joined = new Float32Array(length);
    const begin = cut - length / TARGET_SAMPLE_RATE;
    for (const piece of early) {
      const at = Math.round((startOf(piece) - begin) * TARGET_SAMPLE_RATE);
      const skip = Math.max(0, -at);
      const take = Math.min(piece.samples.length - skip, length - Math.max(0, at));
      if (take > 0) joined.set(piece.samples.subarray(skip, skip + take), Math.max(0, at));
    }
    const ownStart = startOf(own[0]!);
    const step = CHUNK / TARGET_SAMPLE_RATE;
    return Array.from({ length: count }, (_, i) => ({
      samples: joined.slice(i * CHUNK, (i + 1) * CHUNK),
      endTime: ownStart - (count - 1 - i) * step,
    }));
  }
}
