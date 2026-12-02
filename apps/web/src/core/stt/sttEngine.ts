/**
 * File: apps/web/src/core/stt/sttEngine.ts
 * Purpose: The speech-to-text engine the app uses: one Web Worker (one recognizer) serving up to
 *          two channels ("you", "them"). It loads the model with progress, attaches a MediaStream
 *          per channel through its own resampler worklet, and passes partial and final text and
 *          statistics to callbacks. No React. Replaces the Day 1 spike's sttClient.ts.
 * Used by: src/features/dev/SttTest.tsx (Day 2); core/audio/capture.ts and the live page
 *          (Day 2 Stages 3–4)
 * Depends on: src/core/stt/stt.worker.ts, src/core/stt/protocol.ts, src/core/stt/models.ts,
 *             src/core/stt/hotwords.ts, src/core/audio/resampler.worklet.ts
 * Architecture: docs/architecture/kite-architecture-v3.1.md §6.1 steps 1–2, §7.1 (core/stt)
 *
 * The engine does not open microphones or share screens: callers pass MediaStreams in (from the
 * platform adapter). It never stops the tracks it is given; their owner does.
 */
import { TARGET_SAMPLE_RATE } from '../audio/resample';
import { WORKLET_NAME, workletModuleUrl } from '../audio/resampler.worklet';
import type { DownloadProgress } from './download';
import { formatHotwords } from './hotwords';
import {
  DEFAULT_STT_MODEL,
  getSttModel,
  aecDownloads,
  pickModelSource,
  resolveDownloads,
  type ModelSource,
  type SttModelId,
} from './models';
import {
  DEFAULT_BEAM_WIDTH,
  type BacklogInfo,
  type BeamWidth,
  type ChannelId,
  type EndpointReason,
  type EngineErrorCode,
  type EngineStats,
  type FromWorker,
  type LineConfidence,
  type LoadStats,
  type ToWorker,
} from './protocol';

/** A partial-text update for one channel. */
export interface PartialEvent {
  /** Which channel. */
  channel: ChannelId;
  /** Current text ('' = cleared). Never logged. */
  text: string;
  /** Utterance start (Unix ms), or null when cleared. */
  tStart: number | null;
  /** ADR-0076 (one clock): when the words last changed (Unix ms, capture time); absent when cleared. */
  tEnd?: number;
}

/** A finished utterance. */
export interface FinalEvent {
  /** Which channel. */
  channel: ChannelId;
  /** The text. Never logged. */
  text: string;
  /** Which rule ended it. */
  reason: EndpointReason;
  /** Start (Unix ms, capture time). */
  tStart: number;
  /** End (Unix ms, capture time). */
  tEnd: number;
  /** End of speech (Unix ms, capture time). */
  speechEnd: number;
  /** End of speech → this final line reached the page, in ms. */
  latencyMs: number;
  /**
   * v1.0.1 (ADR-0034): the utterance's audio (mono 16 kHz), only with the engine's keepAudio
   * option, for the desktop app's accurate engine. Never stored or logged.
   */
  audio?: Float32Array;
  /** v1.4 (ADR-0062): how sure the model was of the line's words, when the runtime says. */
  confidence?: LineConfidence;
  /** v1.4 (ADR-0065): the other side's recent audio, for the end-of-turn model (only with turnAudio). */
  recent?: Float32Array;
}

/** v1.4 (ADR-0065): a pause in the other side's speech, with their recent audio. */
export interface PauseEvent {
  /** Which channel. */
  channel: ChannelId;
  /** End of speech (Unix ms, capture time). */
  speechEnd: number;
  /** The last 8 s of audio up to just after it. Never stored or logged. */
  recent: Float32Array;
}

/** An engine failure. */
export interface EngineError {
  /** What kind of failure. */
  code: EngineErrorCode;
  /** Explanation (no transcript text). */
  message: string;
}

