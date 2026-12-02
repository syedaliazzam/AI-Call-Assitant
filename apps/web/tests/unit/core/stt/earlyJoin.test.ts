/**
 * Tests for apps/web/src/core/stt/earlyJoin.ts (ADR-0160): the audio captured from the Connect click goes in front of
 * the call window's own capture: in order, each moment once, cut where the own capture begins, with silence where a
 * stretch is missing; own chunks wait for it only briefly; late or repeated early audio is dropped; the amount kept
 * is bounded; End clears it. Each sample's value stands for the moment it was captured, so order and duplicates show.
 */
import { describe, expect, it } from 'vitest';
import { EARLY_MAX_SECONDS, EarlyJoin, JOIN_WAIT_MS } from '@/core/stt/earlyJoin';
import type { ChannelId } from '@/core/stt/protocol';

/** Unix ms of the test's start. */
const T0 = 1_700_000_000_000;
/** Samples per 80 ms chunk. */
const CHUNK = 1_280;
/** The small window's audio clock started 1 s before T0; the call's own starts at T0 + 2 s. */
const EARLY_OFFSET = T0 - 1_000;
const OWN_OFFSET = T0 + 2_000;

/**
 * A chunk of audio whose samples are the milliseconds since T0 at which they were captured.
 *
 * @param endUnix When its last sample was captured (Unix ms).
 * @returns The samples.
 */
const audioEnding = (endUnix: number): Float32Array =>
  Float32Array.from({ length: CHUNK }, (_, i) => endUnix - T0 - (CHUNK - 1 - i) / 16);

/** One emitted chunk. */
interface Out {
  /** Which channel. */
  channel: ChannelId;
  /** Its samples. */
  samples: Float32Array;
  /** When it ends, Unix ms. */
  endUnix: number;
  /** Whether it is early audio. */
  early: boolean;
}

/**
 * A join with its output.
 *
 * @returns The join, what it emitted and reported, and helpers to feed it by Unix time.
 */
function setup() {
  const out: Out[] = [];
  const joined: Record<ChannelId, number>[] = [];
  let ownHeard = false;
  const join = new EarlyJoin(
    (channel, samples, endTime, early) =>
      out.push({ channel, samples, endUnix: endTime * 1000 + OWN_OFFSET, early }),
    () => (ownHeard ? OWN_OFFSET : null),
    (ms) => joined.push(ms),
  );
  return {
    join,
    out,
    joined,
    /**
     * One early chunk.
     *
     * @param channel Which channel.
     * @param endUnix When it ends, Unix ms.
     * @returns Nothing.
     */
    early: (channel: ChannelId, endUnix: number) =>
      join.early(
        channel,
        audioEnding(endUnix),
        (endUnix - EARLY_OFFSET) / 1000,
        EARLY_OFFSET,
        endUnix,
      ),
    /**
     * One of the call window's own chunks.
     *
     * @param channel Which channel.
     * @param endUnix When it ends, Unix ms.
     */
    own: (channel: ChannelId, endUnix: number) => {
      ownHeard = true;
      join.own(channel, audioEnding(endUnix), (endUnix - OWN_OFFSET) / 1000, endUnix);
    },
  };
}

/**
 * One channel's output samples, in the order they were emitted.
 *
 * @param out     The output.
 * @param channel Which channel.
 * @returns The samples.
 */
const samplesOf = (out: Out[], channel: ChannelId): number[] =>
  out.filter((item) => item.channel === channel).flatMap((item) => [...item.samples]);

