/**
 * File: apps/web/src/core/audio/earlyCapture.ts
 * Purpose: ADR-0160: captures both sides of the call from the moment Connect is clicked, in the desktop app's small
 *          window, while the call window is still opening. Each channel is turned into 16 kHz chunks by the cloud
 *          worklet and kept in memory (at most EARLY_MAX_SECONDS per channel; the oldest go first). The call window
 *          takes them over (core/live/earlyAudio.ts) and this capture then stops. Nothing is stored, sent to any
 *          server or logged from here. Best effort: if a side cannot be opened here, the call window's own capture
 *          reports it; a call never fails because of this.
 * Used by: src/core/live/earlyAudio.ts; tests/unit/core/audio/earlyCapture.test.ts
 * Depends on: src/platform (the streams), src/core/audio/resampler.worklet.ts, src/core/stt/captureClock.ts,
 *             src/core/stt/earlyJoin.ts (EARLY_MAX_SECONDS), src/core/stt/protocol.ts
 * Architecture: docs/decisions/ADR-0160-capture-from-the-connect-click.md
 */
import { getPlatform, type Platform } from '@/platform';
import { CaptureClock } from '../stt/captureClock';
import { EARLY_MAX_SECONDS } from '../stt/earlyJoin';
import type { ChannelId } from '../stt/protocol';
import { TARGET_SAMPLE_RATE } from './resample';
import { CLOUD_CHUNK_SAMPLES, CLOUD_WORKLET_NAME, workletModuleUrl } from './resampler.worklet';

/** One chunk of early audio. */
export interface EarlyPiece {
  /** Which channel. */
  channel: ChannelId;
  /** 16 kHz samples. Never logged. */
  samples: Float32Array;
  /** Capture time of the last sample (this window's audio clock, seconds). */
  endTime: number;
}

/** Browser objects used here (tests pass fakes). */
export interface EarlyCaptureDeps {
  /** Creates the 16 kHz AudioContext. */
  createAudioContext: () => AudioContext;
  /** Creates a channel's worklet node. */
  createWorkletNode: (context: AudioContext) => AudioWorkletNode;
  /** Creates the pipe a worklet posts its chunks through. */
  createPipe: () => MessageChannel;
  /** The worklet module's address (revoked after it loads). */
  moduleUrl: () => string;
  /** Unix ms with sub-millisecond precision. */
  now: () => number;
}

/** Options for startEarlyCapture(). */
export interface EarlyCaptureOptions {
  /** The platform (default getPlatform()). */
  platform?: Pick<Platform, 'getMicStream' | 'getOtherSideStream'>;
  /** The microphone to open ('' or absent: the system's default). */
  micDeviceId?: string;
  /** Told once the other side's audio is really arriving. */
  onListening?: () => void;
  /** Told each new chunk. */
  onPiece?: (piece: EarlyPiece) => void;
  /** The most audio kept per channel, seconds (default EARLY_MAX_SECONDS). */
  maxSeconds?: number;
  /** Browser objects (tests only). */
  deps?: Partial<EarlyCaptureDeps>;
}

/** A running early capture. */
export interface EarlyCapture {
  /**
   * Everything kept, oldest first per channel.
   *
   * @returns The chunks.
   */
  pieces(): EarlyPiece[];
  /**
   * This window's capture clock: Unix ms minus audio-clock ms.
   *
   * @returns The offset, or null before any audio.
   */
  offsetMs(): number | null;
  /**
   * When the first kept audio began.
   *
   * @returns Unix ms, or null before any.
   */
  startedAt(): number | null;
  /** Stops both captures and forgets everything kept. */
  stop(): void;
}

/**
 * Starts capturing both sides. Returns at once; the streams open in the background, each on its own.
 *
 * @param options See EarlyCaptureOptions.
 * @returns The running capture.
 * Called from: serveEarlyAudio() in core/live/earlyAudio.ts (the Connect click)
 */
