/**
 * File: apps/web/tests/e2e-prod/voiceTrack.ts
 * Purpose: Helpers for the production suites that speak into the microphone with a recorded track
 *          (voice-latency.spec.ts, own-voice.spec.ts): a microphone that plays the track on cue, a near-silent
 *          shared tab, and reading an answer request's body and word count (never its words).
 * Used by: tests/e2e-prod/voice-latency.spec.ts, tests/e2e-prod/own-voice.spec.ts
 * Depends on: @playwright/test (Request type), node:zlib
 * Architecture: docs/architecture/kite-architecture-v3.1.md §11 (testing); ADR-0101, ADR-0123
 */
import { gunzipSync } from 'node:zlib';
import type { Request } from '@playwright/test';

/**
 * One second of near-silence (a faint hiss, so the tab really plays audio) as a WAV, base64. ADR-0144: with
 * amplitude 0 it is digital silence, as a computer playing nothing sounds through the desktop app (whose loopback has
 * no gain control). Note: in headless Chromium the captured tab is not silent whatever it plays (measured 30 Nov 2026:
 * about -48 dBFS average, -22 dBFS peaks, even for digital zeros), and Deepgram Flux sometimes writes words for it.
 *
 * @param amplitude The hiss's peak-to-peak size in 16-bit steps (default 20; 0 for silence).
 * @returns The base64 WAV.
 * Called from: the voice suites (the shared "meeting" tab)
 */
export function quietWav(amplitude = 20): string {
  const rate = 16_000;
  const samples = Buffer.alloc(rate * 2);
  for (let i = 0; i < rate; i++)
    samples.writeInt16LE(Math.round((Math.random() - 0.5) * amplitude), i * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]).toString('base64');
}

/**
 * Runs in the page, before any script: getUserMedia for audio only is answered with a Web Audio stream that
 * stays silent until window.__kiteVoiceStart() plays the track (fetched from the given path). Video requests
 * (the shared tab) go to the browser as usual. Chromium's fake-capture file is not used: it also feeds a shared
 * tab, and the echo canceller then removes the speech from the microphone.
 *
 * @param path The track's path.
 * Called from: the voice suites (context.addInitScript)
 */
export function installTrackMicrophone(path: string): void {
  const devices = navigator.mediaDevices;
  const original = devices.getUserMedia.bind(devices);
  let audio: AudioContext | null = null;
  let out: MediaStreamAudioDestinationNode | null = null;
  let buffer: Promise<AudioBuffer> | null = null;
  const ready = (): { audio: AudioContext; out: MediaStreamAudioDestinationNode } => {
    const context = audio ?? new AudioContext({ sampleRate: 48_000 });
    audio = context;
    const destination = out ?? context.createMediaStreamDestination();
    out = destination;
    buffer ??= fetch(path)
      .then((response) => response.arrayBuffer())
      .then((bytes) => context.decodeAudioData(bytes));
    return { audio: context, out: destination };
  };
  devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    if (constraints?.audio && !constraints.video) {
      const made = ready();
      await made.audio.resume();
      return made.out.stream.clone();
    }
    return original(constraints);
  };
  (window as unknown as { __kiteVoiceStart: () => Promise<number> }).__kiteVoiceStart =
    async () => {
      const made = ready();
      await made.audio.resume();
      const source = made.audio.createBufferSource();
      source.buffer = await buffer!;
      source.connect(made.out);
      source.start();
      return Date.now();
    };
}

/**
 * The words in a question (a count only).
 *
 * @param text The question.
 * @returns Its number of words.
 * Called from: the voice suites
 */
export function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/**
 * The JSON body of an answer request, gzipped or not.
 *
 * @param request The request.
 * @returns The parsed body, or null.
 * Called from: the voice suites
 */
export function bodyOf(request: Request): { mode?: string; question?: string } | null {
  const raw = request.postDataBuffer();
  if (!raw) return null;
  try {
    const text =
      request.headers()['content-encoding'] === 'gzip'
        ? gunzipSync(raw).toString('utf8')
        : raw.toString('utf8');
    return JSON.parse(text) as { mode?: string; question?: string };
  } catch {
    return null;
  }
}
