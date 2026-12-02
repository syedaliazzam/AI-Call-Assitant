/**
 * Tests for apps/web/src/core/stt/cloudStt.ts (ADR-0076, investigation C1/C9): sockets open at attach with
 * one token for both channels; chunks go to the channel's socket; a dropped socket, a stall, a failed token
 * or going offline moves that channel alone to the on-device engine, with the audio Deepgram had not finished
 * replayed from the 10 s store on the call's one clock; a background probe takes the channel back after 30 s
 * healthy at a pause; a press waits for "processed up to" (or the on-device engine's drain); and a handshake
 * refused with the optional parameters is retried without them. ADR-0101: the microphone's Flux voice stream
 * opens with the microphone channel (English sessions, when the page listens for it), gets every microphone
 * chunk, sends its events apart from the transcript's, reopens after a drop, and closes with the channel.
 * ADR-0160: the audio captured since the Connect click goes to the sockets first and in order, in one allowed burst,
 * never to the voice stream; the store reaches back over it while the call starts; a token fetched before Connect is
 * not used once it is about to end; End clears everything.
 */
import type { SttTokenResponse } from '@kite/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromAudioWorker } from '@/core/stt/audioProtocol';
import {
  createCloudStt,
  START_RING_MS,
  VOICE_RETRY_MS,
  type CloudSttDeps,
  type CloudSttHandlers,
} from '@/core/stt/cloudStt';
import type { CloudEvent, SocketLike } from '@/core/stt/deepgram';
import { HEALTHY_MS } from '@/core/stt/failover';
import type { ChannelId } from '@/core/stt/protocol';
import { SttTokenError } from '@/core/stt/sttToken';

/** A fake WebSocket that the test opens, feeds and closes. */
class FakeSocket implements SocketLike {
  readyState = 0;
  bufferedAmount = 0;
  sent: (string | ArrayBuffer)[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor(readonly url: string) {}
  send(data: string | ArrayBuffer) {
    this.sent.push(data);
  }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code } as CloseEvent);
  }
  /** Opens it. */
  open() {
    this.readyState = 1;
    this.onopen?.({} as Event);
  }
  /**
   * Receives a message.
   *
   * @param message The parsed message to deliver.
   */
  receive(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
  }
}

/** The token reply. */
const TOKEN: SttTokenResponse = {
  token: 'short-token',
  expiresIn: 60,
  host: 'api.eu.deepgram.com',
  models: { them: 'flux-general-en', you: 'nova-3' },
};

/**
 * Everything one test needs.
 *
 * @param options.token    The token fetcher (default: a good reply).
 * @param options.autoOpen False to open sockets by hand.
 * @param options.voice    ADR-0101: true to listen for the voice stream's events.
 * @param options.language ADR-0101: the session's language (default 'en').
 * @returns The object under test and its fakes.
 */
