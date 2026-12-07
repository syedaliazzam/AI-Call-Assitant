/**
 * File: apps/web/src/features/live/LivePage.tsx
 * Purpose: The live session screen flow: the Connect view first (instructions, model download,
 *          the microphone meter), then, as soon as Connect succeeds, the live view (meters, the
 *          answer bar and panel, the transcript strip; ADR-0053: no second "Go live" step). It owns
 *          the speech-to-text engine, the call capture and the in-memory transcript, all through
 *          core/ (it never calls media APIs itself).
 * Used by: src/features/live/LiveSession.tsx (which loads the session first)
 * Depends on: src/core/stt/sttEngine.ts, src/core/stt/health.ts, src/core/audio/capture.ts,
 *             src/core/transcript (transcript, saver, endCall), src/core/answer/warm.ts, src/core/answer/instructionsPin.ts (ADR-0083),
 *             src/core/storage (sessions, utterances),
 *             src/platform (kind, for the instructions only),
 *             src/features/live/* (ConnectPanel, TranscriptStrip, AudioMeter, LiveAnswers),
 *             src/core/drive/queue.ts (1.6.0: End queues the call for Google Drive, ADR-0072)
 * ADR-0151: the call stays alive when the session's data changes (the engine is rebuilt only on Try again), and a
 * safety net (core/live/callWatch.ts) recovers a call that silently stopped, or says "Transcription stopped —
 * Reconnect". ADR-0153: the other side's audible timeline uses a threshold over a 250 ms window. ADR-0155: the
 * running call follows the Timing trace switch.
 * ADR-0160: a desktop call started from the Connect card takes over the audio captured since the click
 * (core/live/earlyAudio.ts), does not wait for the on-device model (the cloud call's fallback), and uses a Deepgram
 * token fetched before Connect (core/stt/tokenKeeper.ts).
 * Architecture: docs/architecture/kite-architecture-v3.1.md §5 (Connect, Live session), §6.1,
 *               §7.4 (save-transcript toggle); day-03-sessions.md Stage 4; ADR-0072; ADR-0098
 *
 * v1.1.0: one call at a time on a device (core/live/callLock.ts); Accurate transcription follows the
 * power source on Auto (ADR-0044); listening pauses when a call was left running (core/live/hygiene.ts).
 * v1.4 (ADR-0066): Accurate transcription is on by default; during the call it rewrites only the other
 * person's lines, and the user's saved lines are rewritten after End (core/transcript/afterCall.ts).
 * Desktop 1.5.0 (ADR-0068): the meeting recording (useCallRecording.ts) records the call's own streams;
 * the Connect card's Record choice starts it once the call connects (core/recording/handoff.ts), and End
 * stops it first.
 *
 * ADR-0098 (live-call lock): Connect also takes the session's lock on the server (core/live/liveLock.ts),
 * so a session runs on one device of the account at a time; a refusal shows "This session is live on another
 * device" with Take over (asks first). While the call runs a heartbeat keeps the lock (every 15 s); End
 * releases it. When another device takes the call over, the heartbeat hears it, the call ends here exactly
 * as at End (transcript, notes and recording saved), and "This call was moved to another device" shows.
 *
 * ADR-0055: in a desktop app with the home panel and account sync, the Connect card is in the small
 * window (features/home/LauncherConnect.tsx). This page runs the call it starts (core/live/callStart.ts):
 * it connects without a card of its own, reports how it went, shows only a status
 * (BackgroundCallStatus.tsx), and after End closes its window once the notes are saved.
 *
 * ADR-0053: Connect opens the overlay first (when calls start in it), inside the click, because a
 * browser's picture-in-picture window needs the click and the share picker does not (measured in
 * Chrome 156: the picker still opens after picture-in-picture used the click). Then the capture,
 * then the live view. A capture that fails closes that overlay again and keeps the Connect card.
 *
 * ADR-0076 (cloud transcription; ADR-0101: for every account): Connect streams both channels
 * to Deepgram (core/stt/cloudStt.ts); the on-device engine is still loaded as the page opens, but stays idle
 * as the per-channel fallback, without Accurate, the end-of-turn model or echo cancelling of its own (the
 * audio worker cleans the microphone before anything leaves). Presses and auto-answer use the newest-by-time
 * rules (core/answer/newestQuestion.ts), and a press first waits (≤ 300 ms) until "Them" is transcribed up
 * to it. Every other account keeps the on-device engine and today's rules.
 *
 * The session's hotwords are given to the engine when it is created, as the page opens: before
 * Connect, and without the ~2 s recognizer rebuild a later setHotwords() would cost. With "save
 * transcript" on, final lines are saved as they arrive (core/transcript/saver.ts; never echo
 * lines); with it off, they stay in memory and are discarded at End. Transcript text is never
 * logged.
 */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { cleanPersonName } from '@kite/shared';
import {
  CallCaptureError,
  startCallCapture,
  type CallCapture,
  type CallCaptureOptions,
  type ChannelLevels,
} from '@/core/audio/capture';
import { warmSession } from '@/core/answer/warm';
import { ensureCompassDigest } from '@/core/compass/digest';
import { pinInstructions } from '@/core/answer/instructionsPin';
import { markSessionActive, updateSession } from '@/core/storage/sessions';
import type { Session, StoredCall, StoredDocument, StoredUtterance } from '@/core/storage/types';
import { clearTranscript, listUtterances, saveUtterance } from '@/core/storage/utterances';
import { flushAccountSync } from '@/core/sync/client';
import { notesFailureText, type UnavailableReason } from '@/core/answer/unavailable';
import type { NotesLine } from '@/core/notes/generate';
import {
  announceAfterCall,
  handOffCall,
  handOffLines,
  markCallLiveHere,
  notesUnavailableOf,
  waitForNotes,
} from '@/core/live/afterCall';
import { thisDeviceId } from '@/core/live/deviceId';
import { saveCall, updateCall, watchCall } from '@/core/storage/calls';
import { SttHealthMonitor, type SttHealthStatus } from '@/core/stt/health';
import { createSttEngine, type SttEngine } from '@/core/stt/sttEngine';
import { SpeakerLabels, ThemSplitter } from '@/core/transcript/voices';
import { speakerLabelsOn } from '@/core/storage/speakerLabelsPrefs';
import { createCloudStt, type CloudStt } from '@/core/stt/cloudStt';
import { createTokenKeeper } from '@/core/stt/tokenKeeper';
import { takeEarlyAudio, type EarlyAudioStart, type EarlyAudioTaker } from '@/core/live/earlyAudio';
import { LevelSmoother, rms, rmsToLevel } from '@/core/audio/levels';
import { withNameKeyterm } from '@/core/stt/sessionHotwords';
import { findNameOffer, theirLabel, theirName, withTheirName } from '@/core/transcript/theirName';
import type { CloudEvent, LabelWord } from '@/core/stt/deepgram';
import type { ChannelEngine } from '@/core/stt/failover';
import { mayRestart, soundCountsForWatchdog, TranscriptWatchdog } from '@/core/stt/watchdog';
import { accurateWanted, getTranscriptionMode } from '@/core/storage/transcriptionPrefs';
import { takeCallLock } from '@/core/live/callLock';
import {
  announceCallMoved,
  endLiveLock,
  keepLiveLock,
  startLiveLock,
  takeTakeOver,
  type LiveLockKeeper,
} from '@/core/live/liveLock';
import { liveSessions } from '@/core/live/liveSessions';
import { hygieneState, type HygieneState } from '@/core/live/hygiene';
import { getMicDevice, setMicDevice } from '@/core/storage/overlayPrefs';
import { createPunctuator, punctuateLine } from '@/core/punctuation/punctuator';
import { createTurnDetector } from '@/core/turn/turnDetector';
import { createYouAudio, rewriteAfterCall, type AfterCallLine } from '@/core/transcript/afterCall';
import { refineLine } from '@/core/transcript/refine';
import { createRefineQueue, type RefineJob } from '@/core/transcript/refineQueue';
import type { BacklogInfo } from '@/core/stt/protocol';
import { callTimings, CHECKPOINT_MS, followTraceSwitch } from '@/core/live/callTimings';
import { looksNonEnglish } from '@/core/stt/language';
import { displayTerms } from '@/core/transcript/display';
import { isSound } from '@/core/audio/silence';
import { ChannelSilence, type CallChannel } from '@/core/audio/channelSilence';
import {
  AudibleTimeline,
  THEM_SPEECH_MIN_MS,
  MIC_SOUND_LEVEL,
  THEM_AUDIBLE_LEVEL,
  THEM_AUDIBLE_WINDOW_MS,
  type ChannelHearing,
} from '@/core/audio/audible';
import {
  defaultMicKey,
  defaultOutputKey,
  listMicrophones,
  watchDeviceChanges,
} from '@/core/audio/deviceWatch';
import { callNoticeFor, TRANSCRIPTION_STOPPED_TEXT, type CallNotice } from '@/core/live/callNotice';
import { CallWatch, callLoss, type CallLoss } from '@/core/live/callWatch';
import { SilentChannelNotice } from './ThemSilentNotice';
import { PrivateOffWarning, usePrivateOffWhileRecording } from './PrivateOffWarning';
import { endCall } from '@/core/transcript/endCall';
import {
  reportCallStart,
  reportLiveElsewhere,
  takeCallStart,
  watchCallStart,
} from '@/core/live/callStart';
import { CALL_MOVED_TEXT } from '@/features/home/CallMovedNotice';
import { TakeOverDialog } from './TakeOver';
import { announceRecordingSaved, takeRecordConsent } from '@/core/recording/handoff';
import { turnPrivateOn } from '@/features/privacy/usePrivate';
import { useAccountName } from '@/features/shell/AccountName';
import { BackgroundCallStatus, type BackgroundCallState } from './BackgroundCallStatus';
import { startTranscriptSaver, type TranscriptSaver } from '@/core/transcript/saver';
import { createTranscript, type Speaker } from '@/core/transcript/transcript';
import { SESSION_TYPE_LABELS, sessionSummary } from '@/features/session-setup/labels';
import { getPlatform, type OtherSideSource } from '@/platform';
import { Button } from '@/ui/Button';
import { AudioMeter } from './AudioMeter';
import { RenameOffer } from './RenameOffer';
import { LiveAnswers, type AnswerThisBridge } from './LiveAnswers';
import { useCallRecording } from './useCallRecording';
import { LiveCallLayout, type LiveCallStatus } from './LiveCallLayout';
import { BrowserCallLayout } from './BrowserCallLayout';
import { openOverlay, startsCallsInOverlay, type OverlayAtStart } from './openOverlay';
import { ConnectPanel, type CallInfo, type ConnectionState, type ModelState } from './ConnectPanel';
import { useMicPreview } from './useMicPreview';
import { SavedTranscript } from './SavedTranscript';
import { TranscriptStrip } from './TranscriptStrip';
import { groupWords, type TranscriptGroup } from '@/core/transcript/group';
import { useCallDictation } from './useCallDictation';

/**
 * How often a running call refreshes the session's lastActiveAt, in ms. Well under the 12-hour
 * limit after which the dashboard shows a "live" session as ended (core/storage/sessions.ts).
 */
const ACTIVE_REFRESH_MS = 60_000;

/**
 * v1.4 (ADR-0065): an early end-of-turn judgment (at the pause) is used for a final line whose end of
 * speech is within this many ms of the pause's.
 */
const EARLY_TURN_SLACK_MS = 300;

/** How long the echo note stays after the latest hidden echo line, in ms. */
const ECHO_NOTE_MS = 60_000;

/** How long the "Transcription restarted" note stays after a watchdog restart, in ms. */
const RESTART_NOTE_MS = 8_000;

/** How "Them" is described in the live view header. */
const THEM_SOURCE_LABEL: Record<OtherSideSource, string> = {
  'system-loopback': "your computer's sound",
  'tab-audio': 'the shared tab',
  'screen-audio': 'the shared screen',
};

/** Props for LivePage. */
export interface LivePageProps {
  /** The session, loaded from this computer by LiveSession. */
  session: Session;
  /** The session's documents (for the warm-up on Connect, and for answers). */
  documents: readonly StoredDocument[];
  /** The approved lessons for this session type (Day 5 Stage 7), for warm-ups and answers. */
  lessons: readonly string[];
  /**
   * The session's hotwords in the engine's text format ("PHRASE :score" per line; '' = none),
   * from buildHotwords() in core/stt/sessionHotwords.ts.
   */
  hotwords: string;
  /** How many hotwords that is (shown as "Listening for N key terms"). */
  hotwordCount: number;
  /** Transcript lines saved by earlier calls of this session (oldest first). */
  savedLines: readonly StoredUtterance[];
  /** ADR-0076: this account uses cloud transcription (Deepgram) with the on-device engine as fallback. */
  cloudStt?: boolean;
  /** ADR-0076: the session's keyterms for Deepgram (buildKeyterms() in core/stt/sessionHotwords.ts). */
  keyterms?: readonly string[];
}

/**
 * No-op subscription for useSyncExternalStore: the platform kind never changes while the page
 * is open.
 *
 * @returns An unsubscribe function that does nothing.
 */
const subscribeNever = () => () => {};

/**
 * A message for a model that failed to load, from the engine's error code.
 *
 * @param error What engine.ready rejected with.
 * @returns Text for the user.
 */
function modelErrorMessage(error: unknown): string {
  const code = (error as { code?: string }).code;
  switch (code) {
    case 'download-network':
    case 'download-timeout':
      return 'Paramount AI couldn’t download the speech model. Check your internet connection, then try again.';
    case 'download-checksum':
      return 'The speech model download was damaged or changed. Try again.';
    case 'download-quota':
      return error instanceof Error ? error.message : 'Not enough disk space for the speech model.';
    case 'download-aborted':
      return 'The speech model download was stopped. Try again.';
    default:
      return 'The speech engine failed to start. Reload the page and try again.';
  }
}

