/**
 * File: apps/web/src/core/stt/cloudStt.ts
 * Purpose: Cloud transcription for one call (ADR-0076): both channels stream from the device straight to
 *          Deepgram (Flux for "Them", Nova-3 for "You", per the server's settings), each over its own
 *          WebSocket, with the on-device engine as a per-channel fallback.
 *          - Audio: one 16 kHz AudioContext; each channel's 80 ms worklet chunks go to the audio worker
 *            (AEC3 + coupling gate on "You", one capture clock), then here, then to that channel's socket.
 *            The last 10 s of each channel are kept (ringBuffer.ts).
 *          - Sockets open at Connect (attach), with a token from /api/stt/token; never at a key press.
 *          - Failover (failover.ts): a channel whose socket closes or falls behind, or that cannot get a
 *            token, or any channel while offline, moves to the on-device engine (loaded and idle since
 *            the page opened); the audio Deepgram had not finished is replayed into it from the 10 s store.
 *            Deepgram is retried in the background and takes the channel back after 30 s healthy, at a
 *            pause. ADR-0152: a channel whose first token or handshake failed (no socket worked yet) is
 *            retried sooner and taken back after 2 s healthy, at a pause.
 *          - ADR-0151: a stalled stream (no message while there is speech), or on Flux a stuck one (messages
 *            but nothing processed for 10 s while speech keeps arriving), is reconnected directly: a new socket
 *            gets the audio since the open line's start from the store; a second one within a minute fails
 *            over as above. A fresh socket's first burst of audio is allowed for in the send-queue rule.
 *            alive() and deadChannel() let the page check that the call is really transcribed.
 *          - ADR-0160: audio captured since the Connect click (expectEarly, early, earlyEnd) is joined in front of
 *            this window's own by the audio worker and sent first; the store is longer while the call starts, and
 *            a token fetched before Connect is used with its real age.
 *          - Key press (catchUp): waits until the channel is processed up to the press, at most the cap.
 *          - ADR-0101 voice stream: in English sessions the microphone's audio also goes to a second socket on
 *            Flux, for voice questions only. Its turn events (EagerEndOfTurn, EndOfTurn, TurnResumed) and turn
 *            text go to onVoiceEvent; the "You" transcript stays on Nova-3 (more accurate for the user's
 *            speech, investigation C3). It opens with the microphone channel, reopens itself if it drops, and
 *            never takes part in the failover.
 *          It implements attach/detach/drain, so core/audio/capture.ts and endCall.ts use it like the
 *          on-device engine. Text and audio are never logged; the trace gets codes and times only.
 * Used by: src/features/live/LivePage.tsx; tests/unit/core/stt/cloudStt.test.ts
 * Depends on: src/core/stt (deepgram.ts, failover.ts, ringBuffer.ts, sttToken.ts, audioProtocol.ts,
 *             audio.worker.ts, models.ts aecDownloads, sttEngine.ts types), src/core/audio/resampler.worklet.ts
 * Architecture: docs/investigations/2026-11-13-production-readiness.md C1–C9; ADR-0076
 */
import { TARGET_SAMPLE_RATE } from '../audio/resample';
import { getPlatform } from '@/platform';
import {
  CLOUD_CHUNK_SAMPLES,
  CLOUD_WORKLET_NAME,
  workletModuleUrl,
} from '../audio/resampler.worklet';
import { toLinear16 } from './audioCleaner';
import type { FromAudioWorker, ToAudioWorker } from './audioProtocol';
import {
  buildListenUrl,
  DeepgramChannel,
  kindOf,
  type CatchUp,
  type CloudEvent,
  type SocketLike,
} from './deepgram';
import {
  ChannelFailover,
  MAX_BUFFERED_MS,
  type ChannelEngine,
  type FailoverReason,
} from './failover';
import { EARLY_MAX_SECONDS, type EarlyJoined } from './earlyJoin';
import { aecDownloads } from './models';
import type { ChannelId } from './protocol';
import { RING_SECONDS, RingBuffer } from './ringBuffer';
import type { SttEngine } from './sttEngine';
import { fetchSttToken, SttTokenError, type FetchedSttToken } from './sttToken';

/** Longest wait for a socket to open, ms (measured 0.22–0.93 s from Pakistan). */
export const OPEN_TIMEOUT_MS = 5_000;

/** A token is reused for both channels' handshakes for this long, ms (it lives 60 s). */
export const TOKEN_REUSE_MS = 30_000;

/** ADR-0160: a token with less than this left is not used for another handshake, ms. */
export const TOKEN_MARGIN_MS = 10_000;

/**
 * ADR-0160: how much of each channel's audio is kept while the call starts, seconds: the early audio, and what is
 * said while the first sockets open. START_RING_MS after the channel has an engine it is RING_SECONDS again.
 */
export const START_RING_SECONDS = EARLY_MAX_SECONDS + RING_SECONDS;

/** ADR-0160: how long after a channel's first engine its store stays long, ms. */
export const START_RING_MS = 30_000;

/** How long End waits for each socket's last words, ms. */
export const FINISH_TIMEOUT_MS = 1_000;

/** How often the failover rules are checked, ms. */
export const TICK_MS = 1_000;

/** How often the capture clock goes into the trace (drift), ms. */
export const CLOCK_TRACE_MS = 10_000;

/** A press waits for a channel only if it had sound within this long before the press, ms. */
export const RECENT_SOUND_MS = 1_500;

/** A trace field: numbers, short codes and flags only (never words). */
export type TraceValue = number | string | boolean | null;

