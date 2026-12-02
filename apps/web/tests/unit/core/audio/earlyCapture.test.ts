/**
 * Tests for apps/web/src/core/audio/earlyCapture.ts (ADR-0160): both sides are captured from the Connect click; the
 * chunks are kept in order and bounded; "listening" is told only once the other side's audio really arrives; one side
 * failing leaves the other; stop() releases the devices (also one still opening) and forgets everything. Streams and
 * Web Audio are fakes.
 */
import { describe, expect, it, vi } from 'vitest';
import { startEarlyCapture, type EarlyCaptureDeps } from '@/core/audio/earlyCapture';

/** Samples per 80 ms chunk. */
const CHUNK = 1_280;

/**
 * A fake stream.
 *
 * @returns The stream and its track.
 */
function fakeStream() {
  const track = { stop: vi.fn() };
  return { track, stream: { getTracks: () => [track] } as unknown as MediaStream };
}

/**
 * Fake Web Audio objects, with the ports the chunks arrive on (in the order the channels were opened).
 *
 * @returns The dependencies, the ports and the context.
 */
function fakeAudio() {
  const ports: { onmessage: ((event: MessageEvent) => void) | null; close: () => void }[] = [];
  const context = {
    state: 'running',
    audioWorklet: { addModule: vi.fn(async () => undefined) },
    createMediaStreamSource: () => ({ connect: () => undefined }),
    close: vi.fn(async () => undefined),
    resume: async () => undefined,
  };
  let clock = 1_700_000_000_000;
  const deps: Partial<EarlyCaptureDeps> = {
    createAudioContext: () => context as unknown as AudioContext,
    createWorkletNode: () =>
      ({ port: { postMessage: () => undefined } }) as unknown as AudioWorkletNode,
    createPipe: () => {
      const port = { onmessage: null, close: vi.fn() };
      ports.push(port);
      return { port1: {}, port2: port } as unknown as MessageChannel;
    },
    moduleUrl: () => 'blob:fake',
    now: () => clock,
  };
  return {
    deps,
    ports,
    context,
    /**
     * A chunk arrives on a channel's port.
     *
     * @param port    Which port.
     * @param endTime Its end, audio-clock seconds.
     */
    chunk: (port: number, endTime: number) => {
      clock = 1_700_000_000_000 + endTime * 1_000;
      ports[port]!.onmessage?.({
        data: { samples: new Float32Array(CHUNK), endTime },
      } as MessageEvent);
    },
  };
}

/** Lets the streams open. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe('startEarlyCapture (ADR-0160)', () => {
  it('opens both sides at once, keeps their chunks and says listening when the other side arrives', async () => {
    const audio = fakeAudio();
    const onListening = vi.fn();
    const onPiece = vi.fn();
    const getMicStream = vi.fn(async () => {
      // A little later than the other side, so the first port is the other side's.
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
      return fakeStream().stream;
    });
    const capture = startEarlyCapture({
      platform: {
        getOtherSideStream: async () => ({
          stream: fakeStream().stream,
          source: 'system-loopback' as const,
        }),
        getMicStream,
      },
      micDeviceId: 'mic-2',
      onListening,
      onPiece,
      deps: audio.deps,
    });
    expect(capture.startedAt()).toBeNull();
    await settle();
    expect(getMicStream).toHaveBeenCalledWith('mic-2');
    expect(onListening).not.toHaveBeenCalled();
    // The microphone first: not yet "listening".
    audio.chunk(1, 1.08);
    const them = () => capture.pieces().filter((piece) => piece.channel === 'them');
    expect(onListening).not.toHaveBeenCalled();
    audio.chunk(0, 1.08);
    audio.chunk(0, 1.16);
    audio.chunk(1, 1.16);
    expect(onListening).toHaveBeenCalledTimes(1);
    expect(capture.pieces()).toHaveLength(4);
    expect(onPiece).toHaveBeenCalledTimes(4);
    expect(them().map((piece) => piece.endTime)).toEqual([1.08, 1.16]);
    expect(capture.offsetMs()).toBe(1_700_000_000_000);
    // One chunk before the first chunk's end.
    expect(capture.startedAt()).toBe(1_700_000_001_000);
    capture.stop();
  });

  it('keeps at most maxSeconds per channel, the oldest going first', async () => {
    const audio = fakeAudio();
    const capture = startEarlyCapture({
      platform: {
        getOtherSideStream: async () => ({
          stream: fakeStream().stream,
          source: 'system-loopback' as const,
        }),
        getMicStream: async () => {
          throw new Error('no microphone');
        },
      },
      maxSeconds: 1,
      deps: audio.deps,
    });
    await settle();
    // The microphone failed: the other side still runs.
    expect(audio.ports).toHaveLength(1);
    for (let i = 1; i <= 100; i += 1) audio.chunk(0, i * 0.08);
    expect(capture.pieces().length).toBeLessThanOrEqual(13);
    expect(capture.pieces().at(-1)!.endTime).toBeCloseTo(8, 5);
    capture.stop();
  });

  it('stop() releases everything, also a device still opening, and forgets the audio', async () => {
    const audio = fakeAudio();
    const them = fakeStream();
    const mic = fakeStream();
    let openMic: (stream: MediaStream) => void = () => undefined;
    const onPiece = vi.fn();
    const capture = startEarlyCapture({
      platform: {
        getOtherSideStream: async () => ({
          stream: them.stream,
          source: 'system-loopback' as const,
        }),
        getMicStream: () =>
          new Promise<MediaStream>((resolve) => {
            openMic = resolve;
          }),
      },
      onPiece,
      deps: audio.deps,
    });
    await settle();
    audio.chunk(0, 1);
    expect(capture.pieces()).toHaveLength(1);
    capture.stop();
    expect(them.track.stop).toHaveBeenCalled();
    expect(audio.context.close).toHaveBeenCalled();
    expect(capture.pieces()).toEqual([]);
    audio.chunk(0, 1.08);
    expect(onPiece).toHaveBeenCalledTimes(1);
    openMic(mic.stream);
    await settle();
    expect(mic.track.stop).toHaveBeenCalled();
  });
});