function setup(
  options: {
    token?: () => Promise<SttTokenResponse>;
    autoOpen?: boolean;
    voice?: boolean;
    language?: 'en' | 'multi';
  } = {},
) {
  const sockets: FakeSocket[] = [];
  let clock = 1_700_000_000_000;
  let worker!: {
    postMessage: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
    onmessage: ((event: MessageEvent<FromAudioWorker>) => void) | null;
  };
  let offline: (() => void) | null = null;
  const local = {
    accept: vi.fn(),
    detach: vi.fn(),
    drain: vi.fn(async () => undefined),
    setClock: vi.fn(),
  };
  const events: [ChannelId, CloudEvent][] = [];
  const engines: [ChannelId, string, string][] = [];
  const gaps: [ChannelId, number, number][] = [];
  // Batch D: the trace events (codes, counts and times only).
  const traces: [string, Record<string, unknown>][] = [];
  // ADR-0101: the voice stream's events.
  const voiceEvents: CloudEvent[] = [];
  // ADR-0160: what the page is told once the early audio is joined.
  const joinedReports: Record<ChannelId, number>[] = [];
  const handlers: CloudSttHandlers = {
    ...(options.voice ? { onVoiceEvent: (event: CloudEvent) => voiceEvents.push(event) } : {}),
    onTrace: (kind, fields) => traces.push([kind, fields]),
    onEarlyJoined: (ms) => joinedReports.push(ms),
    onEvent: (channel, event) => events.push([channel, event]),
    onEngine: (channel, engine, reason) => engines.push([channel, engine, reason]),
    onGap: (channel, from, to) => gaps.push([channel, from, to]),
  };
  let idle = true;
  const fetchToken = vi.fn(options.token ?? (async () => TOKEN));
  const deps: Partial<CloudSttDeps> = {
    fetchToken,
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      // Open on the next microtask, as a real handshake would (later), unless the test drives it.
      if (options.autoOpen !== false) queueMicrotask(() => socket.open());
      return socket;
    },
    createAudioWorker: () => {
      worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null };
      return worker as unknown as ReturnType<CloudSttDeps['createAudioWorker']>;
    },
    createAudioContext: () =>
      ({
        state: 'running',
        audioWorklet: { addModule: async () => undefined },
        createMediaStreamSource: () => ({ connect: () => undefined, disconnect: () => undefined }),
        resume: async () => undefined,
        close: async () => undefined,
      }) as unknown as AudioContext,
    createWorkletNode: () =>
      ({
        port: { postMessage: () => undefined, close: () => undefined },
        disconnect: () => undefined,
      }) as unknown as AudioWorkletNode,
    origin: 'https://kite.test',
    now: () => clock,
    online: () => true,
    watchOffline: (callback) => {
      offline = callback;
      return () => undefined;
    },
  };
  const cloud = createCloudStt({
    local: () => local,
    language: options.language ?? 'en',
    keyterms: ['Northwind'],
    localIdle: () => idle,
    handlers,
    deps,
  });
  /**
   * One 80 ms chunk of a channel arriving from the audio worker.
   *
   * @param channel Which channel.
   * @param endTime Its end on the audio clock, s.
   * @param early   ADR-0160: audio from before this window's own capture.
   * @returns Nothing.
   */
  const chunk = (channel: ChannelId, endTime: number, early = false) =>
    worker.onmessage?.({
      data: {
        type: 'chunk',
        channel,
        pcm: new ArrayBuffer(2_560),
        samples: new Float32Array(1_280),
        endTime,
        // Unix ms − audio ms.
        offsetMs: 1_700_000_000_000 - 100_000,
        ...(early ? { early } : {}),
      },
    } as MessageEvent<FromAudioWorker>);
  return {
    cloud,
    /**
     * ADR-0160: the audio worker joined the early audio.
     *
     * @param ms How much each channel got, ms.
     * @returns Nothing.
     */
    joined: (ms: Record<ChannelId, number>) =>
      worker.onmessage?.({ data: { type: 'early-joined', ms } } as MessageEvent<FromAudioWorker>),
    /**
     * What the page sent the audio worker.
     *
     * @returns The messages.
     */
    toWorker: () => worker.postMessage.mock.calls.map(([message]) => message as { type: string }),
    joinedReports,
    sockets,
    local,
    events,
    voiceEvents,
    engines,
    gaps,
    traces,
    fetchToken,
    chunk,
    advance: (ms: number) => {
      clock += ms;
    },
    goOffline: () => offline?.(),
    setIdle: (value: boolean) => {
      idle = value;
    },
  };
}

/**
 * Lets the background socket opening (token, handshake) finish.
 *
 * @returns Resolves after a few turns of the microtask queue.
 */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