/** What the call's page learns from cloud transcription. */
export interface CloudSttHandlers {
  /** A transcript event of a channel on Deepgram (on-device lines come through that engine's own callbacks). */
  onEvent: (channel: ChannelId, event: CloudEvent) => void;
  /** A channel changed engine ('start': its first socket opened). */
  onEngine: (
    channel: ChannelId,
    engine: ChannelEngine,
    reason: FailoverReason | 'start' | 'recovered',
  ) => void;
  /** Audio of a channel was lost (Unix ms span): the transcript shows a gap. */
  onGap: (channel: ChannelId, fromUnix: number, toUnix: number) => void;
  /** The echo canceller's state ('on', 'off' or 'failed'). */
  onEcho?: (state: 'on' | 'off' | 'failed') => void;
  /** A trace event (codes and times only). */
  onTrace?: (kind: string, fields: Record<string, TraceValue>) => void;
  /**
   * ADR-0101: an event of the microphone's Flux voice stream (turn text and turn events), for voice questions.
   * Without this handler no voice stream is opened.
   */
  onVoiceEvent?: (event: CloudEvent) => void;
  /**
   * ADR-0138: speaker labels for "Them" from the labeller socket. `socket` counts the labeller sockets of
   * this call (1, 2…): Deepgram's speaker numbers restart with each one. Without this handler no labeller
   * is opened (the page leaves it out when the user turned speaker labels off).
   */
  onLabels?: (event: Extract<CloudEvent, { type: 'labels' }>, socket: number) => void;
  /** ADR-0160: the early audio was joined (how much each channel got, ms); the page tells the card it is done. */
  onEarlyJoined?: (ms: EarlyJoined) => void;
}

/** ADR-0101: after the voice stream failed to open or dropped, how long until it is tried again, ms. */
export const VOICE_RETRY_MS = 10_000;

/**
 * ADR-0101: the most microphone audio sent to a voice stream when it opens, s (what was said while it
 * opened). A reopened stream starts fresh.
 */
export const VOICE_BACKLOG_S = 3;

/** The browser objects and server calls cloud transcription uses (tests replace them). */
export interface CloudSttDeps {
  /** Asks /api/stt/token for a token (ADR-0160: or hands over the one kept ready before Connect). */
  fetchToken: () => Promise<FetchedSttToken>;
  /** Creates a socket (default: the browser's WebSocket). */
  createSocket?: (url: string, protocols: string[]) => SocketLike;
  /** Creates the audio worker. */
  createAudioWorker: () => Pick<Worker, 'postMessage' | 'terminate'> & {
    onmessage: ((event: MessageEvent<FromAudioWorker>) => void) | null;
  };
  /** Creates the 16 kHz AudioContext. */
  createAudioContext: () => AudioContext;
  /** Creates a channel's worklet node in that context. */
  createWorkletNode: (context: AudioContext) => AudioWorkletNode;
  /** The page's origin (for the echo canceller's files). */
  origin: string;
  /** Unix ms. */
  now: () => number;
  /** Whether the device is online. */
  online: () => boolean;
  /** Listens for the browser's offline event; returns a function that stops listening. */
  watchOffline: (onOffline: () => void) => () => void;
}

/**
 * The real browser objects.
 *
 * @returns Default dependencies.
 * Called from: createCloudStt() (default argument)
 */
export function defaultCloudSttDeps(): CloudSttDeps {
  return {
    fetchToken: () => fetchSttToken(),
    // Classic worker: the echo canceller's loader needs importScripts.
    createAudioWorker: () => new Worker(new URL('./audio.worker.ts', import.meta.url)),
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
    // Read safely: the defaults are built even where a test passes its own (no window there).
    origin: globalThis.location?.origin ?? '',
    now: () => Date.now(),
    online: () => globalThis.navigator?.onLine ?? true,
    watchOffline: (onOffline) => {
      if (typeof window === 'undefined') return () => undefined;
      window.addEventListener('offline', onOffline);
      return () => window.removeEventListener('offline', onOffline);
    },
  };
}

/** Options for createCloudStt(). */
export interface CloudSttOptions {
  /** The on-device engine (loaded and idle; replaced after a restart, so read each time). */
  local: () => Pick<SttEngine, 'accept' | 'detach' | 'drain' | 'setClock'> | null;
  /** 'en' for English sessions; 'multi' sends both channels to Nova-3 multilingual. */
  language: 'en' | 'multi';
  /** The session's keyterms (the same list on both channels). Never logged. */
  keyterms: readonly string[];
  /** Whether the on-device engine has no line in progress on a channel (a pause, for the switch back). */
  localIdle: (channel: ChannelId) => boolean;
  /** Callbacks. */
  handlers: CloudSttHandlers;
  /** Browser objects (tests), and the page's kept token (ADR-0160). */
  deps?: Partial<CloudSttDeps>;
}

/** Cloud transcription for one call. */
export interface CloudStt {
  /**
   * Starts (or swaps the stream of) a channel. The first time it also starts opening the channel's socket in
   * the background (never waited for, never rejects for Deepgram): audio until it opens is sent first.
   */
  attach(channel: ChannelId, stream: MediaStream): Promise<void>;
  /**
   * ADR-0160: audio captured since the Connect click is coming (call it before the first attach): this window's own
   * audio waits for it, briefly.
   */
  expectEarly(): void;
  /**
   * ADR-0160: a chunk of that audio.
   *
   * @param channel  Which channel.
   * @param samples  16 kHz samples.
   * @param endTime  Capture time of the last sample (the small window's audio clock, seconds).
   * @param offsetMs That clock's Unix ms minus audio-clock ms.
   */
  early(channel: ChannelId, samples: Float32Array, endTime: number, offsetMs: number): void;
  /** ADR-0160: no more of it is coming. */
  earlyEnd(): void;
  /** Stops a channel (its socket ends gracefully). */
  detach(channel: ChannelId): void;
  /** Resolves once the sockets have sent their last words and the on-device engine is idle. */
  drain(timeoutMs?: number): Promise<void>;
  /**
   * Waits until a channel is processed up to a moment (a key press), at most capMs.
   *
   * @param channel Which channel.
   * @param atUnix  The moment (Unix ms).
   * @param capMs   Longest wait.
   */
  catchUp(channel: ChannelId, atUnix: number, capMs: number): Promise<CatchUp>;
  /** Which engine a channel uses now. */
  engineOf(channel: ChannelId): ChannelEngine;
  /** A channel's level showed speech (from the capture's meters). */
  sound(channel: ChannelId): void;
  /**
   * Batch C (P1-3): the session's keyterms changed during the call (a document added, the key terms
   * edited). Flux sockets get them at once with a Configure message (no reconnect); every later connection
   * (a Nova-3 channel's next socket, a reconnect, a retry) opens with them.
   *
   * @param keyterms The new list (never logged).
   */
  setKeyterms(keyterms: readonly string[]): void;
  /**
   * ADR-0101: whether the microphone's Flux voice stream is open (voice questions then use its turn events).
   *
   * @returns True when open.
   */
  voiceReady(): boolean;
  /**
   * ADR-0151 (safety net): whether this object still runs (stop() was not called).
   *
   * @returns True until stop().
   */
  alive(): boolean;
  /**
   * ADR-0151 (safety net): a channel the capture feeds that is meant to be on Deepgram but has no socket and none
   * opening (nothing would ever transcribe it), or null when every channel is served (on Deepgram, opening, or on
   * the on-device fallback with its retries).
   *
   * @returns The channel, or null.
   */
  deadChannel(): ChannelId | null;
  /** Stops everything. Cannot be used afterwards. */
  stop(): void;
}