/**
 * The message shown when a channel stops during a call.
 *
 * @param speaker  Which channel ended.
 * @param platform Desktop app or browser.
 * @returns Text for the user.
 */
function channelEndedMessage(speaker: Speaker, platform: 'desktop' | 'browser'): string {
  if (speaker === 'you')
    return 'The microphone stopped (unplugged or taken by another app). Reconnect to continue.';
  return platform === 'browser'
    ? 'Sharing stopped, so Paramount AI can’t hear the meeting. Reconnect and share the meeting tab again.'
    : 'Paramount AI stopped hearing your computer’s sound. Reconnect to continue.';
}

/** Why a second call cannot start (shown on the Connect card, or sent to the desktop's card). */
const LOCKED_OUT_TEXT = 'A call is already running in another Paramount AI window. End it first.';

/** ADR-0098: why a start was refused by the server (another device of the account runs the session). */
const LIVE_ELSEWHERE_TEXT = 'This session is live on another device.';

/** Batch C (P1-1): a Flux turn event of the other side. */
type CloudTurnEvent = Extract<CloudEvent, { type: 'turn' }>['event'];

/** ADR-0076: no keyterms (one shared empty list, so hook dependencies stay stable). */
const NO_KEYTERMS: readonly string[] = [];

/**
 * ADR-0076: the language cloud transcription listens for: English sessions get Flux and Nova-3 in English;
 * any other language gets Nova-3 multilingual on both channels.
 *
 * @param code The session's language code (ANSWER_LANGUAGES).
 * @returns 'en' or 'multi'.
 * Called from: LivePage connect()
 */
function liveSessionLanguage(code: string): 'en' | 'multi' {
  return code === 'en' || code.startsWith('en-') ? 'en' : 'multi';
}

/**
 * ADR-0160: before the call's capture is tried once more when it failed while the Connect card's early capture held
 * the same sound and microphone (which is stopped first), ms.
 */
const CAPTURE_RETRY_MS = 300;

/** ADR-0076 (timing trace): a channel quiet this long before sound counts as a new speech onset, ms. */
const ONSET_QUIET_MS = 500;

/** ADR-0077: the longest the Drive upload waits for the after-call rewrite of the user's lines, ms. */
const DRIVE_HOLD_MS = 3 * 60_000;

/** ADR-0077: the longest a launcher call's window stays open for the call's notes after End, ms. */
const NOTES_WAIT_MS = 90_000;

/**
 * ADR-0076 (timing trace): how many words the speech an answer asked had by the end of the call: the words
 * of the stretches of its lines that had started by the time the asked speech ended.
 *
 * @param lines   The call's final lines (echoes included; only "Them" is read).
 * @param lineIds The asked lines' ids (as they are now).
 * @param span    The asked speech's span.
 * @returns The word count.
 * Called from: LivePage end()
 */
function finalWordsOf(
  lines: readonly {
    id: string;
    speaker: string;
    text: string;
    tStart: number;
    tEnd: number;
    segments?: { text: string; tStart: number }[];
  }[],
  lineIds: readonly string[],
  span: { start: number; end: number },
): number {
  let words = 0;
  for (const line of lines) {
    if (line.speaker !== 'them' || !lineIds.includes(line.id)) continue;
    const segments = line.segments ?? [{ text: line.text, tStart: line.tStart }];
    for (const segment of segments) {
      if (segment.tStart >= span.start - 100 && segment.tStart <= span.end) {
        words += segment.text.trim().split(/\s+/).filter(Boolean).length;
      }
    }
  }
  return words;
}

/**
 * The live session screen: the Connect view first, then the live transcript of both channels.
 * It owns the speech-to-text engine and the call capture for the session.
 *
 * @param props See LivePageProps.
 * @returns The Connect view or the live view.
 * Rendered by: app/(app)/live/[id]/page.tsx
 */