/** A stream stand-in (the fake AudioContext never reads it). */
const stream = {} as MediaStream;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('cloud transcription', () => {
  it('opens one socket per channel with one token, Flux for Them and Nova-3 for You, and sends chunks', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await t.cloud.attach('you', stream);
    await flush();
    expect(t.fetchToken).toHaveBeenCalledTimes(1);
    expect(t.sockets.map((socket) => new URL(socket.url).pathname)).toEqual([
      '/v2/listen',
      '/v1/listen',
    ]);
    expect(new URL(t.sockets[0]!.url).searchParams.getAll('keyterm')).toEqual(['Northwind']);
    expect(t.engines).toEqual([
      ['them', 'deepgram', 'start'],
      ['you', 'deepgram', 'start'],
    ]);
    t.chunk('them', 100.08);
    t.chunk('you', 100.08);
    expect(t.sockets[0]!.sent).toHaveLength(1);
    expect(t.sockets[1]!.sent).toHaveLength(1);
    expect(t.local.accept).not.toHaveBeenCalled();
    // Events carry capture times: stream start 100.0 s = Unix 1,700,000,000,000.
    t.sockets[0]!.receive({
      type: 'TurnInfo',
      event: 'Update',
      turn_index: 0,
      audio_window_start: 0.2,
      audio_window_end: 0.5,
      transcript: 'Hi',
    });
    // Batch D (P0-A): 0.5 s minus the 0.4 s lead is before the window (0.2 s): the line starts at 0.2 s.
    expect(t.events).toEqual([
      [
        'them',
        {
          type: 'partial',
          text: 'Hi',
          tStart: 1_700_000_000_200,
          tEnd: 1_700_000_000_500,
          audioFrom: 1_700_000_000_200,
        },
      ],
    ]);
    // Batch D: the trace says each socket opened with the optional parameters and how many keyterms.
    expect(t.traces.filter(([kind]) => kind === 'socket-open').map(([, fields]) => fields)).toEqual(
      [
        expect.objectContaining({ channel: 'them', optional: true, kind: 'flux', terms: 1 }),
        expect.objectContaining({ channel: 'you', optional: true, kind: 'nova', terms: 1 }),
      ],
    );
    // Batch D (P0-A): a Flux final line records where its start came from (no words in the trace).
    t.sockets[0]!.receive({
      type: 'TurnInfo',
      event: 'EndOfTurn',
      turn_index: 0,
      audio_window_start: 0.2,
      audio_window_end: 0.9,
      transcript: 'Hi there',
    });
    expect(t.traces.find(([kind]) => kind === 'flux-start')).toEqual([
      'flux-start',
      { channel: 'them', source: 'first-words' },
    ]);
    t.cloud.stop();
  });

  it('Connect does not wait for Deepgram: audio until the socket opens is sent first, on its clock', async () => {
    const t = setup({ autoOpen: false });
    await t.cloud.attach('them', stream);
    t.chunk('them', 100.08);
    t.chunk('them', 100.16);
    await vi.waitFor(() => expect(t.sockets).toHaveLength(1));
    t.sockets[0]!.open();
    await flush();
    expect(t.sockets[0]!.sent).toHaveLength(2);
    expect(t.engines).toEqual([['them', 'deepgram', 'start']]);
    // The stream starts with the first chunk kept (audio 100.0 s = Unix 1,700,000,000,000).
    t.sockets[0]!.receive({
      type: 'TurnInfo',
      event: 'Update',
      turn_index: 0,
      audio_window_start: 0.04,
      audio_window_end: 0.16,
      transcript: 'Hi',
    });
    expect(t.events[0]?.[1]).toMatchObject({ tStart: 1_700_000_000_040 });
    t.cloud.stop();
  });

  it('a dropped socket moves that channel alone to the on-device engine, replaying from the open line', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await t.cloud.attach('you', stream);
    await flush();
    for (let i = 1; i <= 25; i += 1) t.chunk('them', 100 + i * 0.08);
    // Deepgram had a grey line from 1.0 s into the stream: audio 101.0 s (the stream started at 100.08 − 0.08).
    t.sockets[0]!.receive({
      type: 'TurnInfo',
      event: 'Update',
      turn_index: 0,
      audio_window_start: 1.0,
      audio_window_end: 1.5,
      transcript: 'What is',
    });
    t.sockets[0]!.close(1006);
    expect(t.engines.at(-1)).toEqual(['them', 'local', 'closed']);
    expect(t.cloud.engineOf('them')).toBe('local');
    expect(t.cloud.engineOf('you')).toBe('deepgram');
    // The cloud grey line is dropped; the on-device engine gets the clock, then the audio from it on.
    expect(t.events.at(-1)?.[1]).toMatchObject({ type: 'partial', text: '' });
    expect(t.local.setClock).toHaveBeenCalledWith(1_700_000_000_000 - 100_000);
    const replayed = t.local.accept.mock.calls;
    expect(replayed.length).toBeGreaterThan(0);
    expect(replayed.every((call) => call[0] === 'them' && call[3] === true)).toBe(true);
    // From the chunk holding the line's start (audio 101.0 s) on, nothing earlier.
    const firstEnd = Math.min(...replayed.map((call) => call[2] as number));
    expect(firstEnd).toBeGreaterThan(101.0);
    expect(firstEnd).toBeLessThanOrEqual(101.08);
    // New chunks go to the on-device engine now.
    t.chunk('them', 102.08);
    expect(t.local.accept.mock.calls.at(-1)?.slice(0, 2)).toEqual([
      'them',
      expect.any(Float32Array),
    ]);
    expect(t.gaps).toEqual([]);
    t.cloud.stop();
  });

  it('a failed token starts both channels on the on-device engine (Connect still works)', async () => {
    const t = setup({
      token: async () => {
        throw new SttTokenError('upstream_error', 'refused');
      },
    });
    await t.cloud.attach('them', stream);
    await t.cloud.attach('you', stream);
    await flush();
    expect(t.engines).toEqual([
      ['them', 'local', 'token'],
      ['you', 'local', 'token'],
    ]);
    t.chunk('you', 100.08);
    expect(t.local.accept).toHaveBeenCalledWith('you', expect.any(Float32Array), 100.08);
    t.cloud.stop();
  });

  it('ADR-0151: a stall (speech, no message for 3 s) reconnects that stream; a second within a minute fails over', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await t.cloud.attach('you', stream);
    await flush();
    t.cloud.sound('them');
    t.advance(3_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();
    // A new "Them" socket; the call and the microphone's socket carry on, nothing on the on-device engine.
    expect(t.cloud.engineOf('them')).toBe('deepgram');
    expect(t.sockets).toHaveLength(3);
    expect(t.sockets[0]!.readyState).toBe(3);
    expect(t.sockets[1]!.readyState).toBe(1);
    expect(t.traces.find(([kind]) => kind === 'reconnect')?.[1]).toEqual({
      channel: 'them',
      reason: 'stalled',
    });
    expect(t.traces.find(([kind]) => kind === 'reconnected')?.[1]).toMatchObject({
      channel: 'them',
      reason: 'stalled',
    });
    expect(t.engines).not.toContainEqual(['them', 'local', 'stalled']);
    // A second stall within a minute: the on-device engine, as before ADR-0151.
    t.cloud.sound('them');
    t.advance(3_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.engines).toContainEqual(['them', 'local', 'stalled']);
    t.goOffline();
    expect(t.engines).toContainEqual(['you', 'local', 'offline']);
    t.cloud.stop();
  });

  it('ADR-0151: Flux sending but processing nothing for 10 s while they speak is reconnected from its open line', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await flush();
    for (let i = 1; i <= 25; i += 1) t.chunk('them', 100 + i * 0.08);
    const update = {
      type: 'TurnInfo',
      event: 'Update',
      turn_index: 0,
      audio_window_start: 1.0,
      audio_window_end: 1.5,
      transcript: 'What is',
    };
    // Messages keep coming (no stall), but the processed window never moves past 1.5 s.
    for (let second = 0; second < 11; second += 1) {
      t.cloud.sound('them');
      t.sockets[0]!.receive(update);
      t.advance(1_000);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    await flush();
    expect(t.traces.find(([kind]) => kind === 'reconnect')?.[1]).toEqual({
      channel: 'them',
      reason: 'no-progress',
    });
    expect(t.cloud.engineOf('them')).toBe('deepgram');
    // The grey line goes; the new socket hears its audio again (from the line's start, not everything kept),
    // and nothing went to the on-device engine.
    expect(t.events.at(-1)?.[1]).toMatchObject({ type: 'partial', text: '' });
    const fresh = t.sockets.at(-1)!;
    expect(fresh).not.toBe(t.sockets[0]);
    expect(fresh.sent.length).toBeGreaterThan(0);
    expect(fresh.sent.length).toBeLessThan(25);
    expect(t.local.accept).not.toHaveBeenCalled();
    t.cloud.stop();
  });

  it('ADR-0151: a "You" (Nova-3) socket is never reconnected for no progress (it may stay quiet in noise)', async () => {
    const t = setup();
    await t.cloud.attach('you', stream);
    await flush();
    for (let second = 0; second < 15; second += 1) {
      t.cloud.sound('you');
      // Messages keep coming, so it is not stalled either.
      t.sockets[0]!.receive({ type: 'Metadata' });
      t.advance(1_000);
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(t.traces.some(([kind]) => kind === 'reconnect')).toBe(false);
    t.cloud.stop();
  });

  it('ADR-0152: a slow token at Connect: on-device first, back to Deepgram 2 s after the token comes, at a pause', async () => {
    let calls = 0;
    const t = setup({
      token: async () => {
        calls += 1;
        if (calls === 1) throw new SttTokenError('upstream_error', 'slow');
        return TOKEN;
      },
    });
    await t.cloud.attach('them', stream);
    await flush();
    expect(t.engines).toEqual([['them', 'local', 'token']]);
    // The retry after 1 s gets the token; its probe opens (muted) and the on-device engine still writes.
    t.advance(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await flush();
    expect(t.sockets).toHaveLength(1);
    expect(t.cloud.engineOf('them')).toBe('local');
    // Mid-line on the on-device engine: it waits for the pause.
    t.setIdle(false);
    t.advance(2_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.cloud.engineOf('them')).toBe('local');
    t.setIdle(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.cloud.engineOf('them')).toBe('deepgram');
    expect(t.engines.at(-1)).toEqual(['them', 'deepgram', 'recovered']);
    expect(t.traces.filter(([kind]) => kind === 'failover').map(([, fields]) => fields)).toEqual([
      { channel: 'them', to: 'local', reason: 'token' },
      { channel: 'them', to: 'deepgram', reason: 'recovered', quick: true, localMs: 3_000 },
    ]);
    t.cloud.stop();
  });

  it('ADR-0151: the burst sent when a socket opens late is not taken for "cannot keep up"', async () => {
    const t = setup({ autoOpen: false });
    await t.cloud.attach('them', stream);
    // 8 s said while the socket opened (a slow handshake).
    for (let i = 1; i <= 100; i += 1) t.chunk('them', 100 + i * 0.08);
    await vi.waitFor(() => expect(t.sockets).toHaveLength(1));
    t.sockets[0]!.open();
    await flush();
    expect(t.sockets[0]!.sent).toHaveLength(100);
    // The burst is still in the send queue (16 kHz, 16-bit: 32,000 bytes a second).
    t.sockets[0]!.bufferedAmount = 8 * 32_000;
    t.chunk('them', 108.08);
    expect(t.cloud.engineOf('them')).toBe('deepgram');
    // More than 5 s on top of the burst: the connection really cannot keep up.
    t.sockets[0]!.bufferedAmount = 14 * 32_000;
    t.chunk('them', 108.16);
    expect(t.engines.at(-1)).toEqual(['them', 'local', 'buffered']);
    t.cloud.stop();
  });

  it('ADR-0151: alive() and deadChannel() tell the page whether the call is really transcribed', async () => {
    const t = setup({ autoOpen: false });
    await t.cloud.attach('them', stream);
    expect(t.cloud.alive()).toBe(true);
    // Opening counts as served.
    expect(t.cloud.deadChannel()).toBeNull();
    await vi.waitFor(() => expect(t.sockets).toHaveLength(1));
    t.sockets[0]!.open();
    await flush();
    expect(t.cloud.deadChannel()).toBeNull();
    t.cloud.stop();
    expect(t.cloud.alive()).toBe(false);
  });

  it('retries in the background and switches back after 30 s healthy, only at a pause', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await flush();
    t.chunk('them', 100.08);
    t.sockets[0]!.close(1006);
    expect(t.cloud.engineOf('them')).toBe('local');
    // The first retry is due after 1 s.
    t.advance(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.sockets).toHaveLength(2);
    // Still on the on-device engine while the probe proves itself; its chunks go to both.
    t.chunk('them', 100.16);
    expect(t.sockets[1]!.sent).toHaveLength(1);
    expect(t.local.accept.mock.calls.at(-1)?.[2]).toBe(100.16);
    // Its words are not shown meanwhile.
    t.sockets[1]!.receive({
      type: 'TurnInfo',
      event: 'Update',
      turn_index: 0,
      audio_window_start: 0,
      audio_window_end: 0.5,
      transcript: 'muted words',
    });
    expect(
      t.events.some(([, event]) => event.type === 'partial' && event.text === 'muted words'),
    ).toBe(false);
    t.sockets[1]!.receive({
      type: 'TurnInfo',
      event: 'EndOfTurn',
      turn_index: 0,
      audio_window_start: 0,
      audio_window_end: 0.9,
      transcript: 'muted words',
    });
    // Healthy long enough, but the on-device engine is mid-line: not yet.
    t.setIdle(false);
    t.advance(HEALTHY_MS);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.cloud.engineOf('them')).toBe('local');
    t.setIdle(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.cloud.engineOf('them')).toBe('deepgram');
    expect(t.engines.at(-1)).toEqual(['them', 'deepgram', 'recovered']);
    expect(t.local.detach).toHaveBeenCalledWith('them');
    t.cloud.stop();
  });

  it('a press waits for "processed up to" on Deepgram, but not when the channel was quiet', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await flush();
    t.chunk('them', 100.08);
    // Quiet and between turns: nothing to wait for.
    await expect(t.cloud.catchUp('them', 1_700_000_002_000, 300)).resolves.toEqual({
      waitedMs: 0,
      timedOut: false,
    });
    t.cloud.sound('them');
    const waiting = t.cloud.catchUp('them', 1_700_000_002_000, 300);
    t.sockets[0]!.receive({
      type: 'TurnInfo',
      event: 'Update',
      turn_index: 0,
      audio_window_start: 1,
      audio_window_end: 1.95,
      transcript: 'And why?',
    });
    await expect(waiting).resolves.toMatchObject({ timedOut: false });
    t.cloud.stop();
  });

  it('a press on the on-device fallback waits for its worker to finish what it was given', async () => {
    const t = setup({
      token: async () => {
        throw new SttTokenError('network', 'offline');
      },
    });
    await t.cloud.attach('them', stream);
    await flush();
    await t.cloud.catchUp('them', 1_700_000_002_000, 300);
    expect(t.local.drain).toHaveBeenCalledWith(300);
    t.cloud.stop();
  });

  it('a handshake refused with the optional parameters is tried again without them', async () => {
    const t = setup({ autoOpen: false });
    const attaching = t.cloud.attach('them', stream);
    await vi.waitFor(() => expect(t.sockets).toHaveLength(1));
    t.sockets[0]!.close(1006);
    await vi.waitFor(() => expect(t.sockets).toHaveLength(2));
    t.sockets[1]!.open();
    await attaching;
    await flush();
    expect(new URL(t.sockets[0]!.url).searchParams.has('keyterm')).toBe(true);
    expect(new URL(t.sockets[1]!.url).searchParams.has('keyterm')).toBe(false);
    expect(new URL(t.sockets[1]!.url).searchParams.get('mip_opt_out')).toBe('true');
    expect(t.cloud.engineOf('them')).toBe('deepgram');
    t.cloud.stop();
  });

  it('End: detach ends each socket with CloseStream, and drain waits for them and the fallback', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await flush();
    t.chunk('them', 100.08);
    t.cloud.detach('them');
    expect(t.sockets[0]!.sent.at(-1)).toBe(JSON.stringify({ type: 'CloseStream' }));
    t.sockets[0]!.close(1000);
    await t.cloud.drain(1_000);
    expect(t.local.drain).toHaveBeenCalled();
    // An expected close is not a failover.
    expect(t.engines).toEqual([['them', 'deepgram', 'start']]);
    t.cloud.stop();
  });
});