/** One channel's state. */
interface ChannelState {
  /** The stream's audio graph, or null. */
  graph: {
    /** The stream's source node. */
    source: MediaStreamAudioSourceNode;
    /** The 80 ms worklet. */
    node: AudioWorkletNode;
  } | null;
  /** Whether the capture wants this channel now. */
  attached: boolean;
  /** The socket: the active one on Deepgram, or the probe while on the on-device engine. */
  socket: DeepgramChannel | null;
  /** True while a socket is being opened (no second one is started). */
  opening: boolean;
  /** The failover rules. */
  failover: ChannelFailover;
  /** The last 10 s of cleaned audio (ADR-0160: START_RING_SECONDS while the call starts). */
  ring: RingBuffer;
  /** ADR-0160: when the store becomes RING_SECONDS again (Unix ms), or null (not decided, or already). */
  ringShortAt: number | null;
  /** When this channel last had sound (Unix ms), or null. */
  lastSoundAt: number | null;
  /** Start (Unix ms) of the Deepgram line being spoken now, or null between lines. */
  openSince: number | null;
  /** The worst socket backlog in the current second, ms of audio. */
  bufferedMax: number;
  /** Whether the optional URL parameters were refused once (then left out). */
  noOptional: boolean;
  /**
   * Where this attach's audio starts (audio clock, s), or null before its first chunk. A socket that opens
   * later is sent everything from here first, so nothing said while it opened is lost.
   */
  attachedFrom: number | null;
  /** ADR-0151: the kind of this channel's latest socket ('flux' or 'nova'), or null before one opened. */
  kind: string | null;
  /**
   * ADR-0151: the audio a socket was sent at once when it opened (what was said while it opened, or since a
   * stuck stream's last result), ms, and until when (Unix ms) the send-queue rule allows for it. Without this a
   * slow handshake followed by that burst could look like "cannot keep up" and move the channel off Deepgram.
   */
  burst: {
    /** The burst's audio, ms. */
    ms: number;
    /** Until when it is allowed for (Unix ms). */
    until: number;
  } | null;
}

/** ADR-0151: how long after a socket opens its first burst of audio is allowed for in the send-queue rule, ms. */
export const BURST_GRACE_MS = 5_000;

/**
 * Creates cloud transcription for a call. Nothing opens until attach().
 *
 * @param options See CloudSttOptions.
 * @returns The running object.
 * Called from: LivePage.tsx (Connect, for accounts with cloud transcription)
 */