export function startEarlyCapture(options: EarlyCaptureOptions = {}): EarlyCapture {
  const platform = options.platform ?? getPlatform();
  const maxSeconds = options.maxSeconds ?? EARLY_MAX_SECONDS;
  const deps: EarlyCaptureDeps = {
    createAudioContext: () => {
      try {
        return new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
      } catch {
        return new AudioContext();
      }
    },
    createWorkletNode: (context) =>
      new AudioWorkletNode(context, CLOUD_WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
      }),
    createPipe: () => new MessageChannel(),
    moduleUrl: () => workletModuleUrl(CLOUD_CHUNK_SAMPLES, CLOUD_WORKLET_NAME),
    now: () => performance.timeOrigin + performance.now(),
    ...options.deps,
  };
  const clock = new CaptureClock();
  const kept: Record<ChannelId, EarlyPiece[]> = { them: [], you: [] };
  const streams: MediaStream[] = [];
  const ports: MessagePort[] = [];
  let context: AudioContext | null = null;
  let workletReady: Promise<void> | null = null;
  let stopped = false;
  let heardThem = false;

  /**
   * The shared AudioContext with the worklet loaded (one for both channels: one clock).
   *
   * @returns The running context.
   */
  const ensureAudio = async (): Promise<AudioContext> => {
    if (!context) {
      context = deps.createAudioContext();
      const url = deps.moduleUrl();
      workletReady = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    }
    await workletReady;
    if (context.state === 'suspended') await context.resume();
    return context;
  };

  /**
   * Opens one channel and keeps its chunks. A failure only leaves this channel out.
   *
   * @param channel Which channel.
   * @param open    Opens its stream.
   */
  const run = async (channel: ChannelId, open: () => Promise<MediaStream>): Promise<void> => {
    try {
      const stream = await open();
      // Stopped while it opened: the device must not stay in use.
      if (stopped) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streams.push(stream);
      const audio = await ensureAudio();
      if (stopped) return;
      const node = deps.createWorkletNode(audio);
      const pipe = deps.createPipe();
      ports.push(pipe.port2);
      pipe.port2.onmessage = (event: MessageEvent<{ samples: Float32Array; endTime: number }>) => {
        if (stopped) return;
        const { samples, endTime } = event.data;
        clock.observe(endTime, deps.now());
        const piece: EarlyPiece = { channel, samples, endTime };
        const list = kept[channel];
        list.push(piece);
        while (list.length > 0 && list[0]!.endTime <= endTime - maxSeconds) list.shift();
        if (channel === 'them' && !heardThem) {
          heardThem = true;
          options.onListening?.();
        }
        options.onPiece?.(piece);
      };
      node.port.postMessage({ type: 'connect', port: pipe.port1 }, [pipe.port1]);
      audio.createMediaStreamSource(stream).connect(node);
    } catch {
      // The call window's own capture reports what went wrong, with what to do.
    }
  };

  // Both at once, neither waiting for the other.
  void run('them', async () => (await platform.getOtherSideStream()).stream);
  void run('you', () =>
    options.micDeviceId ? platform.getMicStream(options.micDeviceId) : platform.getMicStream(),
  );

  return {
    pieces: () => [...kept.them, ...kept.you],
    offsetMs: () => clock.offsetMs(),
    startedAt() {
      const offset = clock.offsetMs();
      const starts = [kept.them[0], kept.you[0]].flatMap((piece) =>
        piece ? [piece.endTime - piece.samples.length / TARGET_SAMPLE_RATE] : [],
      );
      if (offset === null || starts.length === 0) return null;
      return Math.round(Math.min(...starts) * 1000 + offset);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const port of ports) port.close();
      for (const stream of streams) for (const track of stream.getTracks()) track.stop();
      kept.them = [];
      kept.you = [];
      void context?.close().catch(() => undefined);
    },
  };
}