describe('Batch C (P1-3): keyterms changed during the call', () => {
  it('sends Configure on the Flux socket at once, and opens later sockets with the new list', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await t.cloud.attach('you', stream);
    await flush();
    const them = t.sockets[0]!;
    const you = t.sockets[1]!;
    t.cloud.setKeyterms(['Northwind', 'Kafka']);
    expect(them.sent.at(-1)).toBe(
      JSON.stringify({ type: 'Configure', keyterms: ['Northwind', 'Kafka'] }),
    );
    // Nova-3 ("You") is not reconnected: nothing is sent to it.
    expect(you.sent.filter((data) => typeof data === 'string')).toEqual([]);
    // The same list again sends nothing more.
    const count = them.sent.length;
    t.cloud.setKeyterms(['Northwind', 'Kafka']);
    expect(them.sent).toHaveLength(count);
    // A reconnect (after a lost socket) opens with the new list.
    you.close(1006);
    t.advance(1_500);
    vi.advanceTimersByTime(1_500);
    await flush();
    const reopened = t.sockets.at(-1)!;
    expect(reopened).not.toBe(you);
    expect(new URL(reopened.url).searchParams.getAll('keyterm')).toEqual(['Northwind', 'Kafka']);
  });
});

describe('ADR-0101: the microphone voice stream', () => {
  it('opens a Flux stream on the microphone too, feeds it every microphone chunk, and keeps its events apart', async () => {
    const t = setup({ voice: true });
    await t.cloud.attach('you', stream);
    await flush();
    const paths = t.sockets.map((socket) => new URL(socket.url).pathname);
    expect([...paths].sort()).toEqual(['/v1/listen', '/v2/listen']);
    const voice = t.sockets.find((socket) => socket.url.includes('/v2/listen'))!;
    const nova = t.sockets.find((socket) => socket.url.includes('/v1/listen'))!;
    expect(new URL(voice.url).searchParams.get('model')).toBe('flux-general-en');
    expect(t.cloud.voiceReady()).toBe(true);
    t.chunk('you', 100.08);
    expect(nova.sent).toHaveLength(1);
    expect(voice.sent).toHaveLength(1);
    voice.receive({
      type: 'TurnInfo',
      event: 'EagerEndOfTurn',
      turn_index: 0,
      audio_window_start: 0,
      audio_window_end: 0.5,
      transcript: 'What is the fee',
      end_of_turn_confidence: 0.6,
    });
    expect(t.voiceEvents.some((event) => event.type === 'turn' && event.event === 'eager')).toBe(
      true,
    );
    // The transcript's events never carry the voice stream's.
    expect(t.events).toEqual([]);
    t.cloud.stop();
  });

  it('is not opened without a listener, or in a session in another language (no Flux there)', async () => {
    const plain = setup();
    await plain.cloud.attach('you', stream);
    await flush();
    expect(plain.sockets).toHaveLength(1);
    expect(plain.cloud.voiceReady()).toBe(false);
    plain.cloud.stop();
    const other = setup({ voice: true, language: 'multi' });
    await other.cloud.attach('you', stream);
    await flush();
    expect(other.sockets).toHaveLength(1);
    other.cloud.stop();
  });

  it('reopens by itself after a drop, never touching the transcript socket', async () => {
    const t = setup({ voice: true });
    await t.cloud.attach('you', stream);
    await flush();
    t.sockets.find((socket) => socket.url.includes('/v2/listen'))!.close(1011);
    expect(t.cloud.voiceReady()).toBe(false);
    expect(t.engines).toEqual([['you', 'deepgram', 'start']]);
    t.advance(VOICE_RETRY_MS);
    vi.advanceTimersByTime(1_000);
    await flush();
    expect(t.sockets.map((socket) => new URL(socket.url).pathname).sort()).toEqual([
      '/v1/listen',
      '/v2/listen',
      '/v2/listen',
    ]);
    expect(t.cloud.voiceReady()).toBe(true);
    t.cloud.stop();
  });

  it('closes with the microphone channel', async () => {
    const t = setup({ voice: true });
    await t.cloud.attach('you', stream);
    await flush();
    t.cloud.detach('you');
    expect(t.sockets.find((socket) => socket.url.includes('/v2/listen'))!.readyState).toBe(3);
    expect(t.cloud.voiceReady()).toBe(false);
    t.cloud.stop();
  });
});