/** Options for createSttEngine(). */
export interface SttEngineOptions {
  /** Which model (default: the production default). */
  model?: SttModelId;
  /** Hotwords as typed: one phrase per line, optional " :score" (see hotwords.ts). */
  hotwords?: string;
  /**
   * Candidate texts kept by beam search (default DEFAULT_BEAM_WIDTH, 4). Only /dev/stt-test sets
   * it, for measuring; live sessions always use the default.
   */
  beamWidth?: BeamWidth;
  /** Where model files come from (default: pickModelSource() for this build). */
  source?: ModelSource;
  /** Download progress. */
  onProgress?: (progress: DownloadProgress) => void;
  /** Partial text. */
  onPartial?: (event: PartialEvent) => void;
  /** Final lines. */
  onFinal?: (event: FinalEvent) => void;
  /**
   * v1.0.1 (ADR-0034): give each final line its audio, for accurate transcription. Off by default,
   * so no audio leaves the worker unless the user turned the setting on.
   */
  keepAudio?: boolean;
  /** v1.4 (ADR-0065): "them" final lines carry their recent audio, for the end-of-turn model. */
  turnAudio?: boolean;
  /**
   * 1.5.2 (ADR-0070): remove the other side's voice from the microphone in the worker (WebRTC AEC3 with
   * "Them" as its reference). Live calls turn it on.
   */
  echoCancel?: boolean;
  /** v1.4 (ADR-0065): the other side paused while talking (with turnAudio): their recent audio. */
  onPause?: (event: PauseEvent) => void;
  /** 1.5.2 (ADR-0070): the voice came back after a pause (the speaker went on). */
  onResume?: (event: { channel: ChannelId }) => void;
  /** Statistics, about once a second. */
  onStats?: (stats: EngineStats) => void;
  /** 1.5.1 (ADR-0069): the worker's backlog state changed (behind: "You" set aside, or catching up). */
  onBacklog?: (backlog: BacklogInfo) => void;
  /** Failures (loading, decoding). */
  onError?: (error: EngineError) => void;
}

/**
 * Longest time drain() waits for the worker, in ms. A flush is a few milliseconds of decoding;
 * a full second covers a busy worker without leaving End hanging.
 */
export const DRAIN_TIMEOUT_MS = 1_000;

/**
 * ADR-0160: the most handed-over audio kept per engine until its model is loaded, seconds (both channels together;
 * the oldest goes first). A cloud call no longer waits for the model, so its fallback may be asked before that.
 */
export const PENDING_MAX_SECONDS = 120;

/** What createSttEngine() returns. */
export interface SttEngine {
  /** Resolves when the model is loaded; rejects with an EngineError-shaped Error on failure. */
  ready: Promise<LoadStats>;
  /** Starts transcribing a stream as a channel (replaces that channel's earlier stream). */
  attach(channel: ChannelId, stream: MediaStream): Promise<void>;
  /** Stops transcribing a channel (its current text becomes a final line). */
  detach(channel: ChannelId): void;
  /** Replaces the hotwords (about 2 s; both channels restart their current utterance). */
  setHotwords(text: string): Promise<void>;
  /**
   * ADR-0076: decodes one chunk handed over by the page (the cloud path's on-device fallback), instead of
   * a stream attached with attach().
   *
   * @param channel Which channel.
   * @param samples 16 kHz mono samples (copied; the caller keeps its array).
   * @param endTime Capture time of the last sample, audio clock seconds.
   * @param replay  True for audio replayed from the 10 s store (not counted as backlog).
   */
  accept(channel: ChannelId, samples: Float32Array, endTime: number, replay?: boolean): void;
  /**
   * ADR-0076 (one clock): gives the worker the call's capture clock, so its lines' times match the cloud
   * lines' times.
   *
   * @param unixMinusAudioMs Unix ms minus audio-clock ms (captureClock.ts).
   */
  setClock(unixMinusAudioMs: number): void;
  /**
   * Resolves once the worker has handled everything sent so far, so the final lines flushed by
   * an earlier detach() have reached onFinal (Day 4: End waits for the last line).
   *
   * @param timeoutMs Longest wait (default DRAIN_TIMEOUT_MS); resolves anyway after it.
   * @returns A promise that never rejects.
   */
  drain(timeoutMs?: number): Promise<void>;
  /** Stops everything and ends the worker. The engine cannot be used afterwards. */
  stop(): void;
}