describe('EarlyJoin (ADR-0160)', () => {
  it('puts the early audio first: in order, each moment once, meeting the own audio', () => {
    const t = setup();
    t.join.begin();
    for (let end = 80; end <= 4_000; end += 80) {
      t.early('them', T0 + end);
      t.early('you', T0 + end);
    }
    // The own capture begins at 3,030 ms (its first chunk ends at 3,110): not on a chunk border of the early audio.
    for (let end = 3_110; end <= 3_510; end += 80) {
      t.own('them', T0 + end);
      t.own('you', T0 + end);
    }
    for (const channel of ['them', 'you'] as const) {
      const samples = samplesOf(t.out, channel);
      // 37 whole early chunks (2,960 of 3,030 ms) and 6 own ones.
      expect(samples.length).toBe((37 + 6) * CHUNK);
      // Every sample is 1/16 ms after the one before: no gap, no repeat, no disorder (rounding: a sample).
      const steps = samples.slice(1).map((sample, i) => sample - samples[i]!);
      expect(steps.reduce((a, b) => Math.min(a, b))).toBeGreaterThan(-0.07);
      expect(steps.reduce((a, b) => Math.max(a, b))).toBeLessThan(0.2);
      const chunks = t.out.filter((item) => item.channel === channel);
      expect(chunks[0]!.early).toBe(true);
      expect(chunks.at(-1)!.early).toBe(false);
      // Each chunk's time is the time of its audio on the call's clock.
      for (const chunk of chunks) {
        expect(Math.abs(chunk.samples.at(-1)! - (chunk.endUnix - T0))).toBeLessThan(0.2);
      }
    }
    // The two channels go out together in time order, "Them" first (the echo reference).
    const times = t.out.map((item) => item.endUnix);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(t.out[0]!.channel).toBe('them');
    expect(t.joined).toEqual([{ them: 2_960, you: 2_960 }]);
  });

  it('holds own chunks until the early audio reaches them, then passes everything straight on', () => {
    const t = setup();
    t.join.begin();
    t.early('them', T0 + 80);
    t.early('you', T0 + 80);
    t.own('them', T0 + 240);
    t.own('you', T0 + 240);
    expect(t.out).toEqual([]);
    t.early('them', T0 + 160);
    expect(t.out).toEqual([]);
    t.early('you', T0 + 160);
    expect(t.out.map((item) => [item.channel, item.endUnix - T0])).toEqual([
      ['them', 80],
      ['you', 80],
      ['them', 160],
      ['you', 160],
      ['them', 240],
      ['you', 240],
    ]);
    // Late early audio is dropped; own chunks pass at once.
    t.early('them', T0 + 240);
    t.own('them', T0 + 320);
    expect(t.out).toHaveLength(7);
  });

  it('drops audio sent twice', () => {
    const t = setup();
    t.join.begin();
    for (const channel of ['them', 'you'] as const) {
      for (const end of [80, 160, 80, 160, 240, 240]) t.early(channel, T0 + end);
    }
    t.own('them', T0 + 320);
    t.own('you', T0 + 320);
    expect(t.out.map((item) => item.endUnix - T0)).toEqual([80, 80, 160, 160, 240, 240, 320, 320]);
  });

  it('fills a missing stretch with silence, so later times stay right', () => {
    const t = setup();
    t.join.begin();
    for (const channel of ['them', 'you'] as const) {
      for (const end of [80, 160, 400]) t.early(channel, T0 + end);
      t.own(channel, T0 + 480);
    }
    const them = t.out.filter((item) => item.channel === 'them');
    expect(them.map((item) => item.endUnix - T0)).toEqual([80, 160, 240, 320, 400, 480]);
    expect(them[2]!.samples.every((sample) => sample === 0)).toBe(true);
    expect(them[4]!.samples.at(-1)).toBeCloseTo(400, 0);
  });

  it('never waits long: after JOIN_WAIT_MS the own audio goes on with what came', () => {
    const t = setup();
    t.join.begin();
    t.early('them', T0 + 80);
    for (let end = 160; end <= 240 + JOIN_WAIT_MS; end += 80) t.own('them', T0 + end);
    expect(t.out.length).toBeGreaterThan(0);
    expect(t.out[0]!.early).toBe(true);
  });

  it('without any early audio, own chunks go out as soon as that is known', () => {
    const t = setup();
    t.join.begin();
    t.own('them', T0 + 80);
    t.join.end(T0 + 90);
    expect(t.out).toHaveLength(1);
    expect(t.out[0]!.early).toBe(false);
  });

  it('without a join under way, own chunks pass straight through', () => {
    const t = setup();
    t.own('you', T0 + 80);
    expect(t.out).toHaveLength(1);
    expect(t.joined).toEqual([]);
  });

  it('keeps at most EARLY_MAX_SECONDS per channel', () => {
    const t = setup();
    t.join.begin();
    const last = (EARLY_MAX_SECONDS + 10) * 1_000;
    for (let end = 80; end <= last; end += 80) t.early('them', T0 + end);
    t.own('them', T0 + last + 80);
    t.join.end(T0 + last + 80);
    t.own('them', T0 + last + 80 + JOIN_WAIT_MS);
    const early = t.out.filter((item) => item.early);
    expect(early.length * 80).toBeLessThanOrEqual(EARLY_MAX_SECONDS * 1_000);
    expect(early.at(-1)!.endUnix - T0).toBe(last);
  });

  it('End clears what waits: nothing of it ever goes out', () => {
    const t = setup();
    t.join.begin();
    t.early('them', T0 + 80);
    t.own('them', T0 + 160);
    t.join.clear();
    t.join.release();
    t.own('them', T0 + 240);
    expect(t.out.map((item) => item.endUnix - T0)).toEqual([240]);
  });
});
