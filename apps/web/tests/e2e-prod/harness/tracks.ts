/**
 * File: apps/web/tests/e2e-prod/harness/tracks.ts
 * Purpose: For the production end-to-end runs that play invented speech into a live call (long-call.spec.ts,
 *          call-log.spec.ts): an init script that answers the page's microphone request with one track and its
 *          screen-share request with another, both on one audio clock, started together by window.__kiteLongStart().
 * Used by: tests/e2e-prod/long-call.spec.ts, tests/e2e-prod/call-log.spec.ts
 * Depends on: nothing (runs in the page)
 * Architecture: docs/investigations/2026-11-30-live-call-reliability.md §2 (why not a real shared tab)
 */

/**
 * In the page, before any script: getUserMedia for audio only is answered with a Web Audio stream of the "you"
 * track, and getDisplayMedia (the other side's share) with a Web Audio stream of the "them" track plus a small
 * canvas video track. Both play from one AudioContext, started together by window.__kiteLongStart(), so their
 * timing is exact. __kiteLongStart(offset) starts both that many seconds into the tracks. Run 1 used a real shared tab instead: headless Chromium's tab capture delivered that tab's
 * audio only in pieces (measured 30 Nov 2026: speech heard in 19 of 49 quarter-seconds), which lost the other
 * side's words before the app saw them.
 *
 * @param paths The tracks' paths (you, them).
 * Called from: long-call.spec.ts and call-log.spec.ts (context.addInitScript)
 */
export function installTracks(paths: { you: string; them: string }): void {
  const devices = navigator.mediaDevices;
  const original = devices.getUserMedia.bind(devices);
  let audio: AudioContext | null = null;
  const outs: Record<'you' | 'them', MediaStreamAudioDestinationNode | null> = {
    you: null,
    them: null,
  };
  const buffers: Record<'you' | 'them', Promise<AudioBuffer> | null> = { you: null, them: null };
  const ready = (which: 'you' | 'them') => {
    const context = audio ?? new AudioContext({ sampleRate: 48_000 });
    audio = context;
    const destination = outs[which] ?? context.createMediaStreamDestination();
    outs[which] = destination;
    buffers[which] ??= fetch(paths[which])
      .then((response) => response.arrayBuffer())
      .then((bytes) => context.decodeAudioData(bytes));
    return { context, destination };
  };
  devices.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    if (constraints?.audio && !constraints.video) {
      const made = ready('you');
      await made.context.resume();
      return made.destination.stream.clone();
    }
    return original(constraints);
  };
  devices.getDisplayMedia = async () => {
    const made = ready('them');
    await made.context.resume();
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    canvas.getContext('2d')?.fillRect(0, 0, 320, 180);
    const video = canvas.captureStream(1).getVideoTracks()[0]!;
    return new MediaStream([video, ...made.destination.stream.clone().getAudioTracks()]);
  };
  (window as unknown as { __kiteLongStart: (offset?: number) => Promise<number> }).__kiteLongStart =
    async (offset = 0) => {
      const you = ready('you');
      const them = ready('them');
      await you.context.resume();
      const [youBuffer, themBuffer] = await Promise.all([buffers.you!, buffers.them!]);
      const at = you.context.currentTime + 0.1;
      for (const [buffer, destination] of [
        [youBuffer, you.destination],
        [themBuffer, them.destination],
      ] as const) {
        const source = you.context.createBufferSource();
        source.buffer = buffer;
        source.connect(destination);
        // From 'offset' seconds into both tracks (a later part of the call).
        source.start(at, offset);
      }
      return Date.now() + 100;
    };
}