/** Browser objects the engine creates (injectable for tests). */
export interface SttEngineDeps {
  /** Creates the speech-to-text worker. */
  createWorker: () => Worker;
  /** Creates the AudioContext shared by the channels' worklets. */
  createAudioContext: () => AudioContext;
  /** The page's origin. */
  origin: string;
  /** Unix ms with sub-millisecond precision (for latencies). */
  now: () => number;
}

/**
 * The real browser objects.
 *
 * @returns Default dependencies.
 * Called from: createSttEngine() (default argument); tests/integration/harness/harness.ts (which
 *              replaces only createWorker, because it bundles the worker itself)
 */
export function defaultSttEngineDeps(): SttEngineDeps {
  return {
    // Classic worker (no { type: 'module' }): the runtime scripts need importScripts.
    createWorker: () => new Worker(new URL('./stt.worker.ts', import.meta.url)),
    createAudioContext: () => {
      try {
        // At 16 kHz the browser does the resampling; the worklet resamples if it refuses.
        return new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
      } catch {
        return new AudioContext();
      }
    },
    origin: location.origin,
    now: () => performance.timeOrigin + performance.now(),
  };
}

/**
 * The model source this build uses: NEXT_PUBLIC_STT_SOURCE if set, otherwise 'remote' in
 * production builds and 'local' in `pnpm dev` (both values are fixed when the app is built).
 *
 * @returns 'local' or 'remote'.
 * Called from: createSttEngine(); SttTest.tsx (test recordings come from the same source)
 */
export function buildModelSource(): ModelSource {
  return pickModelSource(process.env.NEXT_PUBLIC_STT_SOURCE, process.env.NODE_ENV);
}

/** One attached channel's audio graph. */
interface AttachedChannel {
  /** Source node for the stream. */
  source: MediaStreamAudioSourceNode;
  /** The resampler worklet. */
  node: AudioWorkletNode;
}

/**
 * Creates the engine and starts loading the model right away.
 *
 * @param options Model, hotwords, beam width, source and callbacks.
 * @param deps    Browser objects (tests only).
 * @returns The engine. Await `ready` before relying on `attach`.
 * Called from: SttTest.tsx; core/audio/capture.ts (Stage 3)
 */