export function createCloudStt(options: CloudSttOptions): CloudStt {
  const deps: CloudSttDeps = { ...defaultCloudSttDeps(), ...options.deps } as CloudSttDeps;
  const { handlers } = options;
  const trace = (kind: string, fields: Record<string, TraceValue>) =>
    handlers.onTrace?.(kind, fields);
  const channels: Record<ChannelId, ChannelState> = {
    you: newState(),
    them: newState(),
  };
  let stopped = false;
  let context: AudioContext | null = null;
  let workletReady: Promise<void> | null = null;
  let worker: ReturnType<CloudSttDeps['createAudioWorker']> | null = null;
  /** The capture clock: Unix ms − audio ms (from the latest chunk), or null before any audio. */
  let clockOffset: number | null = null;
  let lastClockTraceAt = 0;
  /** When the on-device engine was last given the capture clock (Unix ms). */
  let lastLocalClockAt = 0;
  let echoState: string | null = null;
  /** The token in use, when it was handed to this object, and when it ends (null until it arrived). */
  let token: { value: Promise<FetchedSttToken>; at: number; endsAt: number | null } | null = null;
  /** Sockets ending gracefully (End waits for them). */
  const finishing = new Set<Promise<void>>();
  /** Batch C (P1-3): the keyterms new sockets open with (setKeyterms() replaces them during a call). */
  let keyterms: readonly string[] = options.keyterms;
  // ADR-0101: the microphone's Flux voice stream, whether it is being opened, and when to try again.
  let voiceSocket: DeepgramChannel | null = null;
  let voiceOpening = false;
  let voiceRetryAt = 0;
  // Whether the voice stream ever opened in this call (a first one gets the backlog, a reopened one not).
  let voiceOpenedOnce = false;
  // ADR-0138: the "Them" labeller socket (speaker labels), whether it is being opened, when to try again, and
  // how many have opened in this call.
  let labelSocket: DeepgramChannel | null = null;
  let labelOpening = false;
  let labelRetryAt = 0;
  let labelSockets = 0;

  /**
   * A fresh channel state.
   *
   * @returns The state.
   */
  function newState(): ChannelState {
    return {
      graph: null,
      attached: false,
      socket: null,
      opening: false,
      failover: new ChannelFailover(),
      ring: new RingBuffer(),
      ringShortAt: null,
      lastSoundAt: null,
      openSince: null,
      bufferedMax: 0,
      noOptional: false,
      attachedFrom: null,
      kind: null,
      burst: null,
    };
  }

  /**
   * A token, reused for TOKEN_REUSE_MS (both channels' handshakes at Connect share one).
   *
   * @returns The token reply.
   */
  const getToken = (): Promise<FetchedSttToken> => {
    const now = deps.now();
    const ending = token !== null && token.endsAt !== null && now > token.endsAt - TOKEN_MARGIN_MS;
    if (!token || now - token.at > TOKEN_REUSE_MS || ending) {
      const startedAt = now;
      const value = deps.fetchToken();
      const current = { value, at: now, endsAt: null as number | null };
      token = current;
      value.then(
        (reply) => {
          // ADR-0160: a token kept ready before Connect is older than this request.
          current.endsAt = (reply.fetchedAt ?? startedAt) + reply.expiresIn * 1000;
          trace('token', {
            ok: true,
            ms: deps.now() - startedAt,
            ...(reply.fetchedAt !== undefined ? { ageMs: startedAt - reply.fetchedAt } : {}),
          });
        },
        (error: unknown) => {
          token = null;
          trace('token', {
            ok: false,
            ms: deps.now() - startedAt,
            code: error instanceof SttTokenError ? error.code : 'network',
          });
        },
      );
    }
    return token.value;
  };

  /**
   * Unix ms → audio-clock seconds on the call's capture clock.
   *
   * @param unix Unix ms.
   * @returns Audio seconds (NaN before any audio).
   */
  const toAudio = (unix: number): number =>
    clockOffset === null ? Number.NaN : (unix - clockOffset) / 1000;

  /**
   * Opens a socket for a channel (with the optional parameters, then once more without them if the first
   * handshake failed).
   *
   * @param channel Which channel.
   * @returns The open socket.
   * @throws SttTokenError (no token) or Error (no socket opened).
   */
  async function openSocket(channel: ChannelId): Promise<DeepgramChannel> {
    const state = channels[channel];
    const reply = await getToken();
    // Non-English sessions: Nova-3 multilingual on both channels (Flux is English only).
    const model =
      channel === 'them' && options.language === 'en' ? reply.models.them : reply.models.you;
    const kind = kindOf(model);
    const attempts = state.noOptional ? [false] : [true, false];
    for (const optional of attempts) {
      const startedAt = deps.now();
      const url = buildListenUrl({
        host: reply.host,
        model,
        language: kind === 'flux' ? 'en' : options.language,
        keyterms,
        optional,
      });
      const socket: DeepgramChannel = new DeepgramChannel({
        channel,
        url,
        kind,
        token: reply.token,
        clockOffsetMs: () => clockOffset ?? 0,
        now: deps.now,
        ...(deps.createSocket ? { createSocket: deps.createSocket } : {}),
        onEvent: (event) => onSocketEvent(channel, socket, event),
        onMessage: () => {
          if (state.socket === socket && state.failover.engine === 'deepgram') {
            state.failover.message(deps.now());
          }
        },
        onClose: (closed) => onSocketClose(channel, socket, closed),
        // Batch C (P1-3): codes only, never the terms.
        onConfigured: (ok, code) =>
          trace('configure-reply', { channel, ok, ...(code ? { code } : {}) }),
      });
      try {
        await socket.open(OPEN_TIMEOUT_MS);
        // Batch D: with the keyterm count the socket opened with (0 when the optional parameters were
        // dropped), so a traced call shows whether the session's terms reached Deepgram. Counts only.
        trace('socket-open', {
          channel,
          ms: deps.now() - startedAt,
          optional,
          kind,
          terms: optional ? keyterms.length : 0,
        });
        if (!optional && attempts.length > 1) state.noOptional = true;
        state.kind = kind;
        return socket;
      } catch {
        getPlatform().shellLog?.('deepgram-websocket-failed', { channel, optional });
        trace('socket-open-failed', { channel, ms: deps.now() - startedAt, optional, kind });
      }
    }
    getPlatform().shellLog?.('deepgram-websocket-failed', { kind: 'timeout' });
    throw new Error(`Deepgram WebSocket failed (${reply.host}) after ${OPEN_TIMEOUT_MS} ms`);
  }

  /**
   * A transcript event from a socket: passed on when it is the channel's active socket on Deepgram.
   *
   * @param channel Which channel.
   * @param socket  The socket it came from.
   * @param event   The event.
   */
  function onSocketEvent(channel: ChannelId, socket: DeepgramChannel, event: CloudEvent): void {
    const state = channels[channel];
    if (stopped || state.socket !== socket || state.failover.engine !== 'deepgram') return;
    // Batch D (P0-A): a failover replays from where the line's audio may begin (Flux's window start), not
    // from the estimated first word, so no first word is lost.
    if (event.type === 'partial') {
      state.openSince =
        event.text === '' ? null : Math.min(event.tStart, event.audioFrom ?? event.tStart);
    } else if (event.type === 'final') state.openSince = null;
    // Batch D (P0-A): what a Flux line's start came from, and (when words carry times) how far the lead
    // estimate was from them. Codes and ms only, never words.
    if (event.type === 'final' && event.startSource) {
      trace('flux-start', {
        channel,
        source: event.startSource,
        ...(event.wordLeadMs !== undefined ? { wordLeadMs: event.wordLeadMs } : {}),
      });
    }
    handlers.onEvent(channel, event);
  }

  /**
   * A socket closed: a failure moves the channel to the on-device engine (or schedules the next retry).
   *
   * @param channel Which channel.
   * @param socket  The socket.
   * @param closed  How it closed.
   */
  function onSocketClose(
    channel: ChannelId,
    socket: DeepgramChannel,
    closed: { code: number; wasOpen: boolean; expected: boolean },
  ): void {
    trace('socket-close', {
      channel,
      code: closed.code,
      wasOpen: closed.wasOpen,
      expected: closed.expected,
    });
    const state = channels[channel];
    if (stopped || closed.expected || state.socket !== socket) return;
    state.socket = null;
    if (state.failover.engine === 'deepgram') toLocal(channel, 'closed');
    else state.failover.failed(deps.now());
  }

  /**
   * Moves a channel to the on-device engine: the cloud grey line is dropped, and the audio Deepgram had
   * not finished is replayed from the 10 s store (a gap is reported when the store does not reach back).
   *
   * @param channel Which channel.
   * @param reason  Why.
   */
  function toLocal(channel: ChannelId, reason: FailoverReason): void {
    const state = channels[channel];
    if (state.failover.engine === 'local') return;
    const now = deps.now();
    const socket = state.socket;
    const processed = socket?.processedToUnix() ?? null;
    // From the start of the line being spoken (its words are decoded again), else from what Deepgram had
    // done, else everything kept.
    const fromUnix = state.openSince ?? processed;
    if (state.openSince !== null) {
      handlers.onEvent(channel, { type: 'partial', text: '', tStart: now, tEnd: now });
    }
    state.openSince = null;
    socket?.close();
    state.socket = null;
    state.failover.failed(now);
    if (state.ringShortAt === null) state.ringShortAt = now + START_RING_MS;
    trace('failover', { channel, to: 'local', reason });
    handlers.onEngine(channel, 'local', reason);
    const local = options.local();
    if (!local || clockOffset === null) return;
    local.setClock(clockOffset);
    lastLocalClockAt = now;
    // Never before this attach (a resumed call does not replay what was said before the pause).
    const oldest = Math.max(state.ring.oldestStart() ?? 0, state.attachedFrom ?? 0);
    const fromAudio =
      fromUnix === null ? oldest : Math.max(toAudio(fromUnix), state.attachedFrom ?? 0);
    if (fromUnix !== null && oldest > toAudio(fromUnix) + 0.2) {
      handlers.onGap(channel, fromUnix, Math.round(oldest * 1000 + clockOffset));
    }
    const replay = state.ring.since(fromAudio);
    for (const chunk of replay) local.accept(channel, chunk.samples, chunk.endTime, true);
    trace('replay', { channel, chunks: replay.length });
  }

  /**
   * Gives a channel back to Deepgram (its probe socket has been healthy long enough, at a pause).
   *
   * @param channel Which channel.
   */
  function toCloud(channel: ChannelId): void {
    const state = channels[channel];
    if (!state.socket) return;
    options.local()?.detach(channel);
    state.socket.muted = false;
    const now = deps.now();
    // ADR-0152: how long the channel was on the on-device engine, and whether this was the quick return of a
    // channel whose first token or handshake failed (times and flags only).
    const stay = state.failover.stay(now);
    state.failover.returned(now);
    trace('failover', {
      channel,
      to: 'deepgram',
      reason: 'recovered',
      quick: stay.quick,
      localMs: stay.localMs,
    });
    handlers.onEngine(channel, 'deepgram', 'recovered');
  }

  /**
   * ADR-0151: reconnects one channel's stream without stopping the call: the stalled or stuck socket is closed,
   * a new one opened, and everything from the start of the line being spoken (else from what Deepgram had
   * processed) is sent to it first from the 10 s store, so no words are lost. The channel stays on Deepgram
   * meanwhile (its audio waits in the store); if the new socket cannot open, it moves to the on-device engine
   * exactly as a failed handshake does. A second reconnect within RECONNECT_AGAIN_MS goes to the on-device
   * engine instead (ChannelFailover.mayReconnect).
   *
   * @param channel Which channel.
   * @param reason  'stalled' (no message) or 'no-progress' (messages, but nothing processed).
   */
  function reconnect(channel: ChannelId, reason: 'stalled' | 'no-progress'): void {
    const state = channels[channel];
    if (state.failover.engine !== 'deepgram' || state.opening) return;
    const now = deps.now();
    if (!state.failover.mayReconnect(now)) {
      toLocal(channel, reason);
      return;
    }
    const old = state.socket;
    const fromUnix = state.openSince ?? old?.processedToUnix() ?? null;
    // The cloud grey line goes: the new socket writes those words again from their audio.
    if (state.openSince !== null) {
      handlers.onEvent(channel, { type: 'partial', text: '', tStart: now, tEnd: now });
    }
    state.openSince = null;
    state.socket = null;
    // Closed by us: its close is not a failure (onSocketClose ignores a socket that is no longer the channel's).
    old?.close();
    state.opening = true;
    trace('reconnect', { channel, reason });
    const startedAt = now;
    openSocket(channel).then(
      (socket) => {
        state.opening = false;
        if (stopped || !state.attached || state.failover.engine !== 'deepgram') {
          socket.close();
          return;
        }
        const kept = sendKept(channel, socket, fromUnix);
        state.socket = socket;
        state.failover.opened(deps.now());
        trace('reconnected', { channel, reason, ms: deps.now() - startedAt, chunks: kept });
      },
      (error: unknown) => {
        state.opening = false;
        if (!stopped && state.attached && state.failover.engine === 'deepgram') {
          toLocal(channel, error instanceof SttTokenError ? 'token' : 'open-failed');
        }
      },
    );
  }

  /**
   * ADR-0151: sends a freshly opened socket the kept audio from a moment on (never from before this attach), and
   * notes the burst for the send-queue rule. A gap is reported when the store does not reach back that far.
   *
   * @param channel  Which channel.
   * @param socket   The new socket.
   * @param fromUnix Where its audio should start (Unix ms), or null for everything kept since the attach.
   * @returns How many chunks were sent.
   */
  function sendKept(channel: ChannelId, socket: DeepgramChannel, fromUnix: number | null): number {
    const state = channels[channel];
    const oldest = Math.max(state.ring.oldestStart() ?? 0, state.attachedFrom ?? 0);
    const fromAudio =
      fromUnix === null || clockOffset === null
        ? (state.attachedFrom ?? oldest)
        : Math.max(toAudio(fromUnix), state.attachedFrom ?? 0);
    if (fromUnix !== null && clockOffset !== null && oldest > toAudio(fromUnix) + 0.2) {
      handlers.onGap(channel, fromUnix, Math.round(oldest * 1000 + clockOffset));
    }
    const kept = state.ring.since(fromAudio);
    for (const chunk of kept) socket.send(toLinear16(chunk.samples), chunk.endTime);
    const burstMs = kept.reduce(
      (total, chunk) => total + (chunk.samples.length / TARGET_SAMPLE_RATE) * 1000,
      0,
    );
    state.burst = burstMs > 0 ? { ms: burstMs, until: deps.now() + BURST_GRACE_MS } : null;
    return kept.length;
  }

  /**
   * Starts a background retry for a channel on the on-device engine: a muted probe socket.
   *
   * @param channel Which channel.
   */
  function probe(channel: ChannelId): void {
    const state = channels[channel];
    if (state.opening || state.socket) return;
    state.opening = true;
    openSocket(channel)
      .then((socket) => {
        state.opening = false;
        if (stopped || !state.attached) {
          socket.close();
          return;
        }
        socket.muted = true;
        state.socket = socket;
        state.failover.opened(deps.now());
      })
      .catch(() => {
        state.opening = false;
        state.failover.failed(deps.now());
      });
  }

  /**
   * ADR-0101: opens the microphone's Flux voice stream (English sessions only, when the page listens for its
   * events). The first time it also sends what the microphone said while it opened (at most VOICE_BACKLOG_S).
   * Failures are traced and retried after VOICE_RETRY_MS; they never affect the transcript.
   */
  function openVoice(): void {
    if (stopped || voiceSocket || voiceOpening) return;
    if (options.language !== 'en' || !handlers.onVoiceEvent || !channels.you.attached) return;
    voiceOpening = true;
    const startedAt = deps.now();
    void (async () => {
      try {
        const reply = await getToken();
        const model = reply.models.them;
        if (kindOf(model) !== 'flux') {
          // The server's "Them" model is not Flux: there are no turn events to use. Never retried.
          voiceOpening = false;
          voiceRetryAt = Number.POSITIVE_INFINITY;
          return;
        }
        const socket: DeepgramChannel = new DeepgramChannel({
          channel: 'you',
          url: buildListenUrl({
            host: reply.host,
            model,
            language: 'en',
            keyterms,
            optional: !channels.you.noOptional,
          }),
          kind: 'flux',
          token: reply.token,
          clockOffsetMs: () => clockOffset ?? 0,
          now: deps.now,
          ...(deps.createSocket ? { createSocket: deps.createSocket } : {}),
          onEvent: (event) => {
            if (!stopped && voiceSocket === socket) handlers.onVoiceEvent?.(event);
          },
          onMessage: () => undefined,
          onClose: (closed) => {
            trace('voice-socket-close', { code: closed.code, expected: closed.expected });
            if (voiceSocket !== socket) return;
            voiceSocket = null;
            voiceRetryAt = deps.now() + VOICE_RETRY_MS;
          },
          onConfigured: () => undefined,
        });
        await socket.open(OPEN_TIMEOUT_MS);
        voiceOpening = false;
        if (stopped || !channels.you.attached) {
          socket.close();
          return;
        }
        if (!voiceOpenedOnce && clockOffset !== null) {
          // What was said while it opened, so a question asked straight after Connect is heard whole.
          const newest = channels.you.ring.newestEnd();
          const from = Math.max(
            channels.you.attachedFrom ?? 0,
            newest === null ? 0 : newest - VOICE_BACKLOG_S,
          );
          for (const kept of channels.you.ring.since(from)) {
            socket.send(toLinear16(kept.samples), kept.endTime);
          }
        }
        voiceOpenedOnce = true;
        voiceSocket = socket;
        trace('voice-socket-open', { ms: deps.now() - startedAt });
      } catch {
        voiceOpening = false;
        voiceRetryAt = deps.now() + VOICE_RETRY_MS;
        trace('voice-socket-open-failed', { ms: deps.now() - startedAt });
      }
    })();
  }

  /**
   * ADR-0138: opens the "Them" labeller: Nova-3 with diarize=true on the same audio as the Flux socket, used
   * only for each word's speaker (Flux's words stay the transcript). English sessions only, when the page
   * listens for labels and the server allows them (models.labels; KITE_STT_DIARIZE=off removes it). The
   * first one also gets the last VOICE_BACKLOG_S of audio. Failures are traced and retried after
   * VOICE_RETRY_MS; they never affect the transcript.
   */
  function openLabels(): void {
    if (stopped || labelSocket || labelOpening) return;
    if (options.language !== 'en' || !handlers.onLabels || !channels.them.attached) return;
    labelOpening = true;
    const startedAt = deps.now();
    void (async () => {
      try {
        const reply = await getToken();
        const model = reply.models.labels;
        if (!model || kindOf(model) !== 'nova') {
          // Switched off on the server (or not a Nova model): never retried in this call.
          labelOpening = false;
          labelRetryAt = Number.POSITIVE_INFINITY;
          trace('labels-off', {});
          return;
        }
        const number = labelSockets + 1;
        const socket: DeepgramChannel = new DeepgramChannel({
          channel: 'them',
          url: buildListenUrl({
            host: reply.host,
            model,
            language: 'en',
            keyterms: [],
            optional: false,
            diarize: true,
          }),
          kind: 'nova',
          labels: true,
          token: reply.token,
          clockOffsetMs: () => clockOffset ?? 0,
          now: deps.now,
          ...(deps.createSocket ? { createSocket: deps.createSocket } : {}),
          onEvent: (event) => {
            if (!stopped && labelSocket === socket && event.type === 'labels') {
              handlers.onLabels?.(event, number);
            }
          },
          onMessage: () => undefined,
          onClose: (closed) => {
            trace('labels-socket-close', { code: closed.code, expected: closed.expected });
            if (labelSocket !== socket) return;
            labelSocket = null;
            labelRetryAt = deps.now() + VOICE_RETRY_MS;
          },
          onConfigured: () => undefined,
        });
        await socket.open(OPEN_TIMEOUT_MS);
        labelOpening = false;
        if (stopped || !channels.them.attached) {
          socket.close();
          return;
        }
        if (labelSockets === 0 && clockOffset !== null) {
          // ADR-0160: everything since the call's audio began (the early audio too), so the first lines have
          // speaker labels like the rest. (Never more than the transcript's own socket is sent.)
          const from = channels.them.attachedFrom ?? Number.POSITIVE_INFINITY;
          for (const kept of channels.them.ring.since(from)) {
            socket.send(toLinear16(kept.samples), kept.endTime);
          }
        }
        labelSockets = number;
        labelSocket = socket;
        trace('labels-socket-open', { ms: deps.now() - startedAt });
      } catch {
        labelOpening = false;
        labelRetryAt = deps.now() + VOICE_RETRY_MS;
        trace('labels-socket-open-failed', { ms: deps.now() - startedAt });
      }
    })();
  }

  /** ADR-0138: closes the labeller (the other side's audio stopped, or the call ended). */
  function closeLabels(): void {
    const socket = labelSocket;
    labelSocket = null;
    socket?.close();
  }

  /** Closes the voice stream (the microphone stopped, or the call ended). */
  function closeVoice(): void {
    const socket = voiceSocket;
    voiceSocket = null;
    socket?.close();
  }

  /** The once-a-second check: stalls, offline, backlog, retries, and switching back. */
  function tick(): void {
    if (stopped) return;
    const now = deps.now();
    if (clockOffset !== null && now - lastClockTraceAt >= CLOCK_TRACE_MS) {
      lastClockTraceAt = now;
      trace('clock', { offsetMs: Math.round(clockOffset) });
    }
    const online = deps.online();
    // ADR-0101: the voice stream comes back by itself after a failure.
    if (online && !voiceSocket && !voiceOpening && now >= voiceRetryAt) openVoice();
    // ADR-0138: so does the labeller.
    if (online && !labelSocket && !labelOpening && now >= labelRetryAt) openLabels();
    for (const channel of ['them', 'you'] as const) {
      const state = channels[channel];
      if (!state.attached) continue;
      if (state.bufferedMax > 0)
        trace('buffered', { channel, maxMs: Math.round(state.bufferedMax) });
      state.bufferedMax = 0;
      // ADR-0160: the start is over: the store is RING_SECONDS again.
      if (state.ringShortAt !== null && now >= state.ringShortAt) {
        state.ringShortAt = null;
        state.ring.keep(RING_SECONDS);
      }
      if (state.failover.engine === 'deepgram') {
        if (!online) {
          toLocal(channel, 'offline');
          continue;
        }
        const socket = state.socket;
        if (!socket) continue;
        // ADR-0151: how far the stream has processed, and whether this second had sound on the channel.
        const heard = state.lastSoundAt !== null && now - state.lastSoundAt <= TICK_MS;
        state.failover.checkProgress(now, socket.processedToUnix(), heard);
        // ADR-0151: a stalled stream (no message at all) and, on Flux, a stuck one (messages, but nothing
        // processed while speech kept arriving) are reconnected without stopping the call.
        if (state.failover.stalled(now)) reconnect(channel, 'stalled');
        else if (state.kind === 'flux' && state.failover.stuck(now))
          reconnect(channel, 'no-progress');
        continue;
      }
      // On the on-device engine: keep its clock fresh, retry Deepgram, switch back at a pause.
      if (clockOffset !== null && now - lastLocalClockAt >= CLOCK_TRACE_MS) {
        lastLocalClockAt = now;
        options.local()?.setClock(clockOffset);
      }
      if (!state.socket && online && state.failover.retryDue(now)) probe(channel);
      const pause = state.socket?.idle() === true && options.localIdle(channel);
      if (state.socket?.isOpen() && state.failover.canReturn(now, pause)) toCloud(channel);
    }
  }

  const timer = setInterval(tick, TICK_MS);
  const stopWatching = deps.watchOffline(() => {
    for (const channel of ['them', 'you'] as const) {
      if (channels[channel].attached && channels[channel].failover.engine === 'deepgram') {
        toLocal(channel, 'offline');
      }
    }
  });

  /**
   * One cleaned chunk from the audio worker: kept, then sent to the channel's socket (active or probe)
   * and, on the on-device engine, decoded there.
   *
   * @param message The chunk.
   */
  function onChunk(message: Extract<FromAudioWorker, { type: 'chunk' }>): void {
    clockOffset = message.offsetMs;
    const state = channels[message.channel];
    if (!state.attached || stopped) return;
    state.attachedFrom ??= message.endTime - message.samples.length / TARGET_SAMPLE_RATE;
    state.ring.push({ samples: message.samples, endTime: message.endTime });
    const socket = state.socket;
    if (socket) {
      socket.send(message.pcm, message.endTime);
      const buffered = socket.bufferedMs();
      state.bufferedMax = Math.max(state.bufferedMax, buffered);
      // ADR-0151: the burst a socket was sent when it opened is still draining for a few seconds; only more
      // than that on top of it means the connection cannot keep up.
      const burst = state.burst && deps.now() < state.burst.until ? state.burst.ms : 0;
      if (state.failover.engine === 'deepgram' && buffered > MAX_BUFFERED_MS + burst) {
        toLocal(message.channel, 'buffered');
        return;
      }
    }
    // ADR-0101: the microphone's audio also goes to the voice stream (whatever engine the transcript uses).
    // ADR-0160: never the early audio (a voice question is asked after the call window is up).
    if (message.channel === 'you' && voiceSocket && message.early !== true) {
      voiceSocket.send(message.pcm, message.endTime);
    }
    // ADR-0138: the labeller hears the same "Them" audio as the transcript socket.
    if (message.channel === 'them' && labelSocket) labelSocket.send(message.pcm, message.endTime);
    if (state.failover.engine === 'local') {
      // ADR-0160: early audio comes late by design, like a replay: it is not backlog.
      const local = options.local();
      if (message.early) local?.accept(message.channel, message.samples, message.endTime, true);
      else local?.accept(message.channel, message.samples, message.endTime);
    }
  }

  /**
   * ADR-0160: the early audio was joined and its chunks follow: an open socket is sent them in one burst, which the
   * send-queue rule must allow for.
   *
   * @param ms How much each channel got, ms.
   */
  function onEarlyJoined(ms: EarlyJoined): void {
    trace('early-audio', { themMs: ms.them, youMs: ms.you });
    for (const channel of ['them', 'you'] as const) {
      const state = channels[channel];
      if (ms[channel] > 0 && state.socket) {
        state.burst = { ms: ms[channel], until: deps.now() + BURST_GRACE_MS };
      }
    }
    handlers.onEarlyJoined?.(ms);
  }

  /**
   * Creates the AudioContext, the worklet module and the audio worker, once.
   *
   * @returns The running context.
   */
  async function ensureAudio(): Promise<AudioContext> {
    if (!context) {
      context = deps.createAudioContext();
      const moduleUrl = workletModuleUrl(CLOUD_CHUNK_SAMPLES, CLOUD_WORKLET_NAME);
      workletReady = context.audioWorklet.addModule(moduleUrl).finally(() => {
        URL.revokeObjectURL(moduleUrl);
      });
      worker = deps.createAudioWorker();
      worker.onmessage = (event: MessageEvent<FromAudioWorker>) => {
        if (stopped) return;
        const message = event.data;
        if (message.type === 'chunk') onChunk(message);
        else if (message.type === 'early-joined') onEarlyJoined(message.ms);
        else if (message.type === 'echo' && message.state !== echoState) {
          echoState = message.state;
          handlers.onEcho?.(message.state);
        }
      };
      const init: ToAudioWorker = { type: 'init', aec: aecDownloads(deps.origin) };
      worker.postMessage(init);
    }
    await workletReady;
    if (context.state === 'suspended') await context.resume();
    return context;
  }

  /**
   * Disconnects a channel's audio graph.
   *
   * @param channel Which channel.
   */
  function disconnect(channel: ChannelId): void {
    const graph = channels[channel].graph;
    if (!graph) return;
    graph.source.disconnect();
    graph.node.disconnect();
    graph.node.port.close();
    channels[channel].graph = null;
    const message: ToAudioWorker = { type: 'detach', channel };
    worker?.postMessage(message);
  }

  /**
   * ADR-0160: sends the audio worker a message, starting it when needed (early audio can come before attach()).
   *
   * @param message  The message.
   * @param transfer What moves with it.
   */
  function postEarly(message: ToAudioWorker, transfer: Transferable[] = []): void {
    if (stopped) return;
    // The worker exists as soon as this returns; a worklet that cannot load is reported by attach().
    void ensureAudio().catch(() => undefined);
    worker?.postMessage(message, transfer);
  }

  return {
    expectEarly() {
      postEarly({ type: 'early-begin' });
    },

    early(channel, samples, endTime, offsetMs) {
      postEarly({ type: 'early', channel, samples, endTime, offsetMs });
    },

    earlyEnd() {
      postEarly({ type: 'early-end' });
    },

    async attach(channel, stream) {
      if (stopped) throw new Error('Cloud transcription was stopped');
      const audio = await ensureAudio();
      disconnect(channel);
      const source = audio.createMediaStreamSource(stream);
      const node = deps.createWorkletNode(audio);
      // The worklet posts straight to the audio worker: audio never passes through the main thread
      // before it is cleaned.
      const pipe = new MessageChannel();
      node.port.postMessage({ type: 'connect', port: pipe.port1 }, [pipe.port1]);
      const attachMessage: ToAudioWorker = { type: 'attach', channel, port: pipe.port2 };
      worker?.postMessage(attachMessage, [pipe.port2]);
      source.connect(node);
      const state = channels[channel];
      state.graph = { source, node };
      // Already running (a new microphone, a new share): only the stream changed; the socket, or the
      // on-device fallback, carries on.
      if (state.attached) return;
      state.attached = true;
      state.attachedFrom = null;
      // ADR-0160: longer until the channel has had an engine for a while.
      state.ring.keep(START_RING_SECONDS);
      state.ringShortAt = null;
      state.failover = new ChannelFailover();
      state.opening = true;
      // ADR-0101: the microphone's voice stream opens alongside (English sessions).
      if (channel === 'you') openVoice();
      if (channel === 'them') openLabels();
      // Connect never waits for Deepgram: the socket opens in the background, and the audio of the
      // meantime is kept (ring buffer) and sent first once it is open.
      void openSocket(channel).then(
        (socket) => {
          state.opening = false;
          if (stopped || !state.attached) {
            socket.close();
            return;
          }
          // Everything said while it opened goes first (ADR-0151: noted as a burst for the send-queue rule).
          if (state.attachedFrom !== null) sendKept(channel, socket, null);
          state.socket = socket;
          state.failover.opened(deps.now());
          state.ringShortAt = deps.now() + START_RING_MS;
          handlers.onEngine(channel, 'deepgram', 'start');
        },
        (error: unknown) => {
          state.opening = false;
          if (!stopped && state.attached) {
            toLocal(channel, error instanceof SttTokenError ? 'token' : 'open-failed');
          }
        },
      );
    },

    detach(channel) {
      disconnect(channel);
      const state = channels[channel];
      if (!state.attached) return;
      if (channel === 'you') closeVoice();
      if (channel === 'them') closeLabels();
      state.attached = false;
      state.openSince = null;
      state.attachedFrom = null;
      state.ring.clear();
      const socket = state.socket;
      state.socket = null;
      if (socket) {
        const done = socket.finish(FINISH_TIMEOUT_MS);
        finishing.add(done);
        void done.then(() => finishing.delete(done));
      }
      // The on-device engine's line in progress on this channel (fallback) becomes final.
      if (state.failover.engine === 'local') options.local()?.detach(channel);
    },

    async drain(timeoutMs = FINISH_TIMEOUT_MS) {
      await Promise.race([
        Promise.all([...finishing]),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
      await options.local()?.drain(timeoutMs);
    },

    async catchUp(channel, atUnix, capMs) {
      const state = channels[channel];
      if (state.failover.engine === 'local') {
        // The on-device worker handles messages in order: once it answers, everything sent is decoded.
        const startedAt = deps.now();
        await options.local()?.drain(capMs);
        const waitedMs = deps.now() - startedAt;
        return { waitedMs, timedOut: waitedMs >= capMs };
      }
      const socket = state.socket;
      if (!socket) return { waitedMs: 0, timedOut: false };
      // Nothing was said lately and no line is open: there is nothing to wait for.
      const quiet = state.lastSoundAt === null || state.lastSoundAt < atUnix - RECENT_SOUND_MS;
      if (quiet && socket.idle()) return { waitedMs: 0, timedOut: false };
      return socket.catchUp(atUnix, capMs);
    },

    engineOf(channel) {
      return channels[channel].failover.engine;
    },

    setKeyterms(next) {
      if (stopped) return;
      const same = next.length === keyterms.length && next.every((term, i) => term === keyterms[i]);
      if (same) return;
      keyterms = [...next];
      for (const channel of ['them', 'you'] as const) {
        const state = channels[channel];
        // Not when this channel's first handshake refused the optional parameters (keyterms among them).
        const sent = !state.noOptional && state.socket?.configure(keyterms) === true;
        trace('configure', { channel, terms: keyterms.length, sent });
      }
      // ADR-0101: the voice stream (Flux) takes them the same way.
      if (!channels.you.noOptional) voiceSocket?.configure(keyterms);
    },

    sound(channel) {
      const now = deps.now();
      channels[channel].lastSoundAt = now;
      channels[channel].failover.sound(now);
    },

    voiceReady() {
      return voiceSocket?.isOpen() === true;
    },

    alive() {
      return !stopped;
    },

    deadChannel() {
      for (const channel of ['them', 'you'] as const) {
        const state = channels[channel];
        if (
          state.attached &&
          state.failover.engine === 'deepgram' &&
          state.socket === null &&
          !state.opening
        ) {
          return channel;
        }
      }
      return null;
    },

    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      stopWatching();
      closeVoice();
      closeLabels();
      for (const channel of ['them', 'you'] as const) {
        disconnect(channel);
        channels[channel].socket?.close();
        channels[channel].socket = null;
        channels[channel].attached = false;
        channels[channel].ring.clear();
      }
      const stop: ToAudioWorker = { type: 'stop' };
      worker?.postMessage(stop);
      // A moment for the worker to close its ports, then it ends.
      const ending = worker;
      setTimeout(() => ending?.terminate(), 300);
      void context?.close().catch(() => undefined);
    },
  };
}