describe('ADR-0160: audio captured since the Connect click', () => {
  it('is handed to the audio worker before the channels attach, and the page is told when it is joined', async () => {
    const t = setup();
    t.cloud.expectEarly();
    t.cloud.early('them', new Float32Array(1_280), 5, 1_700_000_000_000);
    await t.cloud.attach('them', stream);
    expect(t.toWorker().map((message) => message.type)).toEqual([
      'init',
      'early-begin',
      'early',
      'attach',
    ]);
    t.cloud.earlyEnd();
    expect(t.toWorker().at(-1)).toEqual({ type: 'early-end' });
    t.joined({ them: 3_000, you: 2_900 });
    expect(t.joinedReports).toEqual([{ them: 3_000, you: 2_900 }]);
    expect(t.traces).toContainEqual(['early-audio', { themMs: 3_000, youMs: 2_900 }]);
    t.cloud.stop();
  });

  it('waits for a slow socket and then goes first, whole and in order (20 s of it)', async () => {
    const t = setup({ autoOpen: false });
    await t.cloud.attach('them', stream);
    await flush();
    // 20 s of early audio, then the window's own.
    for (let i = 1; i <= 250; i += 1) t.chunk('them', 80 + i * 0.08, true);
    t.chunk('them', 100.08);
    t.sockets[0]!.open();
    await flush();
    t.chunk('them', 100.16);
    expect(t.sockets[0]!.sent).toHaveLength(252);
    // Sent once: nothing is sent again later.
    t.chunk('them', 100.24);
    expect(t.sockets[0]!.sent).toHaveLength(253);
    expect(t.gaps).toEqual([]);
    t.cloud.stop();
  });

  it('sent to an open socket in one burst, it is not taken for "cannot keep up"', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await flush();
    t.joined({ them: 8_000, you: 0 });
    t.sockets[0]!.bufferedAmount = 8 * 32_000;
    t.chunk('them', 100.08, true);
    expect(t.cloud.engineOf('them')).toBe('deepgram');
    t.cloud.stop();
  });

  it('without a token all of it goes to the on-device engine, marked as late by design', async () => {
    const t = setup({
      token: async () => {
        throw new SttTokenError('network', 'no');
      },
    });
    await t.cloud.attach('them', stream);
    await flush();
    t.chunk('them', 80.08, true);
    t.chunk('them', 100.08);
    expect(t.local.accept.mock.calls.map((call) => [call[2], call[3]])).toEqual([
      [80.08, true],
      [100.08, undefined],
    ]);
    t.cloud.stop();
  });

  it('never goes to the voice stream (a voice question comes later)', async () => {
    const t = setup({ voice: true });
    await t.cloud.attach('you', stream);
    await flush();
    const [voice] = t.sockets.filter((socket) => new URL(socket.url).pathname === '/v2/listen');
    t.chunk('you', 80.08, true);
    expect(voice!.sent).toHaveLength(0);
    t.chunk('you', 100.08);
    expect(voice!.sent).toHaveLength(1);
    t.cloud.stop();
  });

  it('keeps the store long only while the call starts', async () => {
    const t = setup();
    await t.cloud.attach('them', stream);
    await flush();
    for (let i = 1; i <= 250; i += 1) t.chunk('them', 80 + i * 0.08, true);
    t.advance(START_RING_MS + 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    // Deepgram drops: only the last 10 s are replayed now (125 chunks of 80 ms).
    t.sockets[0]!.close(1011);
    const replay = t.traces.find(([kind]) => kind === 'replay');
    expect(replay![1].chunks).toBeLessThanOrEqual(126);
    t.cloud.stop();
  });

  it('a token fetched before Connect is not used for a handshake once it is about to end', async () => {
    let requests = 0;
    const t = setup({
      // The first reply is 40 s old already (kept ready before Connect).
      token: async () => {
        requests += 1;
        return requests === 1
          ? ({ ...TOKEN, fetchedAt: 1_700_000_000_000 - 40_000 } as SttTokenResponse)
          : TOKEN;
      },
    });
    await t.cloud.attach('them', stream);
    await flush();
    expect(t.fetchToken).toHaveBeenCalledTimes(1);
    t.advance(15_000);
    await t.cloud.attach('you', stream);
    await flush();
    expect(t.fetchToken).toHaveBeenCalledTimes(2);
    t.cloud.stop();
  });

  it('End (stop) clears it: nothing more is sent or accepted', async () => {
    const t = setup({ autoOpen: false });
    await t.cloud.attach('them', stream);
    await flush();
    t.chunk('them', 80.08, true);
    t.cloud.detach('them');
    t.cloud.stop();
    expect(t.toWorker().at(-1)).toEqual({ type: 'stop' });
    t.sockets[0]!.open();
    await flush();
    expect(t.sockets[0]!.sent).toEqual([]);
    t.cloud.early('them', new Float32Array(1_280), 5, 0);
    expect(t.toWorker().at(-1)).toEqual({ type: 'stop' });
  });
});