export function createSttEngine(
  options: SttEngineOptions = {},
  deps: SttEngineDeps = defaultSttEngineDeps(),
): SttEngine {
  const model = getSttModel(options.model ?? DEFAULT_STT_MODEL);
  const source = options.source ?? buildModelSource();
  const worker = deps.createWorker();
  /** stop() was called: no new work is accepted. */
  let ending = false;
  /** The worker was terminated: late messages are ignored. */
  let stopped = false;
  let context: AudioContext | null = null;
  let workletReady: Promise<void> | null = null;
  const attached = new Map<ChannelId, AttachedChannel>();
  let hotwordsWaiter: (() => void) | null = null;
  /** ADR-0160: audio handed over (and channels stopped) before the model was loaded, in order. */
  let pending: (
    | {
        /** A chunk. */
        type: 'accept';
        /** Which channel. */
        channel: ChannelId;
        /** Its samples (our own copy). */
        samples: Float32Array;
        /** Its capture time. */
        endTime: number;
      }
    | {
        /** A channel stopped. */
        type: 'detach';
        /** Which channel. */
        channel: ChannelId;
      }
  )[] = [];
  let pendingSamples = 0;
  /** Waiting drain() calls, by ping number. */
  const pongWaiters = new Map<number, () => void>();
  let nextPing = 1;

  const post = (message: ToWorker, transfer: Transferable[] = []) =>
    worker.postMessage(message, transfer);

  let resolveReady!: (load: LoadStats) => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<LoadStats>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  let loaded = false;
  // Callers that never await `ready` (for example after an early stop) must not cause an
  // "unhandled rejection"; callers that do await it still get the error.
  ready.catch(() => undefined);

  worker.onmessage = (event: MessageEvent<FromWorker>) => {
    if (stopped) return;
    const message = event.data;
    switch (message.type) {
      case 'progress':
        options.onProgress?.(message.progress);
        break;
      case 'ready':
        loaded = true;
        // ADR-0160: what was said while the model loaded is decoded now, in order (late, never lost).
        for (const item of pending) {
          if (item.type === 'detach') post({ type: 'detach', channel: item.channel });
          else post({ ...item, replay: true }, [item.samples.buffer]);
        }
        pending = [];
        pendingSamples = 0;
        resolveReady(message.load);
        break;
      case 'hotwords-set':
        hotwordsWaiter?.();
        hotwordsWaiter = null;
        break;
      case 'partial':
        options.onPartial?.({
          channel: message.channel,
          text: message.text,
          tStart: message.tStart,
          ...(message.tEnd !== undefined ? { tEnd: message.tEnd } : {}),
        });
        break;
      case 'final':
        options.onFinal?.({
          channel: message.channel,
          text: message.text,
          reason: message.reason,
          tStart: message.tStart,
          tEnd: message.tEnd,
          speechEnd: message.speechEnd,
          // Measured on the page, so it includes the worker → page hop.
          latencyMs: Math.round(deps.now() - message.speechEnd),
          ...(message.audio ? { audio: message.audio } : {}),
          ...(message.confidence ? { confidence: message.confidence } : {}),
          ...(message.recent ? { recent: message.recent } : {}),
        });
        break;
      case 'pause':
        options.onPause?.({
          channel: message.channel,
          speechEnd: message.speechEnd,
          recent: message.recent,
        });
        break;
      case 'resume':
        options.onResume?.({ channel: message.channel });
        break;
      case 'backlog':
        options.onBacklog?.(message.backlog);
        break;
      case 'stats':
        options.onStats?.(message.stats);
        break;
      case 'pong':
        pongWaiters.get(message.id)?.();
        break;
      case 'error':
        options.onError?.({ code: message.code, message: message.message });
        if (!loaded) rejectReady(Object.assign(new Error(message.message), { code: message.code }));
        break;
    }
  };
  // A failure to even start the worker (for example a missing build file).
  worker.onerror = (event: ErrorEvent) => {
    const error = { code: 'runtime' as const, message: event.message || 'Worker failed to start' };
    options.onError?.(error);
    if (!loaded) rejectReady(Object.assign(new Error(error.message), { code: error.code }));
  };

  const downloads = resolveDownloads(model, source, deps.origin);
  post({
    type: 'load',
    model: model.id,
    runtime: downloads.runtime,
    files: downloads.model,
    hotwords: formatHotwords(options.hotwords ?? '').buffer,
    beamWidth: options.beamWidth ?? DEFAULT_BEAM_WIDTH,
    ...(options.turnAudio ? { turnAudio: true } : {}),
    // 1.5.2 (ADR-0070): the echo canceller runs in the worker, with the other side as its reference.
    ...(options.echoCancel ? { aec: aecDownloads(deps.origin) } : {}),
  });

  /**
   * Creates the shared AudioContext and loads the worklet module once, for both channels.
   *
   * @returns The running AudioContext.
   */
  const ensureAudio = async (): Promise<AudioContext> => {
    if (!context) {
      context = deps.createAudioContext();
      const moduleUrl = workletModuleUrl();
      workletReady = context.audioWorklet.addModule(moduleUrl).finally(() => {
        URL.revokeObjectURL(moduleUrl);
      });
    }
    await workletReady;
    // Chrome may start an AudioContext suspended when it was created without a recent click.
    if (context.state === 'suspended') await context.resume();
    return context;
  };

  /**
   * Disconnects a channel's audio graph (the worker is told separately).
   *
   * @param channel Which channel.
   */
  const disconnect = (channel: ChannelId) => {
    const graph = attached.get(channel);
    if (!graph) return;
    graph.source.disconnect();
    graph.node.disconnect();
    graph.node.port.close();
    attached.delete(channel);
  };

  return {
    ready,

    async attach(channel, stream) {
      if (ending) throw new Error('The speech-to-text engine was stopped');
      await ready;
      const audio = await ensureAudio();
      disconnect(channel);
      const sourceNode = audio.createMediaStreamSource(stream);
      // No outputs: the node only captures; nothing is played back.
      const node = new AudioWorkletNode(audio, WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
      });
      // The worklet posts straight to the worker, so audio does not pass through the main thread.
      const pipe = new MessageChannel();
      node.port.postMessage({ type: 'connect', port: pipe.port1 }, [pipe.port1]);
      post(
        {
          type: 'attach',
          channel,
          port: pipe.port2,
          inputSampleRate: audio.sampleRate,
          ...(options.keepAudio ? { keepAudio: true } : {}),
        },
        [pipe.port2],
      );
      sourceNode.connect(node);
      attached.set(channel, { source: sourceNode, node });
    },

    detach(channel) {
      disconnect(channel);
      if (ending) return;
      // ADR-0160: after the audio that still waits for the model.
      if (!loaded && pending.length > 0) pending.push({ type: 'detach', channel });
      else post({ type: 'detach', channel });
    },

    async setHotwords(text) {
      await ready;
      const done = new Promise<void>((resolve) => {
        hotwordsWaiter = resolve;
      });
      post({ type: 'set-hotwords', hotwords: formatHotwords(text).buffer });
      await done;
    },

    accept(channel, samples, endTime, replay = false) {
      if (ending) return;
      // A copy is moved to the worker: the caller's 10 s store keeps its own.
      const copy = new Float32Array(samples);
      if (!loaded) {
        // ADR-0160: the worker drops audio until its model is loaded: it waits here, bounded.
        pending.push({ type: 'accept', channel, samples: copy, endTime });
        pendingSamples += copy.length;
        while (pendingSamples > PENDING_MAX_SECONDS * TARGET_SAMPLE_RATE) {
          const oldest = pending.shift();
          if (oldest?.type === 'accept') pendingSamples -= oldest.samples.length;
        }
        return;
      }
      post({ type: 'accept', channel, samples: copy, endTime, ...(replay ? { replay } : {}) }, [
        copy.buffer,
      ]);
    },

    setClock(unixMinusAudioMs) {
      if (!ending) post({ type: 'clock', unixMinusAudioMs });
    },

    drain(timeoutMs = DRAIN_TIMEOUT_MS) {
      // A stopped engine flushes on its own ('stop'); there is nothing to wait for.
      if (ending) return Promise.resolve();
      const id = nextPing++;
      return new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          pongWaiters.delete(id);
          resolve();
        };
        // A busy or broken worker must not keep End waiting.
        const timer = setTimeout(finish, timeoutMs);
        pongWaiters.set(id, finish);
        post({ type: 'ping', id });
      });
    },

    stop() {
      if (ending) return;
      ending = true;
      pending = [];
      for (const channel of [...attached.keys()]) disconnect(channel);
      post({ type: 'stop' });
      void context?.close();
      // Give the worker a moment to send its last statistics and final lines, then end it.
      setTimeout(() => {
        stopped = true;
        worker.terminate();
      }, 300);
      if (!loaded)
        rejectReady(
          Object.assign(new Error('Stopped before loading finished'), { code: 'download-aborted' }),
        );
    },
  };
}