export function LivePage({
  session,
  documents,
  lessons,
  hotwords,
  hotwordCount,
  savedLines,
  cloudStt = false,
  keyterms = NO_KEYTERMS,
}: LivePageProps) {
  // The session's own spellings for the transcript (sentence case, Day 6 Stage 4d), kept
  // stable so the memoised transcript strip does not re-render on every update.
  const terms = useMemo(() => displayTerms(session), [session]);
  // v1.1.0: the terms as the user wrote them, for the accurate pass (keyTermFix.ts).
  const plainTerms = useMemo(
    () => terms.filter((term): term is string => typeof term === 'string'),
    [terms],
  );
  // Display only (instructions and messages); behaviour differences live in src/platform.
  // The server snapshot is 'browser'; the desktop app switches after hydration.
  const platform = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().kind,
    () => 'browser' as const,
  );
  // ADR-0055: a desktop app with the home panel starts calls from its Connect card;
  // this page then runs the call in the background. The server snapshot is false, like the platform's.
  const panelApp = useSyncExternalStore(
    subscribeNever,
    () => getPlatform().hasHomePanel(),
    () => false,
  );
  // v1.3.2: the user's own turns show the account's display name.
  const accountName = useAccountName();
  const launcherCall = platform === 'desktop' && panelApp;
  const [transcript] = useState(() => createTranscript());
  // What the strip shows: "You" lines that arrive while "Them" speaks are held back briefly, so
  // an echo does not flash up before it is recognised (transcript.ts). Answers (Day 4) use
  // transcript.lines()/window(), which are never held.
  const lines = useSyncExternalStore(
    transcript.subscribe,
    transcript.displayLines,
    transcript.displayLines,
  );

  const [view, setView] = useState<'connect' | 'live'>('connect');
  const [model, setModel] = useState<ModelState>({
    status: 'loading',
    progress: null,
    error: null,
  });
  const [modelAttempt, setModelAttempt] = useState(0);
  const [connection, setConnection] = useState<ConnectionState>('idle');
  // Item 8 (ADR-0038): talking to Kite during the call uses the "You" channel; words dictated to
  // Kite are routed away from the transcript in the engine callbacks below (route is stable).
  // ADR-0101: voice questions use the microphone's Flux voice stream when it is open (fast end-of-speech
  // signals); a "You" line still being heard at a key press stays in the transcript as a normal line.
  const cloudVoiceRef = useRef<CloudStt | null>(null);
  const keepOpenYouLine = useCallback((): number => {
    const open = transcript.lines().findLast((line) => line.speaker === 'you' && !line.final);
    if (!open || open.text.trim() === '') return 0;
    transcript.addFinal({ speaker: 'you', text: open.text, tStart: open.tStart, tEnd: open.tEnd });
    return open.text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  }, [transcript]);
  const { dictation, route: dictationRoute } = useCallDictation({
    available: connection === 'connected',
    voiceReady: () => cloudVoiceRef.current?.voiceReady() === true,
    keepOpenYouLine,
  });
  // v1.0.2: the transcript's "Answer this" buttons use the answers panel's guarded ask, and show
  // which questions were answered; the panel hands both over once it is mounted.
  const [answerBridge, setAnswerBridge] = useState<AnswerThisBridge | null>(null);
  // v1.0.4: the layouts' full-width band the answers panel renders the call's top bar into.
  const [topBarSlot, setTopBarSlot] = useState<HTMLDivElement | null>(null);
  // ADR-0166: where the Compass card goes (beside the transcript).
  const [compassSlot, setCompassSlot] = useState<HTMLDivElement | null>(null);
  const [levels, setLevels] = useState<ChannelLevels>({ you: 0, them: 0 });
  // Day 6 Stage 4e: when "Them" last had sound (or the call connected), and whether it has been
  // silent for 20 s (then a notice suggests checking the shared tab or app).
  // Day 6: the desktop app never asks to restart for an update while a call is connected.
  useEffect(() => {
    const platformApi = getPlatform();
    platformApi.setCallActive(connection === 'connected');
    return () => platformApi.setCallActive(false);
  }, [connection]);
  const themSoundAt = useRef(0);
  // 1.5.1 (ADR-0069): a channel that hears nothing for 15 s while the other one talks (channelSilence.ts).
  const silence = useRef<ChannelSilence | null>(null);
  // ADR-0144: when each channel's meter had sound (the last three minutes), for the press rules: the other side's
  // words count only with sound around them, and a press right after the user spoke waits for the words. Kept
  // across reconnects (a reconnect must not make earlier real words look silent); old stretches age out.
  // ADR-0153: the other side's readings averaged over THEM_AUDIBLE_WINDOW_MS against a real threshold.
  const themAudible = useRef(new AudibleTimeline(THEM_AUDIBLE_LEVEL, THEM_AUDIBLE_WINDOW_MS));
  const micHeard = useRef(new AudibleTimeline(MIC_SOUND_LEVEL));
  const hearing = useMemo<ChannelHearing>(
    () => ({
      themAudible: (from, to) => themAudible.current.during(from, to),
      micSoundAt: () => micHeard.current.lastSoundAt(),
      // ADR-0146: the other side's newest sentence-long sound on the same timeline.
      themSpeechAt: () => themAudible.current.lastLongSoundAt(THEM_SPEECH_MIN_MS),
    }),
    [],
  );
  const [silentChannel, setSilentChannel] = useState<CallChannel | null>(null);
  useEffect(() => {
    if (connection !== 'connected') {
      setSilentChannel(null);
      return;
    }
    const timer = setInterval(
      () => setSilentChannel(silence.current?.silent(Date.now()) ?? null),
      1_000,
    );
    return () => clearInterval(timer);
  }, [connection]);
  // v1.1.0 (ADR-0044): the last sign of a real call, and what follows from it. A ref so meter ticks
  // can update it without rendering; the once-a-second timer below turns it into a state.
  const lastActivityAt = useRef(0);
  const [hygiene, setHygiene] = useState<HygieneState>('ok');
  // v1.1.0: releases the one-call-at-a-time lock (core/live/callLock.ts).
  const releaseLock = useRef<(() => void) | null>(null);
  const [lockedOut, setLockedOut] = useState(false);
  // ADR-0098: the server's live lock for this session: the running call's heartbeat, a start refused because
  // another device runs the session (Take over offered), the confirmed take-over for the next Connect, and
  // whether the last call ended because another device took it over.
  const lockKeeper = useRef<LiveLockKeeper | null>(null);
  const [liveElsewhere, setLiveElsewhere] = useState(false);
  const [askingTakeOver, setAskingTakeOver] = useState(false);
  const takeOverChosen = useRef(false);
  const [movedAway, setMovedAway] = useState(false);
  // The latest end(), for the heartbeat's "moved" (it is made once per call, end() changes each render).
  const endRef = useRef<(() => Promise<void>) | null>(null);
  // v1.1.0 (ADR-0044): whether the accurate engine should run now. A ref, because the speech engine's
  // callbacks read it for each line; on Auto it follows the power source during the call.
  const accurateOn = useRef(false);
  // v1.4 (ADR-0066): the user's line audio, kept for the rewrite after the call (never stored).
  const youAudio = useRef(createYouAudio());
  // False once the page closes: the rewrite after a call stops there (the rest keep their words).
  const pageOpen = useRef(true);
  useEffect(() => {
    pageOpen.current = true;
    return () => {
      pageOpen.current = false;
    };
  }, []);
  // v1.1.0 (ADR-0044): marks and capitals for the live engine's lines, offline, in a worker of its own.
  const [punctuator] = useState(() => createPunctuator());
  useEffect(() => () => punctuator.dispose(), [punctuator]);
  // v1.4 (ADR-0065): the end-of-turn model, which tells auto-answer whether the other person finished.
  const [turnDetector] = useState(() => createTurnDetector());
  useEffect(() => () => turnDetector.stop(), [turnDetector]);
  // 1.5.1 (ADR-0069): the speech worker's backlog. A ref for the per-line decisions (no Accurate while
  // behind), a state for the notes ("Your lines will be filled in after the call", catching up).
  const backlogRef = useRef<BacklogInfo['state']>('ok');
  const [backlogState, setBacklogState] = useState<BacklogInfo['state']>('ok');
  // 1.5.1 (ADR-0069): which finished "Them" lines Accurate rewrites (refineQueue.ts): one at a time, at
  // most one waiting, never an old line, never while the live engine is behind.
  const [refineQueue] = useState(() =>
    createRefineQueue<RefineJob & { run: () => Promise<void>; skip: (why: string) => void }>({
      run: (job) => job.run(),
      onSkip: (job, why) => job.skip(why),
      canRun: () => backlogRef.current === 'ok',
    }),
  );
  // The judgment started at the other side's latest pause, used when its line becomes final.
  const earlyTurn = useRef<{ speechEnd: number; probability: Promise<number | null> } | null>(null);
  // The saved microphone (v1.1.0). This page only renders in the browser (LiveSession loads the
  // session from IndexedDB first), so reading local storage here cannot differ from a server render.
  const [micDeviceId, setMicDeviceId] = useState(() => getMicDevice());
  const [channelErrors, setChannelErrors] = useState<Partial<Record<Speaker, string>>>({});
  const [themSource, setThemSource] = useState<OtherSideSource | null>(null);
  // The browser split view (live-ui-split): the shared-tab stream for the preview, the answer
  // language the control strip can change, and a transcript "clear" time (lines before it are
  // hidden, later ones still show).
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [language, setLanguage] = useState(session.preferences.language);
  const [transcriptClearedAt, setTranscriptClearedAt] = useState(0);
  // ADR-0053: what Connect did with the overlay, for the answers panel (null before a call).
  const [overlayAtStart, setOverlayAtStart] = useState<OverlayAtStart | null>(null);
  const [health, setHealth] = useState<SttHealthStatus>('ok');
  // Unix ms, refreshed once a second while connected (for the echo note; render must stay pure).
  const [now, setNow] = useState(0);

  // Saved lines shown in the Connect view; refreshed after a call that saved its transcript.
  const [saved, setSaved] = useState<readonly StoredUtterance[]>(savedLines);
  const [saveFailed, setSaveFailed] = useState(false);
  // True while End waits for the last line (at most about a second); End and Reconnect wait.
  const [ending, setEnding] = useState(false);
  // When this call first connected (Unix ms); a reconnect keeps it. Answers time their lines
  // from here, and a new value starts a new conversation (core/answer/context.ts).
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null);
  // ADR-0077: the call's record id (made at the first Connect; a reconnect keeps it), and its start.
  const [callId, setCallId] = useState<string | null>(null);
  const callIdRef = useRef<string | null>(null);
  const callStartRef = useRef<number | null>(null);
  // ADR-0093: the other person's name for this call, from "Rename Them to …?" ('' none: the session's
  // contact name, else "Interviewer" or "Them"), and the name offered when they introduced themselves.
  const [callTheirName, setCallTheirName] = useState('');
  // ADR-0138: the names the user gave the other side's voices in this call (saved on the call record).
  const [voiceNames, setVoiceNames] = useState<Record<string, string>>({});
  const [nameOffer, setNameOffer] = useState<string | null>(null);
  // Names the user said Not now to in this call (never offered again), and the lines already looked at.
  const declinedNames = useRef(new Set<string>());
  const nameCheckedLines = useRef(new Set<string>());
  // ADR-0077: which engines heard this call (the record's sttEngine), and what it recorded.
  const enginesUsed = useRef(new Set<'deepgram' | 'local'>());
  const recordedKind = useRef<StoredCall['recording']>('off');
  // ADR-0077: stops watching the last call's record (its notes line).
  const stopNotesWatch = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      // ADR-0077: a call left running when this page goes is ended by the after-call runner once no
      // call is live on this device.
      if (callIdRef.current) markCallLiveHere(callIdRef.current, false);
      stopNotesWatch.current?.();
      // ADR-0098: no heartbeat after the page goes; the lock expires 90 s later if End never ran.
      lockKeeper.current?.stop();
    },
    [],
  );
  // The notes written after the last call (Day 5).
  const [notesStatus, setNotesStatus] = useState<'idle' | 'writing' | 'saved' | 'failed'>('idle');
  // Why the notes failed when Claude was unavailable (usage limit or overload), else null.
  const [notesUnavailable, setNotesUnavailable] = useState<UnavailableReason | null>(null);
  // ADR-0055: the background window's status, and why a start failed (a fixed sentence).
  const [launcherState, setLauncherState] = useState<BackgroundCallState>('waiting');
  const [launcherProblem, setLauncherProblem] = useState<string | null>(null);

  /**
   * A call from the Connect card could not start: tells the card and shows it here.
   *
   * @param message What to tell the person (the app's own sentence).
   */
  const failLauncherCall = useCallback(
    (message: string) => {
      setLauncherState('failed');
      setLauncherProblem(message);
      reportCallStart(session.id, 'failed', message);
    },
    [session.id],
  );

  const engineRef = useRef<SttEngine | null>(null);
  // ADR-0151 (call stays alive): what the speech engine reads that may change during a call. LiveSession hands
  // this page a new session object when the documents summary arrives, and new key terms or hotwords when a
  // document or a key term changes. Before ADR-0151 each of those rebuilt the engine, and the rebuild's
  // clean-up stopped the call's capture and its Deepgram sockets while the screen still said "connected"
  // (start-of-session investigation, 1 Dec 2026: 6 of 6 browser calls). The engine now reads them here, so a
  // change never rebuilds it and never touches the call.
  const hotwordsRef = useRef(hotwords);
  const plainTermsRef = useRef(plainTerms);
  useEffect(() => {
    hotwordsRef.current = hotwords;
    plainTermsRef.current = plainTerms;
  }, [hotwords, plainTerms]);
  // ADR-0151: the hotwords the current on-device engine was built with (null before the first one). New
  // hotwords during a call go to the same engine (setHotwords), so the fallback hears the latest key terms.
  const engineHotwordsRef = useRef<string | null>(null);
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || engineHotwordsRef.current === null || engineHotwordsRef.current === hotwords) {
      return;
    }
    engineHotwordsRef.current = hotwords;
    // The engine rebuilds its recognizer in its own worker; a failure keeps the earlier hotwords.
    void engine.setHotwords(hotwords).catch(() => undefined);
  }, [hotwords]);
  // ADR-0164: a session with Compass gets its documents' digest written before the call (once per set of documents;
  // never throws, not awaited). A session without Compass sends nothing.
  const compassSession = useRef(session);
  useEffect(() => {
    const opened = compassSession.current;
    if (opened.compass?.enabled && platform === 'desktop') void ensureCompassDigest(opened);
  }, [platform]);
  // ADR-0076: the call's cloud transcription (accounts with cloud transcription only), or null.
  const cloudRef = useRef<CloudStt | null>(null);
  // ADR-0160: the Deepgram token kept ready while the Connect card is open, and the Connect card's early audio
  // while a call takes it over.
  const [tokenKeeper] = useState(() => createTokenKeeper());
  const earlyRef = useRef<EarlyAudioTaker | null>(null);
  useEffect(() => {
    if (!cloudStt || view !== 'connect' || connection !== 'idle') return;
    tokenKeeper.start();
    return () => tokenKeeper.stop();
  }, [cloudStt, view, connection, tokenKeeper]);
  // ADR-0160: a cloud call may run before the on-device model is loaded; until then the stuck-engine watchdog must
  // not count its sound (a restart would load a second model).
  const modelReadyRef = useRef(false);
  useEffect(() => {
    modelReadyRef.current = model.status === 'ready';
  }, [model.status]);
  // ADR-0138: this call's speaker labels, the splitter of the other side's turns, and the labeller socket's
  // number (Deepgram's speaker numbers restart with each one). Null when the user turned labels off.
  const speakerLabelsRef = useRef<SpeakerLabels | null>(null);
  const themSplitterRef = useRef<ThemSplitter | null>(null);
  const labelSocketRef = useRef(0);
  // ADR-0076: which channels use the on-device engine instead of Deepgram (for the notice and the watchdog).
  const [localChannels, setLocalChannels] = useState<readonly Speaker[]>([]);
  // Batch C (P1-1): the other side's Flux turn events, for the speculative answer's hold (useLiveAnswers).
  const [themTurns] = useState(() => {
    const listeners = new Set<(event: CloudTurnEvent) => void>();
    return {
      emit: (event: CloudTurnEvent) => {
        for (const listener of [...listeners]) listener(event);
      },
      subscribe: (listener: (event: CloudTurnEvent) => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
  });
  // Batch C (P1-3): the session's keyterms changed during the call (LiveSession.tsx watches the session and
  // its documents): Deepgram's Flux socket gets them at once, without reconnecting.
  // ADR-0093: a name accepted during the call goes first in the call's keyterms.
  const liveKeyterms = useMemo(
    () => (callTheirName ? withNameKeyterm(keyterms, callTheirName) : keyterms),
    [keyterms, callTheirName],
  );
  useEffect(() => {
    cloudRef.current?.setKeyterms(liveKeyterms);
  }, [liveKeyterms]);
  // ADR-0076 (timing trace): when each channel last had sound, for speech onsets.
  const lastSoundAt = useRef<Record<Speaker, number>>({ you: 0, them: 0 });
  const captureRef = useRef<CallCapture | null>(null);
  const saverRef = useRef<TranscriptSaver | null>(null);
  // Desktop 1.5.0 (ADR-0068): the meeting recording, from the call's own streams.
  const recording = useCallRecording({
    sessionId: session.id,
    // ADR-0077: the recording's meeting is the call (read when a part starts).
    callId: () => callIdRef.current,
    onPartStarted: (kind) => {
      // A screen part makes the call a screen recording; sound only never downgrades it.
      const next = kind === 'screen' || recordedKind.current === 'screen' ? 'screen' : 'audio';
      recordedKind.current = next;
      if (callIdRef.current)
        void updateCall(callIdRef.current, { recording: next }).catch(() => false);
    },
    saveTranscript: session.saveTranscript,
    connected: connection === 'connected',
    // Batch C (P1-6): speech is transcribed on this computer and needs the room: a cloud call's channel on
    // the on-device fallback, or the on-device engine falling behind. The screen's frame rate gives way.
    underLoad: () =>
      backlogRef.current !== 'ok' ||
      (cloudRef.current !== null &&
        (cloudRef.current.engineOf('them') === 'local' ||
          cloudRef.current.engineOf('you') === 'local')),
    streams: () => {
      const capture = captureRef.current;
      return capture ? { you: capture.micStream(), them: capture.otherSideStream() } : null;
    },
  });
  // For callbacks made once (changeMic): the latest recording controls.
  const recordingRef = useRef(recording);
  useEffect(() => {
    recordingRef.current = recording;
  });
  const monitor = useRef(new SttHealthMonitor());
  // Day 6 Stage 4: watches for a stuck engine (audio in, no transcript out) and a flag so a
  // restart cannot overlap with itself. restartedAt drives the "Transcription restarted" note.
  const watchdog = useRef(new TranscriptWatchdog());
  const restartingRef = useRef(false);
  const [restartedAt, setRestartedAt] = useState<number | null>(null);
  // ADR-0151 (safety net): watches that a "connected" call is really transcribed (core/live/callWatch.ts), and
  // whether it stopped and could not recover by itself ("Transcription stopped — Reconnect").
  const callWatch = useRef(new CallWatch());
  const [transcriptionStopped, setTranscriptionStopped] = useState(false);
  // The Connect card's microphone meter (ADR-0053): only while the card is idle, so it never holds
  // the microphone during a call.
  const micPreview = useMicPreview({
    deviceId: micDeviceId,
    // Never in the background window: its card is in the small window, and the meter would hold the
    // microphone for nothing.
    enabled: !launcherCall && view === 'connect' && connection === 'idle' && !ending,
  });

  /**
   * 1.5.1 (ADR-0069): records the speech worker's backlog (from its 'backlog' and 'stats' messages).
   *
   * @param info The worker's numbers.
   */
  const noteBacklog = useCallback((info: BacklogInfo) => {
    backlogRef.current = info.state;
    setBacklogState(info.state);
    callTimings.noteBacklog(info);
  }, []);

  // Builds the speech engine with the standard callbacks. The initial effect and a watchdog
  // restart share this, so a restarted engine behaves exactly like the first one. isActive() lets
  // a replaced or torn-down engine's late messages be ignored (dev double-mount; restart).
  const makeEngine = useCallback(
    (isActive: () => boolean): SttEngine => {
      // Accurate transcription (v1.0.1, ADR-0034; Auto since v1.1.0, ADR-0044): only in a desktop app
      // that has the engine, and not when it is set to Off. Otherwise no audio leaves the speech
      // worker. Each line then asks whether it should run now, because Auto follows the power source.
      // ADR-0076: with cloud transcription the on-device engine is only the fallback: no Accurate, no
      // end-of-turn model, and no echo canceller of its own (the audio worker already cleaned "You").
      const accurate =
        !cloudStt && getTranscriptionMode() !== 'off' ? getPlatform().accurate : null;
      punctuator.warm();
      if (!cloudStt) turnDetector.warm();
      // ADR-0151: the latest hotwords, read when the engine is made (later changes go through setHotwords).
      const engineHotwords = hotwordsRef.current;
      engineHotwordsRef.current = engineHotwords;
      return createSttEngine({
        hotwords: engineHotwords,
        keepAudio: accurate !== null,
        turnAudio: !cloudStt,
        // 1.5.2 (ADR-0070): the other side's voice is removed from the microphone before decoding.
        echoCancel: !cloudStt,
        onProgress: (progress) => {
          if (isActive()) setModel((current) => ({ ...current, progress }));
        },
        onPartial: ({ channel, text, tStart, tEnd }) => {
          if (!isActive()) return;
          // ADR-0082: words prove the channel hears sound (never a false "can't hear" warning).
          if (text.trim()) silence.current?.heard(channel, Date.now());
          // ADR-0095: Voice mode pauses while the other person speaks.
          if (channel === 'them' && text.trim()) dictationRoute.them(text, tStart, tEnd);
          if (channel === 'you' && dictationRoute.partial(text, tEnd)) {
            // Words for Kite, not the call: clear any grey "You" line and show nothing.
            transcript.addPartial(channel, '', null);
            watchdog.current.noteProgress(performance.now());
            return;
          }
          // ADR-0076 (one clock): in a cloud call the fallback's grey lines carry their capture time too.
          transcript.addPartial(channel, text, tStart, cloudStt ? tEnd : undefined);
          if (text !== '') callTimings.notePartial(channel);
          // 1.5.2 (ADR-0070): words that settle after a pause get their punctuated reading too.
          const settling = transcript
            .lines()
            .findLast((line) => line.speaker === channel && !line.final);
          if (channel === 'them' && settling?.pause && text !== '') {
            void punctuator.punctuate(text).then((marked) => {
              if (marked !== null && isActive())
                transcript.setPunctuated(settling.id, text, marked);
            });
          }
          watchdog.current.noteProgress(performance.now());
        },
        onPause: ({ channel, speechEnd, recent }) => {
          if (!isActive() || channel !== 'them') return;
          const probability = turnDetector.judge(recent);
          earlyTurn.current = { speechEnd, probability };
          // 1.5.2 (ADR-0070): the grey line carries the pause and its judgment, so auto-answer can answer a
          // finished question before its line is final (autoAnswer.ts finishedAtPause).
          transcript.notePause('them', speechEnd);
          void probability.then((value) => {
            if (isActive()) transcript.setPauseTurn('them', speechEnd, value);
          });
          // 1.5.2: and the punctuation model's reading of those words (about 25 ms), so the question rules
          // see the "?" of a question asked mid-line before the line is final.
          const grey = transcript
            .lines()
            .findLast((line) => line.speaker === 'them' && !line.final);
          if (grey) {
            const words = grey.text;
            void punctuator.punctuate(words).then((marked) => {
              if (marked !== null && isActive()) transcript.setPunctuated(grey.id, words, marked);
            });
          }
        },
        onResume: ({ channel }) => {
          // 1.5.2 (ADR-0070): the other person went on: their grey line is no longer paused.
          if (isActive() && channel === 'them') transcript.clearPause('them');
        },
        onFinal: ({ channel, text, tStart, tEnd, audio, confidence, recent, speechEnd }) => {
          if (!isActive()) return;
          if (text.trim()) silence.current?.heard(channel, Date.now());
          if (channel === 'them' && text.trim()) dictationRoute.them(text, tStart, tEnd);
          if (channel === 'you' && dictationRoute.final(text, tEnd)) {
            // A question dictated to Kite: never a transcript line, never saved or sent later.
            transcript.addPartial(channel, '', null);
            watchdog.current.noteProgress(performance.now());
            return;
          }
          // v1.4 (ADR-0062): speech in another language reads "[non-English speech]" and is never a
          // question; nothing else is done with its made-up English words.
          const nonEnglish = looksNonEnglish({ text, ...(confidence ? { confidence } : {}) });
          const line = transcript.addFinal({
            speaker: channel,
            text,
            tStart,
            tEnd,
            ...(nonEnglish ? { nonEnglish: true } : {}),
          });
          watchdog.current.noteProgress(performance.now());
          callTimings.noteFinal({ id: line.id, speaker: channel, tStart, tEnd, engine: 'local' });
          if (nonEnglish) return;
          // v1.4 (ADR-0065): did the other person finish, or only pause? Auto-answer waits for this.
          if (channel === 'them' && recent && recent.length > 0) {
            transcript.setTurnEnd(line.id, 'pending');
            // The judgment of this pause is usually under way already (onPause): use it.
            const early = earlyTurn.current;
            const judged =
              early && Math.abs(early.speechEnd - speechEnd) <= EARLY_TURN_SLACK_MS
                ? early.probability
                : turnDetector.judge(recent);
            void judged.then((probability) => {
              transcript.setTurnEnd(line.id, probability);
            });
          }
          // The second pass replaces the words a moment later; the live line is the fallback. The
          // accurate engine writes its own marks; the live engine's lines get theirs from the
          // punctuation pass, as do lines the accurate engine could not do. v1.4: the line is marked
          // as being rewritten meanwhile, so auto-answer can wait a moment for the better words.
          // ADR-0066: during the call only the other person's lines (they make the questions, and the
          // engine's CPU is better left to the live engine); the user's after the call.
          if (accurate && channel === 'you') {
            youAudio.current.add(line.id, accurateOn.current ? (audio ?? null) : null);
          }
          if (accurate && audio && accurateOn.current && channel === 'them') {
            // 1.5.2 (ADR-0070): the question rules get the punctuation model's reading at once; the shown
            // words wait for the accurate engine's own marks (about 2 s).
            void punctuator.punctuate(text).then((marked) => {
              if (marked !== null && isActive()) transcript.setPunctuated(line.id, text, marked);
            });
            // 1.5.1 (ADR-0069): through the refine queue; the line is marked as being rewritten only
            // while its rewrite really runs, so auto-answer never waits for a queued one.
            refineQueue.push({
              lineId: line.id,
              finalAt: Date.now(),
              run: async () => {
                transcript.setRefining(line.id, true);
                const done = await refineLine(
                  accurate,
                  transcript,
                  line.id,
                  text,
                  audio,
                  // ADR-0151: the key terms as they are now (a ref: never a reason to rebuild the engine).
                  plainTermsRef.current,
                );
                transcript.setRefining(line.id, false);
                callTimings.noteRefine(line.id, done ? 'done' : 'kept');
                if (!done) void punctuateLine(punctuator, transcript, line.id, text);
              },
              skip: (why) => {
                callTimings.noteRefine(line.id, why);
                void punctuateLine(punctuator, transcript, line.id, text);
              },
            });
          } else if (
            accurate &&
            audio &&
            accurateOn.current &&
            channel === 'you' &&
            // 1.5.2 (ADR-0070): the user's line is rewritten now only when the engine is free (nothing
            // of the other side's waiting, the live engine keeping up); otherwise after the call, as before.
            refineQueue.offerIdle({
              lineId: line.id,
              finalAt: Date.now(),
              run: async () => {
                const done = await refineLine(
                  accurate,
                  transcript,
                  line.id,
                  text,
                  audio,
                  plainTermsRef.current,
                );
                callTimings.noteRefine(line.id, done ? 'done' : 'kept');
                if (!done) void punctuateLine(punctuator, transcript, line.id, text);
              },
              skip: () => void punctuateLine(punctuator, transcript, line.id, text),
            })
          ) {
            // Started: the rewrite punctuates; a failed one falls back to the punctuation pass.
          } else {
            void punctuateLine(punctuator, transcript, line.id, text);
          }
        },
        onStats: (stats) => {
          if (!isActive()) return;
          monitor.current.push(stats, performance.now());
          if (stats.backlog) noteBacklog(stats.backlog);
          // 1.5.2 (ADR-0070): whether the echo canceller runs (it fails quietly: the log shows it).
          if (stats.echoCancel) callTimings.noteEchoCancel(stats.echoCancel);
        },
        onBacklog: (info) => {
          if (isActive()) noteBacklog(info);
        },
      });
    },
    // ADR-0151: no session data here (hotwords and key terms are read through refs); everything listed is
    // made once per page, and cloudStt comes from the route.
    [transcript, dictationRoute, punctuator, turnDetector, refineQueue, noteBacklog, cloudStt],
  );
  // ADR-0151: the latest makeEngine, for the engine effect and the watchdog's restart. The engine effect reads it
  // through this ref, so only "Try again" (modelAttempt) and the page closing rebuild the engine and end the
  // call's capture and sockets; nothing about the session's data can.
  const makeEngineRef = useRef(makeEngine);
  useEffect(() => {
    makeEngineRef.current = makeEngine;
  }, [makeEngine]);

  /**
   * ADR-0076: one transcript event from Deepgram, into the transcript (with its capture times) and the
   * call timing log. Dictation to Kite is kept out, as with the on-device engine.
   *
   * @param channel Which channel.
   * @param event   The event.
   */
  const onCloudEvent = useCallback(
    (channel: Speaker, event: CloudEvent) => {
      // ADR-0138: with speaker labels on, the other side's turn is split by speaker and by pause.
      const splitter = channel === 'them' ? themSplitterRef.current : null;
      if (splitter && (event.type === 'partial' || event.type === 'final')) {
        if (event.text.trim()) {
          silence.current?.heard(channel, Date.now());
          dictationRoute.them(event.text, event.tStart, event.tEnd);
        }
        if (event.type === 'partial' && event.text === '') {
          splitter.reset();
          transcript.addPartial(channel, '', null);
          return;
        }
        if (event.words && event.words.length > 0) {
          const addLine = (
            line: { text: string; tStart: number; tEnd: number; voice: number | null },
            endOfTurn: boolean,
          ) => {
            const stored = transcript.addFinal({
              speaker: channel,
              text: line.text,
              tStart: line.tStart,
              tEnd: line.tEnd,
              ...(endOfTurn ? { endOfTurn: true } : {}),
              ...(line.voice !== null ? { voice: line.voice } : {}),
            });
            callTimings.noteFinal({
              id: stored.id,
              speaker: channel,
              tStart: line.tStart,
              tEnd: line.tEnd,
              engine: 'deepgram',
            });
          };
          if (event.type === 'partial') {
            const split = splitter.partial(event.text, event.words);
            for (const line of split.commit) addLine(line, false);
            if (split.grey) {
              transcript.addPartial(
                channel,
                split.grey.text,
                split.grey.tStart,
                split.grey.tEnd,
                split.grey.voice,
              );
            } else if (split.commit.length > 0) transcript.addPartial(channel, '', null);
            callTimings.notePartial(channel);
            return;
          }
          const lines = splitter.final(event.text, event.words);
          lines.forEach((line, index) =>
            addLine(line, event.endOfTurn && index === lines.length - 1),
          );
          return;
        }
        // No word times on this event: as before.
        splitter.reset();
      }
      // ADR-0082: words prove the channel hears sound (never a false "can't hear" warning).
      if ((event.type === 'partial' || event.type === 'final') && event.text.trim()) {
        silence.current?.heard(channel, Date.now());
        // ADR-0095: Voice mode pauses while the other person speaks (ADR-0101: real speech only).
        if (channel === 'them') dictationRoute.them(event.text, event.tStart, event.tEnd);
      }
      if (event.type === 'partial') {
        if (channel === 'you' && dictationRoute.partial(event.text, event.tEnd)) {
          transcript.addPartial(channel, '', null);
          return;
        }
        if (event.text === '') {
          transcript.addPartial(channel, '', null);
          return;
        }
        transcript.addPartial(channel, event.text, event.tStart, event.tEnd);
        callTimings.notePartial(channel);
        return;
      }
      if (event.type === 'final') {
        if (channel === 'you' && dictationRoute.final(event.text, event.tEnd)) {
          transcript.addPartial(channel, '', null);
          return;
        }
        const line = transcript.addFinal({
          speaker: channel,
          text: event.text,
          tStart: event.tStart,
          tEnd: event.tEnd,
          ...(event.endOfTurn ? { endOfTurn: true } : {}),
        });
        callTimings.noteFinal({
          id: line.id,
          speaker: channel,
          tStart: event.tStart,
          tEnd: event.tEnd,
          engine: 'deepgram',
        });
        return;
      }
      if (event.type === 'turn') {
        callTimings.noteTrace('turn', {
          channel,
          event: event.event,
          confidence: event.confidence,
          at: event.at,
        });
        // Batch C (P1-1): a held speculative answer listens for the other side's turn resuming.
        if (channel === 'them') themTurns.emit(event.event);
        return;
      }
      // ADR-0138: labels come through onLabels, never here.
      if (event.type === 'labels') return;
      callTimings.noteTrace('speech-started', { channel, at: event.at });
    },
    [transcript, dictationRoute, themTurns],
  );

  /**
   * ADR-0076: a channel changed engine (the first socket opened, a failover, or the switch back).
   *
   * @param channel Which channel.
   * @param engine  The engine it uses now.
   */
  const onCloudEngine = useCallback((channel: Speaker, engine: ChannelEngine) => {
    callTimings.noteEngine(engine);
    enginesUsed.current.add(engine === 'local' ? 'local' : 'deepgram');
    setLocalChannels((current) => {
      const others = current.filter((item) => item !== channel);
      return engine === 'local' ? [...others, channel] : others;
    });
  }, []);

  // v1.1.0 (ADR-0044): Accurate transcription follows the setting and the power source, and only uses
  // a model that is already on this computer: nothing here ever starts its download.
  useEffect(() => {
    const engine = getPlatform().accurate;
    if (!engine) return;
    let ready = false;
    let onBattery: boolean | null = null;
    const apply = () => {
      accurateOn.current = ready && accurateWanted(getTranscriptionMode(), onBattery);
    };
    let active = true;
    engine
      .status()
      .then((status) => {
        if (!active) return;
        ready = status.state === 'ready';
        apply();
      })
      .catch(() => undefined);
    const stop = getPlatform().watchBattery((next) => {
      onBattery = next;
      apply();
    });
    return () => {
      active = false;
      stop();
    };
  }, []);

  // The engine: created when the page opens (so the model downloads while the user reads the
  // instructions), re-created on "Try again", stopped when the page closes. ADR-0151: ONLY then. Its clean-up
  // ends the call's capture and sockets, so it must never run because the session's data changed (the documents
  // summary arriving a few seconds after Connect did exactly that). makeEngine is read through a ref for that
  // reason, and modelAttempt is the only dependency.
  useEffect(() => {
    monitor.current.reset();
    // False once this engine is replaced or the page closes: React mounts effects twice in
    // development, and a stopped engine's late messages (or its 'aborted' rejection) must not
    // reach the screen.
    let active = true;
    const engine = makeEngineRef.current(() => active);
    engineRef.current = engine;
    engine.ready.then(
      () => {
        if (active) setModel((current) => ({ ...current, status: 'ready', error: null }));
      },
      (error: unknown) => {
        if (active) setModel({ status: 'error', progress: null, error: modelErrorMessage(error) });
      },
    );
    return () => {
      active = false;
      saverRef.current?.stop();
      saverRef.current = null;
      captureRef.current?.stop();
      captureRef.current = null;
      // ADR-0160: the Connect card's early capture stops too.
      earlyRef.current?.done();
      earlyRef.current = null;
      // ADR-0076: the call's sockets and audio worker go with the page.
      cloudRef.current?.stop();
      cloudRef.current = null;
      // ADR-0138: the next call starts with its own labels (and reads the switch again).
      speakerLabelsRef.current = null;
      themSplitterRef.current = null;
      cloudVoiceRef.current = null;
      engine.stop();
      engineRef.current = null;
    };
  }, [modelAttempt]);

  // Day 6 Stage 4: restart a stuck engine (audio arriving, no transcript) without ending the call.
  // A fresh engine is created, the call's existing streams are moved to it (capture.reattach), and
  // the old engine is stopped. The transcript, the session and the call all stay. The log carries
  // timings only, never transcript text, to help find the Connect hang.
  const restartEngine = useCallback(async () => {
    const capture = captureRef.current;
    if (!capture || restartingRef.current) return;
    restartingRef.current = true;
    console.info('stt: transcription restarted', {
      sessionId: session.id,
      msSinceProgress: watchdog.current.msSinceProgress(performance.now()),
    });
    const old = engineRef.current;
    // The guard reads `next` only when a callback fires (after this line), so const is safe.
    const next: SttEngine = makeEngineRef.current(() => engineRef.current === next);
    engineRef.current = next;
    setRestartedAt(Date.now());
    try {
      await next.ready;
      // ADR-0076: in a cloud call the capture feeds cloud transcription, which reads the on-device engine
      // through engineRef: nothing to re-attach.
      if (!cloudRef.current) await capture.reattach(next);
      monitor.current.reset();
      watchdog.current.start(performance.now());
      old?.stop();
    } catch (error) {
      // The replacement could not load or attach: fall back to a channel-lost message, as a lost
      // capture does. The old engine is already gone, so the call cannot continue silently.
      if (engineRef.current === next) {
        setChannelErrors((current) => ({ ...current, them: modelErrorMessage(error) }));
      }
      old?.stop();
    } finally {
      restartingRef.current = false;
    }
  }, [session.id]);

  // While connected: keep the session's lastActiveAt fresh, so the dashboard shows it as live
  // (and as ended once a crash or a closed window stops the refreshes for 12 hours).
  useEffect(() => {
    if (connection !== 'connected') return;
    const timer = setInterval(() => {
      markSessionActive(session.id).catch(() => undefined);
    }, ACTIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [connection, session.id]);

  // Health, the echo note's clock and the call checks, once a second while connected.
  useEffect(() => {
    if (connection !== 'connected') return;
    const timer = setInterval(() => {
      setHealth(monitor.current.status(performance.now()));
      setNow(Date.now());
      // v1.1.0 (ADR-0044): a call left running. Once paused it stays paused until Resume.
      setHygiene((current) =>
        current === 'paused' ? 'paused' : hygieneState(lastActivityAt.current, Date.now()),
      );
      // Day 6 Stage 4: if speech has been arriving with no transcript for 8 s, restart the engine.
      // ADR-0076 (P0-4): never while the worker is behind: that is load, not a stuck engine, and a restart
      // would load a second model on a busy computer and throw away the audio it was holding.
      if (mayRestart(backlogRef.current) && watchdog.current.isStuck(performance.now())) {
        void restartEngine();
      }
    }, 1_000);
    return () => clearInterval(timer);
  }, [connection, restartEngine]);

  /** Retries loading the speech model. */
  const retryModel = () => {
    setModel({ status: 'loading', progress: null, error: null });
    setConnection('idle');
    setModelAttempt((attempt) => attempt + 1);
  };

  /**
   * ADR-0076: the call's cloud transcription (both channels to Deepgram, the on-device engine as the fallback),
   * with this call's speaker labels (ADR-0138) when the user has them on. Made at Connect, and (ADR-0151) again by
   * the safety net when the running one was lost: the capture's streams are then re-attached to it.
   *
   * @returns The new object (nothing attached yet).
   * Called from: connect(), recoverCall()
   */
  const createCallCloud = (): CloudStt => {
    // ADR-0138: speaker labels for this call (the switch in Settings → Transcription; on by default).
    if (speakerLabelsOn()) {
      speakerLabelsRef.current = new SpeakerLabels();
      themSplitterRef.current = new ThemSplitter(speakerLabelsRef.current);
      labelSocketRef.current = 0;
    }
    return createCloudStt({
      local: () => engineRef.current,
      // Flux is English only: any other language uses Nova-3 multilingual on both channels.
      language: liveSessionLanguage(session.preferences.language),
      keyterms: liveKeyterms,
      localIdle: (channel) =>
        !transcript.lines().some((line) => line.speaker === channel && !line.final),
      handlers: {
        onEvent: onCloudEvent,
        // ADR-0138: speaker labels for the other side, unless the user turned them off.
        ...(themSplitterRef.current && speakerLabelsRef.current
          ? {
              onLabels: (
                event: { words: LabelWord[]; final: boolean; from: number; to: number },
                socket: number,
              ) => {
                const labels = speakerLabelsRef.current;
                if (!labels) return;
                if (labelSocketRef.current !== 0 && socket !== labelSocketRef.current)
                  labels.newSocket();
                labelSocketRef.current = socket;
                labels.add(event.words, event.final, event.from, event.to);
              },
            }
          : {}),
        onEngine: onCloudEngine,
        onGap: (channel, from, to) => {
          transcript.noteGap(channel, from, to);
          callTimings.noteTrace('gap', { channel, ms: to - from });
        },
        onEcho: (state) => callTimings.noteEchoCancel(state),
        onTrace: (kind, fields) => callTimings.noteTrace(kind, fields),
        // ADR-0101: the microphone's Flux voice stream, for voice questions only.
        onVoiceEvent: (event) => dictationRoute.voice(event),
        // ADR-0160: the early audio is in: the Connect card stops capturing and forgets it.
        onEarlyJoined: () => earlyRef.current?.done(),
      },
      // ADR-0160: the token kept ready before Connect (a fresh one when it is too old).
      deps: { fetchToken: () => tokenKeeper.get() },
    });
  };

  /**
   * ADR-0160: the meters did not run while the Connect card captured: the early audio's own loudness goes into the
   * press rules' memory of sound (ADR-0144), so the first words count as really spoken.
   *
   * @param start What the Connect card handed over first.
   */
  const noteEarlySound = (start: EarlyAudioStart) => {
    if (start.offsetMs === null) return;
    const smoothers = { you: new LevelSmoother(), them: new LevelSmoother() };
    for (const piece of start.pieces) {
      const level = smoothers[piece.channel].update(rmsToLevel(rms(piece.samples)));
      const at = piece.endTime * 1000 + start.offsetMs;
      if (piece.channel === 'them') themAudible.current.level(level, at);
      else micHeard.current.level(level, at);
    }
  };

  /**
   * Opens both channels (stopping any earlier capture first). Runs straight from the click.
   * From the Connect card (ADR-0053) it first opens the overlay when calls start in it, while the
   * click still counts (a browser's picture-in-picture window needs it), and once both channels
   * run it shows the live view: Connect starts the call. From the live view (Reconnect) it only
   * reopens the channels.
   *
   * @param fromCard True for the Connect card's Connect and Try again.
   */
  const connect = async (fromCard: boolean) => {
    const engine = engineRef.current;
    if (!engine) return;
    // The meter's microphone is released first, so the call's capture is the only one using it.
    micPreview.stop();
    // v1.1.0 (ADR-0041): another window may already be running a call (the desktop app's side window
    // can reach this page during one). Two would compete for the microphone and the shortcuts.
    if (!releaseLock.current) {
      const release = await takeCallLock();
      if (!release) {
        setLockedOut(true);
        if (launcherCall) failLauncherCall(LOCKED_OUT_TEXT);
        return;
      }
      releaseLock.current = release;
      setLockedOut(false);
    }
    // ADR-0098: the session's live lock on the server, for this call (a reconnect sends the call's own id and
    // keeps it). Only a refusal stops the call: with no answer it starts, and its heartbeat takes the lock.
    const reconnecting = callIdRef.current !== null;
    // ADR-0160: a page opened ahead may have got a new answer language since it opened.
    if (!reconnecting) setLanguage(session.preferences.language);
    const lockCallId = callIdRef.current ?? crypto.randomUUID();
    const takingOver = takeTakeOver(session.id) || takeOverChosen.current;
    const lock = await startLiveLock(session.id, lockCallId, takingOver);
    if (lock === 'elsewhere') {
      if (reconnecting) {
        // Another device took this call over while it was reconnecting: it ends here as on a heartbeat.
        onLiveLockMoved();
        return;
      }
      // No call here: the device's own lock goes too.
      releaseLock.current?.();
      releaseLock.current = null;
      setLiveElsewhere(true);
      setMovedAway(false);
      // The session cards of this page catch up at once.
      void liveSessions().refresh();
      if (launcherCall) {
        setLauncherState('failed');
        setLauncherProblem(LIVE_ELSEWHERE_TEXT);
        reportLiveElsewhere(session.id, LIVE_ELSEWHERE_TEXT);
      }
      return;
    }
    takeOverChosen.current = false;
    setLiveElsewhere(false);
    setMovedAway(false);
    captureRef.current?.stop();
    captureRef.current = null;
    setChannelErrors({});
    setConnection('connecting');
    // ADR-0053: the overlay first, inside the click. Picture-in-picture uses the click up, and the
    // share picker still opens afterwards (Chrome 156, measured); the other order would leave the
    // overlay without a click once the picker closes. The desktop app opens its overlay window over
    // IPC, which needs no click, so one order serves both.
    // ADR-0082: Private (screen-share protection) is on at the start of every call, whatever was chosen
    // before; the person can turn it off in ⋮ for this call. ADR-0085: BEFORE the overlay opens (it was
    // turned on after the whole connect, so a call after one that ended with Private off showed the overlay
    // unprotected for its first seconds). One IPC round trip; nothing happens in a browser (it resolves at
    // once, well inside the click's activation, so picture-in-picture still opens).
    await turnPrivateOn();
    let overlay: OverlayAtStart = 'off';
    let earlyStart: EarlyAudioStart | null = null;
    if (fromCard && startsCallsInOverlay()) {
      overlay = await openOverlay(session.id).then(
        () => 'opened' as const,
        () => 'failed' as const,
      );
    }
    try {
      const chosenMic = getMicDevice();
      setMicDeviceId(chosenMic);
      // ADR-0076: a cloud call streams to Deepgram; the on-device engine is its idle fallback. One object
      // per call: a Reconnect re-attaches the same one (its sockets open again).
      if (cloudStt && !cloudRef.current) cloudRef.current = createCallCloud();
      // ADR-0101: voice questions ask this object whether the voice stream is open.
      cloudVoiceRef.current = cloudRef.current;
      const cloud = cloudRef.current;
      // ADR-0160: the audio the Connect card has captured since the click, joined in front of this capture.
      const early =
        launcherCall && fromCard && !reconnecting && cloud ? takeEarlyAudio(session.id) : null;
      earlyRef.current = early;
      earlyStart = early ? await early.first : null;
      if (early && earlyStart && cloud) {
        noteEarlySound(earlyStart);
        cloud.expectEarly();
        early.onPieces((pieces, offsetMs) => {
          for (const piece of pieces) {
            cloud.early(piece.channel, piece.samples, piece.endTime, offsetMs);
          }
        });
      } else early?.done();
      const captureOptions: CallCaptureOptions = {
        engine: cloud ?? engine,
        ...(chosenMic ? { micDeviceId: chosenMic } : {}),
        onLevels: (next) => {
          setLevels(next);
          silence.current?.levels(next, Date.now());
          // ADR-0144: the press rules' memory of sound on each channel.
          themAudible.current.level(next.them, Date.now());
          micHeard.current.level(next.you, Date.now());
          if (isSound(next.them)) {
            themSoundAt.current = Date.now();
            lastActivityAt.current = Date.now();
          }
          for (const channel of ['you', 'them'] as const) {
            // ADR-0145: the per-minute summary (seconds with sound per channel), on every call.
            callTimings.noteSound(channel, isSound(next[channel]));
            if (!isSound(next[channel])) continue;
            const now = Date.now();
            // ADR-0076 (timing trace): the first voiced moment after a quiet spell.
            if (now - lastSoundAt.current[channel] > ONSET_QUIET_MS) {
              callTimings.noteTrace('onset', { channel });
            }
            lastSoundAt.current[channel] = now;
            // ADR-0076: Deepgram's stall rule needs to know the channel has speech.
            cloudRef.current?.sound(channel);
            // ADR-0076 (P0-4): only a channel the on-device engine really decodes counts for its stuck-engine
            // watchdog: not one on Deepgram, and not "You" while the worker sets it aside.
            const onDevice = !cloudRef.current || cloudRef.current.engineOf(channel) === 'local';
            if (
              modelReadyRef.current &&
              soundCountsForWatchdog(channel, onDevice, backlogRef.current)
            ) {
              watchdog.current.noteSound(performance.now());
            }
          }
        },
        onEvent: (event) =>
          setChannelErrors((current) => ({
            ...current,
            [event.channel]: channelEndedMessage(event.channel, platform),
          })),
      };
      const capture = await startCallCapture(captureOptions).catch(async (error: unknown) => {
        if (!early || !earlyStart || !(error instanceof CallCaptureError)) throw error;
        // ADR-0160: should the two captures ever get in each other's way, the early one gives way (what it has
        // heard is already here) and this one is tried once more.
        cloud?.earlyEnd();
        early.done();
        await new Promise((resolve) => setTimeout(resolve, CAPTURE_RETRY_MS));
        return startCallCapture(captureOptions);
      });
      captureRef.current = capture;
      setThemSource(capture.themSource);
      // The shared-tab video for the browser split-view preview (no video on desktop system audio).
      setPreviewStream(capture.otherSideStream());
      themSoundAt.current = Date.now();
      silence.current = new ChannelSilence(Date.now());
      lastActivityAt.current = Date.now();
      setHygiene('ok');
      // Start the stuck-engine watchdog for this connection (Day 6 Stage 4).
      watchdog.current.start(performance.now());
      // ADR-0151: a call that connects is transcribed again; a new call gets a new safety-net watch.
      setTranscriptionStopped(false);
      if (!reconnecting) callWatch.current = new CallWatch();
      setConnection('connected');
      // A reconnect keeps the call's start and record.
      // ADR-0160: with early audio the call began when that audio did, so its first lines are in the call.
      const startedAtNow = callStartRef.current ?? earlyStart?.startedAt ?? Date.now();
      callStartRef.current = startedAtNow;
      setCallStartedAt(startedAtNow);
      if (!callIdRef.current) {
        // ADR-0077: every start of a session is its own call, with its own record. ADR-0098: its id is the
        // one the live lock was taken for.
        const id = lockCallId;
        callIdRef.current = id;
        setCallId(id);
        // ADR-0093: a new call starts with the session's name for the other person, and no offer.
        setCallTheirName('');
        setVoiceNames({});
        setNameOffer(null);
        declinedNames.current.clear();
        nameCheckedLines.current.clear();
        markCallLiveHere(id, true);
        // ADR-0098: the heartbeat keeps the session's lock while the call runs.
        lockKeeper.current?.stop();
        lockKeeper.current = keepLiveLock(session.id, id, () => onLiveLockMoved());
        enginesUsed.current = new Set(cloudStt ? ['deepgram'] : ['local']);
        recordedKind.current = 'off';
        stopNotesWatch.current?.();
        stopNotesWatch.current = null;
        setNotesStatus('idle');
        // Bookkeeping: a failure must not stop the call (the lines and answers still carry the id).
        void saveCall({
          id,
          sessionId: session.id,
          startedAt: startedAtNow,
          endedAt: null,
          durationMs: 0,
          phase: 'live',
          deviceId: thisDeviceId(),
          saveTranscript: session.saveTranscript,
          recording: 'off',
          notesState: 'writing',
          drive: { state: 'waiting' },
          updatedAt: Date.now(),
        }).catch(() => undefined);
      }
      // 1.5.1 (ADR-0069): the device-side timing log (ids and times only); a reconnect keeps the call's.
      if (!callTimings.current()) {
        callTimings.start({
          sessionId: session.id,
          startedAt: Date.now(),
          platform,
          accurate: cloudStt ? false : accurateOn.current,
          recording: 'off',
          documentChars: documents.reduce((total, document) => total + document.chars, 0),
        });
        if (!cloudStt) callTimings.noteEngine('local');
        // ADR-0160: from the Connect click to the first captured audio, and to this capture (times only).
        if (earlyStart) {
          callTimings.noteTrace('early-start', {
            captureMs:
              earlyStart.startedAt === null ? null : earlyStart.startedAt - earlyStart.clickedAt,
            connectedMs: Date.now() - earlyStart.clickedAt,
          });
        }
      }
      // Warm Claude's prompt cache again: the warm-up from when the page opened may have
      // expired (5 minutes) while the user read the instructions. If it is still warm this is
      // a cheap cache read. Not awaited; it never throws. ADR-0083: first the call pins the company
      // instructions in force (a reconnect keeps its pin), so the warm-up writes the rules block its
      // answers will read; pinInstructions() never throws either.
      void pinInstructions(startedAtNow).then(() =>
        // ADR-0099: with the call's id, as the call's answers send it.
        warmSession(session, documents, {
          lessons,
          callStartedAt: startedAtNow,
          ...(callIdRef.current ? { callId: callIdRef.current } : {}),
        }),
      );
      // The status and activity time are bookkeeping: a failure must not stop the call.
      markSessionActive(session.id).catch(() => undefined);
      // "Save transcript" on: save final lines as they arrive (one saver per call; a
      // reconnect keeps the running one).
      if (session.saveTranscript && !saverRef.current) {
        saverRef.current = startTranscriptSaver(transcript, session.id, {
          // ADR-0077: the saved lines carry the call.
          ...(callIdRef.current ? { callId: callIdRef.current } : {}),
          onError: () => setSaveFailed(true),
        });
      }
      // ADR-0053: Connect starts the call. The answers panel learns what happened to the overlay
      // (the main window steps aside when it opened).
      if (fromCard) {
        setOverlayAtStart(overlay);
        setView('live');
      }
      // ADR-0055: the Connect card in the small window learns that the call runs.
      if (launcherCall) reportCallStart(session.id, 'connected');
      // ADR-0082: recording starts only from the call bars' Rec pill. Consent ticked at the Connect card
      // lets that pill start without asking again; the note is taken once, so a Reconnect asks again (the
      // safe side), and consent never carries over to another call.
      recording.setConsented(takeRecordConsent(session.id));
    } catch (error) {
      setConnection('idle');
      setLevels({ you: 0, them: 0 });
      releaseLock.current?.();
      releaseLock.current = null;
      // ADR-0098: a new call that never ran gives the session's lock back (a reconnect keeps its call's).
      if (!reconnecting) endLiveLock(session.id, lockCallId);
      // ADR-0160: the early audio goes with the failed start, and so does what waited for it: the next Connect
      // makes a new cloud transcription.
      earlyRef.current?.done();
      earlyRef.current = null;
      if (!reconnecting) {
        cloudRef.current?.stop();
        cloudRef.current = null;
        cloudVoiceRef.current = null;
      }
      // The overlay opened for this call is closed again: there is no call to follow.
      if (overlay === 'opened')
        void getPlatform()
          .closeCompactView()
          .catch(() => undefined);
      if (error instanceof CallCaptureError) {
        setChannelErrors({ [error.channel]: error.message });
      } else if (model.status !== 'error') {
        setChannelErrors({ them: 'Paramount AI could not connect. Try again.' });
      }
      // The capture's messages are the app's own sentences (never call text).
      if (launcherCall) {
        failLauncherCall(
          error instanceof CallCaptureError
            ? error.message
            : 'Paramount AI could not connect. Try again.',
        );
      }
    }
  };

  /**
   * Ends the call: stops both channels, waits for the line still being spoken to become final
   * and be saved (when on; core/transcript/endCall.ts), clears the in-memory transcript (with
   * saving off, this discards it, architecture §7.4), marks the session ended, goes back to the
   * Connect view, and (Day 5) has the call's notes written in the background. ADR-0077: the call record
   * is written first, before anything else; the after-call runner (core/live/afterCall.ts) then writes the
   * notes and queues the call for Drive, in this window or, if it closes, in another one.
   */
  const end = async () => {
    if (ending) return;
    setEnding(true);
    // ADR-0077: the call's record first, so nothing about the call is lost if the window closes now.
    const endingCallId = callIdRef.current;
    const endedAt = Date.now();
    const startedAtForRecord = callStartRef.current ?? endedAt;
    if (endingCallId) {
      const ending: Omit<StoredCall, 'id' | 'sessionId' | 'updatedAt'> = {
        startedAt: startedAtForRecord,
        endedAt,
        durationMs: Math.max(0, endedAt - startedAtForRecord),
        phase: 'ending',
        deviceId: thisDeviceId(),
        saveTranscript: session.saveTranscript,
        recording: recordedKind.current,
        notesState: 'writing',
        drive: { state: 'waiting' },
      };
      const changed = await updateCall(endingCallId, ending).catch(() => false);
      // The record written at Connect is missing (that write failed): written whole now.
      if (!changed) {
        await saveCall({
          ...ending,
          id: endingCallId,
          sessionId: session.id,
          // ADR-0168: a call that used Compass still gets its results.
          ...(session.compass?.enabled && platform === 'desktop'
            ? { compass: 'waiting' as const }
            : {}),
          updatedAt: endedAt,
        }).catch(() => undefined);
      }
    }
    // ADR-0098: the heartbeat stops and the session's lock is released (the server ignores it when this call
    // was moved: another device's call holds the lock now).
    lockKeeper.current?.stop();
    lockKeeper.current = null;
    if (endingCallId) endLiveLock(session.id, endingCallId);
    watchdog.current.stop();
    // 1.5.1: no rewrite starts after End; the waiting line keeps its live words.
    refineQueue.clear();
    setRestartedAt(null);
    const saver = saverRef.current;
    saverRef.current = null;
    // Desktop 1.5.0 (ADR-0068): the recording stops first (its MediaRecorders stop at once, before the
    // streams end); its files are finalised meanwhile, and the small window is told once they are.
    const recordingDone = recording.finish().then((recorded) => {
      if (recorded) announceRecordingSaved();
    });
    const capture = captureRef.current;
    captureRef.current = null;
    // ADR-0160: End clears any early audio still waiting, here and in the Connect card.
    earlyRef.current?.done();
    earlyRef.current = null;
    // The call's final lines, taken just before the transcript is cleared (after the line
    // still being spoken was flushed), for the notes.
    let finalLines: NotesLine[] = [];
    // ADR-0066: the user's saved lines and their audio, for the rewrite after the call.
    const kept = youAudio.current.take();
    const afterLines: AfterCallLine[] = [];
    const cloud = cloudRef.current;
    await endCall({
      stopCapture: () => capture?.stop(),
      // ADR-0076: in a cloud call End waits for Deepgram's last words too.
      engine: cloud ?? engineRef.current,
      saver,
      transcript: {
        clear: () => {
          // ADR-0076 (timing trace): asked words vs the words the same speech had in the end.
          for (const answer of callTimings.current()?.answers ?? []) {
            if (!answer.lineIds || !answer.span) continue;
            const ids = answer.lineIds.map((id) => transcript.resolveId(id));
            callTimings.noteAnswer({
              answerId: answer.answerId,
              finalWords: finalWordsOf(transcript.allLines(), ids, answer.span),
            });
          }
          for (const line of transcript.allLines()) {
            const pieces = kept.get(line.id);
            if (!saver || !pieces || line.speaker !== 'you' || line.echo || line.nonEnglish)
              continue;
            afterLines.push({
              saved: {
                id: saver.storedId(line.id),
                sessionId: session.id,
                speaker: line.speaker,
                text: line.text,
                tStart: line.tStart,
                tEnd: line.tEnd,
                ...(endingCallId ? { callId: endingCallId } : {}),
              },
              pieces,
            });
          }
          // ADR-0168: with the saved lines' ids, so Compass's quotes can point at them.
          finalLines = handOffLines(
            transcript.lines(),
            saver ? (lineId) => saver.storedId(lineId) : undefined,
          );
          transcript.clear();
        },
      },
    });
    const startedAt = callStartedAt;
    // ADR-0076: the sockets have ended (endCall waited for them); the audio worker goes too.
    cloud?.stop();
    if (cloudRef.current === cloud) {
      cloudRef.current = null;
      speakerLabelsRef.current = null;
      themSplitterRef.current = null;
    }
    if (cloudVoiceRef.current === cloud) cloudVoiceRef.current = null;
    setLocalChannels([]);
    // ADR-0066: the user's own saved lines are transcribed again after the call (on-device Accurate);
    // the Drive upload waits for that, three minutes at most.
    const accurateEngine = getPlatform().accurate;
    const willRewrite = afterLines.length > 0 && Boolean(accurateEngine);
    if (endingCallId) {
      // ADR-0077: the call's lines, as heard, go to this window's after-call runner (also with "Save
      // transcript" off: they are never stored). Then the record says the call ended.
      handOffCall(endingCallId, { lines: finalLines });
      const used = enginesUsed.current;
      await updateCall(endingCallId, {
        phase: 'ended',
        heardLines: finalLines.length,
        sttEngine: used.size > 1 ? 'mixed' : used.has('deepgram') ? 'deepgram' : 'local',
        ...(willRewrite ? { driveHoldUntil: Date.now() + DRIVE_HOLD_MS } : {}),
      }).catch(() => false);
      markCallLiveHere(endingCallId, false);
      // The live page's notes line follows the record (the runner may finish in another window).
      stopNotesWatch.current?.();
      stopNotesWatch.current = watchCall(endingCallId, (call) => {
        if (!call || call.notesState === 'skipped') {
          setNotesStatus('idle');
          return;
        }
        setNotesStatus(call.notesState === 'writing' ? 'writing' : call.notesState);
        setNotesUnavailable(
          call.notesState === 'failed' ? notesUnavailableOf(call.notesError) : null,
        );
      });
    }
    callIdRef.current = null;
    callStartRef.current = null;
    setCallId(null);
    releaseLock.current?.();
    releaseLock.current = null;
    setHygiene('ok');
    setConnection('idle');
    setLevels({ you: 0, them: 0 });
    setOverlayAtStart(null);
    setChannelErrors({});
    // ADR-0151: the next call starts without the "Transcription stopped" notice.
    setTranscriptionStopped(false);
    setView('connect');
    setCallStartedAt(null);
    // 1.5.1 (ADR-0069): the call's timing log is kept on this device (Settings → Call timing log).
    callTimings.end();
    setBacklogState('ok');
    backlogRef.current = 'ok';
    setPreviewStream(null);
    setTranscriptClearedAt(0);
    setEnding(false);
    let keepLines = false;
    const saving = updateSession(session.id, {
      status: 'ended',
      // v1.1.0: for the session cards.
      ...(startedAt !== null ? { lastCallMs: Date.now() - startedAt } : {}),
    })
      // Spec §6: with Save transcript off, no line stays. Read from storage, not this page's copy:
      // the setting can be changed during the call. Notes and answers are kept.
      .then((saved) => {
        keepLines = saved.saveTranscript;
        return saved.saveTranscript ? undefined : clearTranscript(session.id);
      })
      // ADR-0049: with account sync, the call's last lines, answers and status reach the account
      // now, before the window may close (does nothing without account sync).
      .then(() => flushAccountSync())
      .catch(() => undefined);
    // ADR-0066: the user's own saved lines, transcribed again now that the call is over, one at a
    // time. Not awaited; the notes use the words as heard. Only lines that are kept.
    const rewriting =
      !willRewrite || !accurateEngine
        ? Promise.resolve()
        : saving
            .then(async () => {
              if (!keepLines) return;
              const result = await rewriteAfterCall(
                accurateEngine,
                afterLines,
                saveUtterance,
                plainTerms,
                () => !pageOpen.current,
              );
              if (result.rewritten === 0) return;
              await flushAccountSync();
              if (pageOpen.current) setSaved(await listUtterances(session.id));
            })
            .catch(() => undefined);
    // ADR-0077: the Drive hold ends with the rewrite (or its three minutes), and the after-call runner
    // writes the notes and queues the call for Drive (here, or in another window once this one closes).
    if (endingCallId && willRewrite) {
      void rewriting
        .then(() => updateCall(endingCallId, { driveHoldUntil: undefined }))
        .catch(() => false)
        .then(() => announceAfterCall());
    }
    announceAfterCall();
    // ADR-0055: a call started from the Connect card: the small window comes back (the shell shows it
    // when the call ends), and this window closes once the call's lines, recording and notes are saved
    // (the notes, at most NOTES_WAIT_MS: if it closes before, another window's runner writes them).
    const settled = Promise.allSettled([
      saving,
      rewriting,
      recordingDone,
      endingCallId ? waitForNotes(endingCallId, NOTES_WAIT_MS) : Promise.resolve(),
    ]);
    if (launcherCall) {
      setLauncherState('ended');
      reportCallStart(session.id, 'ended');
      // The window closes after the call's data is saved (its record was written first).
      void settled.then(() => getPlatform().windowControl('close'));
    }
    // Show the lines just saved under "Saved transcript".
    if (saver) {
      listUtterances(session.id)
        .then(setSaved)
        .catch(() => undefined);
    }
  };

  useEffect(() => {
    endRef.current = end;
  });

  /**
   * ADR-0098: another device took this call over (its heartbeat, or a reconnect, heard it): the call ends
   * here exactly as at End, and "This call was moved to another device" shows (in this window, and in the
   * desktop app's small window).
   */
  function onLiveLockMoved() {
    setMovedAway(true);
    announceCallMoved();
    void endRef.current?.();
  }

  /**
   * Re-picks the shared tab without ending the call (the control strip's Change tab). Runs straight
   * from the click so the browser allows getDisplayMedia. A cancelled picker keeps the current share.
   */
  const changeTab = async () => {
    const capture = captureRef.current;
    if (!capture) return;
    try {
      setThemSource(await capture.changeOtherSide());
      setPreviewStream(capture.otherSideStream());
      recording.replaceSource('them', capture.otherSideStream());
      themSoundAt.current = Date.now();
      silence.current?.reset('them', Date.now());
    } catch {
      // The picker was cancelled or denied: the current share stays.
    }
  };

  /**
   * Changes the answer language for the rest of the call (the control strip's picker).
   *
   * @param code A language code from ANSWER_LANGUAGES.
   * @returns Nothing.
   */
  const changeLanguage = (code: string) => {
    setLanguage(code);
    const preferences = { ...session.preferences, language: code };
    updateSession(session.id, { preferences }).catch(() => undefined);
  };

  /**
   * Switches the microphone without ending the call (the overlay's device list) and remembers it.
   *
   * @param deviceId The device's id ('' for the system's default).
   */
  const changeMic = useCallback((deviceId: string) => {
    setMicDevice(deviceId);
    setMicDeviceId(deviceId);
    silence.current?.reset('you', Date.now());
    const capture = captureRef.current;
    capture
      ?.changeMic(deviceId)
      // Desktop 1.5.0 (ADR-0068): the recording's mix follows the new microphone.
      .then(() => recordingRef.current.replaceSource('you', capture.micStream()))
      .catch((error: unknown) => {
        if (error instanceof CallCaptureError) {
          setChannelErrors((current) => ({ ...current, you: error.message }));
        }
      });
  }, []);

  /**
   * Batch C (P1-5; investigation A5): re-opens the system audio ("Them") on the new default output. Windows'
   * loopback hears only the default output device, and before this a call kept listening to the old one
   * (only the microphone was re-opened). Only for system audio: a shared tab follows its tab, not a device.
   */
  const reopenSystemAudio = useCallback(async () => {
    const capture = captureRef.current;
    if (!capture || capture.themSource !== 'system-loopback') return;
    try {
      await capture.changeOtherSide();
      recordingRef.current.replaceSource('them', capture.otherSideStream());
      themSoundAt.current = Date.now();
      silence.current?.reset('them', Date.now());
      callTimings.noteTrace('them-reopened', { reason: 'output-changed' });
    } catch {
      // The old capture stays; the silence notice says so if it hears nothing.
      callTimings.noteTrace('them-reopen-failed', { reason: 'output-changed' });
    }
  }, []);

  useEffect(() => {
    if (connection !== 'connected') return;
    // Batch C (P1-5): the default output when the watch starts, to tell a change of it.
    let output: string | null = null;
    let active = true;
    void defaultOutputKey().then((key) => {
      if (active) output = key;
    });
    // ADR-0148 (F9): the default microphone when the watch starts, to tell a real change of it.
    let defaultMic: string | null = null;
    void listMicrophones().then((mics) => {
      if (active) defaultMic = defaultMicKey(mics);
    });
    const stop = watchDeviceChanges(async (mics, nextOutput) => {
      const chosen = getMicDevice();
      const nextDefaultMic = defaultMicKey(mics);
      // ADR-0148 (F9): re-open only when the chosen microphone is gone, or (on the system default) when the default
      // microphone really changed; not on every device event (each re-open is a short break in "You").
      const micReopened =
        (chosen !== '' && !mics.some((mic) => mic.id === chosen)) ||
        (chosen === '' && defaultMic !== null && nextDefaultMic !== defaultMic);
      defaultMic = nextDefaultMic;
      if (micReopened) changeMic('');
      const previous = output;
      output = nextOutput;
      const outputChanged = previous !== null && nextOutput !== null && nextOutput !== previous;
      // ADR-0145: every settled device change, with what it did (flags only, never device names).
      callTimings.noteTrace('device-change', { micReopened, outputChanged });
      if (outputChanged) await reopenSystemAudio();
    });
    return () => {
      active = false;
      stop();
    };
  }, [connection, changeMic, reopenSystemAudio]);

  // ADR-0155: the running call follows the "Timing trace" switch when another window changes it (the desktop app's
  // overlay ⋮ menu, which shares this window's storage).
  useEffect(() => followTraceSwitch(), []);

  // ADR-0145: while a call runs its log is saved every CHECKPOINT_MS and when the page goes away (a crash, a
  // reload or a force-quit keeps everything up to then), and the page's visibility changes go into its trace.
  useEffect(() => {
    if (connection !== 'connected') return;
    const timer = setInterval(() => callTimings.checkpoint(), CHECKPOINT_MS);
    const onHide = () => callTimings.checkpoint();
    const onVisibility = () => {
      callTimings.noteTrace('page', { state: document.visibilityState });
      if (document.visibilityState === 'hidden') callTimings.checkpoint();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [connection]);

  /** Yes, still in a call: the quiet time starts again (ADR-0044). */
  const stillHere = useCallback(() => {
    lastActivityAt.current = Date.now();
    setHygiene('ok');
  }, []);

  /** Listens again after a pause (ADR-0044). */
  const resumeListening = useCallback(() => {
    lastActivityAt.current = Date.now();
    watchdog.current.start(performance.now());
    setHygiene('ok');
    captureRef.current?.resume().catch(() => undefined);
  }, []);

  /** An answer was asked for: someone is on the call (ADR-0044). */
  const noteActivity = useCallback(() => {
    lastActivityAt.current = Date.now();
  }, []);

  // ADR-0055: the Connect card asks this page to connect: a note read as the page opens, or a message
  // to a page already open (Try again). The call connects once the speech model is ready.
  const [startWanted, setStartWanted] = useState(false);
  useEffect(() => {
    if (!launcherCall) return;
    const stop = watchCallStart(session.id, 'start', () => {
      // ADR-0160: the note left beside this message is used up too. A page opened before Connect hears the message,
      // so an unread note would otherwise start a call by itself the next time this session's page opens.
      takeCallStart(session.id);
      setStartWanted(true);
    });
    // Read after listening, so a request in between is not lost; a microtask keeps setState out of
    // the effect's own run.
    void Promise.resolve().then(() => {
      if (takeCallStart(session.id)) setStartWanted(true);
    });
    return stop;
  }, [launcherCall, session.id]);
  // The latest connect(), for the effect below (it is a new function on every render).
  const connectRef = useRef(connect);
  useEffect(() => {
    connectRef.current = connect;
  });

  /**
   * ADR-0151 (safety net): recovers a call that says "connected" but is no longer transcribed, once, by itself.
   * With the capture still running, a new cloud transcription is made and the same streams are re-attached to it
   * (no new share or permission is needed, so it also works in a browser, where a new share needs a click).
   * Without a capture, it reconnects as the Reconnect button does. If the call is still not transcribed after
   * that, "Transcription stopped — Reconnect" shows. The call log gets 'call-recovered' with the outcome.
   *
   * @param loss What was lost (callWatch.ts).
   * Called from: the safety-net watch below (through recoverRef)
   */
  const recoverCall = async (loss: CallLoss) => {
    const capture = captureRef.current;
    let ok = false;
    try {
      if (capture && cloudStt) {
        const lost = cloudRef.current;
        cloudRef.current = null;
        if (cloudVoiceRef.current === lost) cloudVoiceRef.current = null;
        lost?.stop();
        const cloud = createCallCloud();
        cloudRef.current = cloud;
        cloudVoiceRef.current = cloud;
        await capture.reattach(cloud);
        ok = cloud.alive() && cloud.deadChannel() === null;
      } else {
        await connectRef.current(false);
        ok =
          captureRef.current !== null &&
          (!cloudStt || (cloudRef.current !== null && cloudRef.current.alive()));
      }
    } catch {
      ok = false;
    }
    callTimings.noteTrace('call-recovered', { loss, ok, way: capture ? 'reattach' : 'reconnect' });
    // A call ended meanwhile (End, or moved to another device) needs no notice.
    if (!ok && callIdRef.current !== null) setTranscriptionStopped(true);
  };
  // The latest recoverCall(), for the watch's timer (it is a new function on every render).
  const recoverRef = useRef(recoverCall);
  useEffect(() => {
    recoverRef.current = recoverCall;
  });
  const hasChannelError = channelErrors.you !== undefined || channelErrors.them !== undefined;
  // ADR-0151 (safety net): once a second while connected, is the call really transcribed? (core/live/callWatch.ts)
  useEffect(() => {
    if (connection !== 'connected' || ending || transcriptionStopped) return;
    const timer = setInterval(() => {
      const cloud = cloudRef.current;
      const loss = callLoss({
        connected: true,
        ending: false,
        paused: hygiene === 'paused',
        channelError: hasChannelError,
        hasCapture: captureRef.current !== null,
        cloudCall: cloudStt,
        cloudAlive: cloud !== null && cloud.alive(),
        deadChannel: cloud?.deadChannel() ?? null,
      });
      const action = callWatch.current.check(Date.now(), loss);
      if (!action || !loss) return;
      callTimings.noteTrace('call-lost', { loss, action });
      if (action === 'recover') void recoverRef.current(loss);
      else setTranscriptionStopped(true);
    }, 1_000);
    return () => clearInterval(timer);
  }, [connection, ending, transcriptionStopped, hygiene, hasChannelError, cloudStt]);
  useEffect(() => {
    if (!startWanted || !launcherCall) return;
    // ADR-0160: a cloud call neither waits for the on-device model nor fails with it: the model is only its
    // fallback, and what the fallback is handed before it is loaded waits for it (sttEngine.ts).
    if (!cloudStt && model.status === 'error') {
      void Promise.resolve().then(() => {
        setStartWanted(false);
        failLauncherCall(model.error ?? 'The speech model could not load. Try again.');
      });
      return;
    }
    if (!cloudStt && model.status !== 'ready') return;
    if (view !== 'connect' || connection !== 'idle' || ending) return;
    void Promise.resolve().then(() => {
      setStartWanted(false);
      setLauncherState('connecting');
      reportCallStart(session.id, 'connecting');
      void connectRef.current(true);
    });
  }, [
    startWanted,
    launcherCall,
    model.status,
    model.error,
    view,
    connection,
    ending,
    session.id,
    failLauncherCall,
    cloudStt,
  ]);

  // Pausing stops feeding the speech engine, and the watchdog with it, which would otherwise take
  // the silence for a stuck engine. The streams stay open, so Resume asks for nothing again.
  useEffect(() => {
    if (hygiene !== 'paused') return;
    watchdog.current.stop();
    captureRef.current?.pause();
  }, [hygiene]);

  const echoStats = transcript.echoStats();
  const echoNoteVisible = echoStats.lastAt !== null && now - echoStats.lastAt < ECHO_NOTE_MS;
  const clearTranscriptNow = () => setTranscriptClearedAt(Date.now());
  // Shown for a few seconds after the watchdog restarted a stuck engine (Day 6 Stage 4).
  const restartNoteVisible = restartedAt !== null && now - restartedAt < RESTART_NOTE_MS;

  const call: CallInfo = {
    title: `${SESSION_TYPE_LABELS[session.type]} call`,
    company: session.company,
    role: session.role,
    summary: sessionSummary(session),
  };

  // The answer language the control strip can change takes effect from the next answer.
  // Memoised: useLiveAnswers treats a new session object as a new call and cancels the answer in
  // flight, and this page re-renders on every transcript line and meter tick. A fresh object here
  // aborted every answer within milliseconds (production check, v1.0.0 release, 3 Nov 2026).
  // Above the Connect view's early return: a hook must run on every render, in the same order.
  // ADR-0093: the call's own name for the other person wins over the session's (answers send it as their
  // speaker label; the transcript and the overlay show it).
  const liveSession = useMemo(
    () => ({
      ...withTheirName(session, callTheirName ? { themName: callTheirName } : null),
      preferences: { ...session.preferences, language },
    }),
    [session, language, callTheirName],
  );
  const themLabel = theirLabel(liveSession);

  // ADR-0093: when no name is known, each new final line of the other person is looked at once for an
  // introduction ("I'm Sarah…"); a name found is offered, never applied by itself.
  const nameKnown = theirName(liveSession) !== '';
  useEffect(() => {
    if (nameKnown || nameOffer || callStartedAt === null) return;
    const found = findNameOffer(lines, nameCheckedLines.current, declinedNames.current, [
      accountName ?? '',
      session.company,
    ]);
    if (found) setNameOffer(found);
  }, [lines, nameKnown, nameOffer, callStartedAt, accountName, session.company]);

  /**
   * ADR-0093: renames the other person for the rest of this call (Rename on the offer): their lines, the
   * overlay, the answers' speaker label and the keyterms use it, and the call's record keeps it (the
   * notes, the session page and the Drive files read it there).
   *
   * @param name The name offered.
   */
  const renameThem = useCallback((name: string) => {
    const clean = cleanPersonName(name);
    setNameOffer(null);
    if (!clean) return;
    setCallTheirName(clean);
    const id = callIdRef.current;
    if (id) void updateCall(id, { themName: clean }).catch(() => false);
  }, []);

  /**
   * ADR-0138: renames one of the other side's voices for this call ("Speaker 2" → "Simon"), saved on the call.
   *
   * @param voice The voice number.
   * @param name  The new name.
   */
  const renameVoice = useCallback((voice: number, name: string) => {
    const clean = cleanPersonName(name);
    if (!clean) return;
    setVoiceNames((current) => {
      const next = { ...current, [String(voice)]: clean };
      const id = callIdRef.current;
      if (id) void updateCall(id, { voiceNames: next }).catch(() => false);
      return next;
    });
  }, []);

  /** ADR-0093: Not now on the offer: that name is not offered again in this call. */
  const dismissName = useCallback(() => {
    setNameOffer((offer) => {
      if (offer) declinedNames.current.add(offer.toLowerCase());
      return null;
    });
  }, []);

  // ADR-0151: "Transcription stopped — Reconnect" shows whatever the connection's state (a failed recovery may
  // have left it not connected), until a Reconnect works or the call ends.
  const callNotice: CallNotice | null =
    connection === 'connected' || (transcriptionStopped && view === 'live')
      ? callNoticeFor({
          silent: silentChannel && !channelErrors[silentChannel] ? silentChannel : null,
          backlog: backlogState,
          platform,
          // ADR-0076: a channel of a cloud call is on the on-device engine.
          cloudFallback: cloudStt && localChannels.length > 0,
          stopped: transcriptionStopped,
        })
      : null;
  const silentShown = callNotice?.kind === 'mic-silent' || callNotice?.kind === 'them-silent';
  // 1.5.1: each notice that appears goes into the call's timing log (its kind only).
  const noticeKind = callNotice?.kind ?? null;
  useEffect(() => {
    if (noticeKind) callTimings.noteNotice(noticeKind);
  }, [noticeKind]);
  // 1.5.1: the timing log notes when the meeting is recorded, and how.
  // 1.5.2 (ADR-0070): a screen recording with Private off shows a warning in this window too.
  const privateOff = usePrivateOffWhileRecording(recording.compact);
  const recordingState = recording.compact?.state;
  const recordingKind = recording.compact?.kind;
  useEffect(() => {
    const log = callTimings.current();
    if (log && recordingState === 'on' && recordingKind) log.recording = recordingKind;
  }, [recordingState, recordingKind]);

  if (view === 'connect' && launcherCall) {
    return (
      <BackgroundCallStatus
        state={launcherState}
        problem={launcherProblem}
        progress={model.status === 'loading' ? model.progress : null}
        notes={notesStatus}
      />
    );
  }

  if (view === 'connect') {
    return (
      // The Connect card follows the app's theme (spec S11).
      <div className="min-h-full bg-ui-bg pb-10 text-ui-text">
        {lockedOut && (
          <p
            role="alert"
            className="mx-auto mt-4 max-w-3xl rounded-control border border-ui-warning bg-ui-warning-bg px-3 py-2 text-[13px] text-ui-text"
          >
            {LOCKED_OUT_TEXT}
          </p>
        )}
        {/* ADR-0098: the server refused the start: another device of the account runs this session. */}
        {liveElsewhere && (
          <div
            role="alert"
            className="mx-auto mt-4 flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-control border border-ui-warning bg-ui-warning-bg px-3 py-2 text-[13px] text-ui-text"
          >
            <p>{LIVE_ELSEWHERE_TEXT}</p>
            <Button size="sm" variant="secondary" onClick={() => setAskingTakeOver(true)}>
              Take over
            </Button>
          </div>
        )}
        {movedAway && (
          <p
            role="status"
            className="mx-auto mt-4 max-w-3xl rounded-control border border-ui-border bg-ui-surface px-3 py-2 text-[13px] text-ui-text"
          >
            {CALL_MOVED_TEXT}
          </p>
        )}
        <TakeOverDialog
          open={askingTakeOver}
          onCancel={() => setAskingTakeOver(false)}
          onConfirm={() => {
            // Inside the click: Connect may open the overlay from it.
            setAskingTakeOver(false);
            takeOverChosen.current = true;
            void connect(true);
          }}
        />
        <ConnectPanel
          call={call}
          hotwordCount={hotwordCount}
          platform={platform}
          model={model}
          connection={connection}
          mic={micPreview.state}
          onTestMic={micPreview.start}
          channelErrors={channelErrors}
          health={health}
          micDeviceId={micDeviceId}
          onMic={changeMic}
          onConnect={() => void connect(true)}
          onRetryModel={retryModel}
        />
        {notesStatus !== 'idle' && (
          <p role="status" className="mx-auto mt-4 max-w-3xl px-8 text-[13px] text-ui-muted">
            {notesStatus === 'writing'
              ? 'Writing the call notes…'
              : notesStatus === 'saved'
                ? 'The call notes are saved on this computer.'
                : notesFailureText(notesUnavailable, session.saveTranscript)}
          </p>
        )}
        <SavedTranscript lines={saved} saving={session.saveTranscript} terms={terms} />
      </div>
    );
  }

  // The badge in the top bar: a lost channel first, then the connection.
  const lostChannel = channelErrors.you !== undefined || channelErrors.them !== undefined;
  const status: LiveCallStatus = transcriptionStopped
    ? { tone: 'danger', label: 'Transcription stopped' }
    : lostChannel
      ? { tone: 'danger', label: 'Channel lost' }
      : connection === 'connected'
        ? { tone: 'success', label: 'Connected' }
        : connection === 'connecting'
          ? { tone: 'warning', label: 'Connecting' }
          : { tone: 'neutral', label: 'Not connected' };

  // The transcript hides lines from before a "Clear" on the control strip; new lines still show.
  const shownLines =
    transcriptClearedAt > 0 ? lines.filter((line) => line.tStart >= transcriptClearedAt) : lines;
  const meters = (['you', 'them'] as const).map((speaker) => (
    <AudioMeter
      key={speaker}
      speaker={speaker}
      level={levels[speaker]}
      inactive={connection !== 'connected' || channelErrors[speaker] !== undefined}
      compact
      // ADR-0093: the other side's meter shows their name, or "Interviewer" / "Them".
      {...(speaker === 'them' ? { name: themLabel } : {})}
    />
  ));
  const transcriptNode = (
    <TranscriptStrip
      lines={shownLines}
      health={health}
      terms={terms}
      themName={themLabel}
      youName={accountName}
      startedAt={callStartedAt ?? undefined}
      flush={platform === 'browser'}
      // ADR-0160: "Listening" only while audio is really captured.
      listening={connection === 'connected' && !(channelErrors.you && channelErrors.them)}
      voiceNames={voiceNames}
      onRenameVoice={renameVoice}
      {...(answerBridge
        ? {
            onAnswerThis: (group: TranscriptGroup) =>
              answerBridge.answerThis(groupWords(group), { start: group.tStart, end: group.tEnd }),
            answeredSpans: answerBridge.answeredSpans,
          }
        : {})}
    />
  );
  const answersNode =
    callStartedAt !== null ? (
      <LiveAnswers
        session={liveSession}
        documents={documents}
        lessons={lessons}
        transcript={transcript}
        callStartedAt={callStartedAt}
        {...(callId ? { callId } : {})}
        {...(overlayAtStart !== null ? { overlayAtStart } : {})}
        audio={{
          you: connection === 'connected' && !channelErrors.you,
          them: connection === 'connected' && !channelErrors.them,
        }}
        hearing={hearing}
        ending={ending}
        onEnd={() => void end()}
        // ADR-0151: the overlay's "Transcription stopped — Reconnect" button.
        onReconnect={() => void connect(false)}
        dictation={dictation}
        onAnswerThis={setAnswerBridge}
        topBarSlot={topBarSlot}
        compassSlot={compassSlot}
        onDevice={!cloudStt || localChannels.length > 0}
        slimTopBar={platform === 'browser'}
        levels={levels}
        transcriptClearedAt={transcriptClearedAt}
        onClearTranscript={clearTranscriptNow}
        onLanguage={changeLanguage}
        onMic={changeMic}
        micDeviceId={micDeviceId}
        callNotice={callNotice}
        themSourceLabel={themSource ? THEM_SOURCE_LABEL[themSource] : null}
        hygiene={hygiene}
        onStillHere={stillHere}
        onResume={resumeListening}
        onActivity={noteActivity}
        echoCount={echoStats.count}
        nameOffer={nameOffer}
        onRenameThem={renameThem}
        voiceNames={voiceNames}
        onDismissName={dismissName}
        {...(recording.available ? { recording } : {})}
        {...(cloudStt
          ? {
              rules: 'newest' as const,
              themTurns: themTurns.subscribe,
            }
          : {})}
      />
    ) : (
      <div className="flex justify-end">
        <Button variant="danger" onClick={() => void end()} disabled={ending}>
          {ending ? 'Ending…' : 'End'}
        </Button>
      </div>
    );
  const notices =
    lostChannel ||
    saveFailed ||
    echoNoteVisible ||
    callNotice ||
    restartNoteVisible ||
    nameOffer ? (
      <>
        {/* ADR-0093: one click renames the other person for this call; never applied by itself. */}
        {nameOffer && (
          <RenameOffer
            label={themLabel}
            name={nameOffer}
            onRename={renameThem}
            onDismiss={dismissName}
          />
        )}
        {restartNoteVisible && (
          <p
            role="status"
            className="rounded-control border border-ui-border bg-ui-surface px-3 py-2 text-[13px] text-ui-muted"
          >
            Transcription restarted.
          </p>
        )}
        {(['you', 'them'] as const).map(
          (speaker) =>
            channelErrors[speaker] && (
              <div
                key={speaker}
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-ui-danger bg-ui-danger-bg px-3 py-2 text-[13px] text-ui-text"
              >
                <span>{channelErrors[speaker]}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void connect(false)}
                  disabled={ending}
                >
                  Reconnect
                </Button>
              </div>
            ),
        )}
        {/* ADR-0151: the call stopped being transcribed and could not recover by itself. */}
        {transcriptionStopped && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-ui-danger bg-ui-danger-bg px-3 py-2 text-[13px] text-ui-text"
          >
            <span>{TRANSCRIPTION_STOPPED_TEXT}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void connect(false)}
              disabled={ending}
            >
              Reconnect
            </Button>
          </div>
        )}
        {callNotice && callNotice.kind !== 'transcription-stopped' && (
          <SilentChannelNotice notice={callNotice} alert={silentShown} />
        )}
        {privateOff.visible && (
          // ADR-0120 §4: on a Mac, the truth about its own recording and no button.
          <PrivateOffWarning
            look="window"
            onTurnOn={privateOff.turnOn}
            fixable={privateOff.fixable}
          />
        )}
        {saveFailed && (
          <p
            role="alert"
            className="rounded-control border border-ui-warning bg-ui-warning-bg px-3 py-2 text-[13px] text-ui-text"
          >
            Some transcript lines could not be saved on this computer (is the disk full?). The call
            continues; Paramount AI keeps trying.
          </p>
        )}
        {/* Echo lines (the other side's voice from the speakers, picked up by the
                microphone) are hidden from the transcript (core/transcript/echo.ts); say so while
                it is happening. */}
        {echoNoteVisible && (
          <p role="status" className="bg-ui-surface px-3 py-2 text-[13px] text-ui-muted">
            Hiding echo from your speakers ({echoStats.count}{' '}
            {echoStats.count === 1 ? 'line' : 'lines'} so far). Headphones work best.
          </p>
        )}
      </>
    ) : null;

  // In a browser the live view is a split screen: the shared-tab preview and transcript on the
  // left, the answers on the right (live-ui-split). On the desktop the other side is system audio
  // with no tab to show, so it keeps the two-column LiveCallLayout.
  if (platform === 'browser') {
    return (
      <BrowserCallLayout
        title={call.title}
        name={call.company}
        status={status}
        meters={meters}
        notices={notices}
        preview={{
          stream: previewStream,
          themLabel: themSource ? THEM_SOURCE_LABEL[themSource] : null,
          micOn: connection === 'connected' && !channelErrors.you,
          language,
          onLanguage: changeLanguage,
          onStop: () => void end(),
          onClear: clearTranscriptNow,
          onMinimize: () => void openOverlay(session.id).catch(() => undefined),
          onChangeTab: () => void changeTab(),
        }}
        transcript={transcriptNode}
        answers={answersNode}
        topBarSlot={setTopBarSlot}
      />
    );
  }

  return (
    <LiveCallLayout
      title={call.title}
      name={call.company}
      themSource={themSource ? THEM_SOURCE_LABEL[themSource] : null}
      status={status}
      meters={meters}
      notices={notices}
      // ADR-0166: the Compass card beside the transcript (the slot is empty, and takes no room, without Compass).
      transcript={
        <div className="flex min-h-0 flex-1 gap-3">
          <div
            ref={setCompassSlot}
            className="w-[min(24rem,45%)] shrink-0 overflow-hidden empty:hidden"
          />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{transcriptNode}</div>
        </div>
      }
      answers={answersNode}
      topBarSlot={setTopBarSlot}
    />
  );
}
