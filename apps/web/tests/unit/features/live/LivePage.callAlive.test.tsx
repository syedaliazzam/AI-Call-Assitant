/**
 * Tests for apps/web/src/features/live/LivePage.tsx (ADR-0151, the call stays alive), rendered for real (React,
 * effects and all) in happy-dom, with the speech engine, cloud transcription, capture, storage and the side panels
 * replaced by fakes. Covers:
 * - Fix 1: a connected call keeps its capture, its cloud transcription and its speech engine when the page gets a
 *   new session object (the documents summary arriving), new keyterms, new hotwords or new documents; the new
 *   keyterms and hotwords reach the running call (setKeyterms, setHotwords) instead; closing the page still stops
 *   everything.
 * - Fix 2 (safety net): a call whose cloud transcription was lost is recovered once by itself (a new cloud
 *   transcription, the same streams re-attached); a second loss within two minutes shows "Transcription stopped —
 *   Reconnect", and Reconnect connects again. Both go into the call log's trace.
 * All content is invented.
 *
 * @vitest-environment happy-dom
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, StoredDocument } from '@/core/storage/types';

/** What the capture stand-in attaches its streams to (the cloud transcription, or the on-device engine). */
interface Attachable {
  /** Attaches a channel's stream. */
  attach: (channel: string, stream: unknown) => Promise<void>;
}

/** Fakes shared with the mocked modules (vi.mock factories run before this file's other code). */
const h = vi.hoisted(() => {
  /** A fake on-device speech engine. */
  interface FakeEngine {
    /** Resolves when the model is loaded. */
    ready: Promise<void>;
    /** The hotwords it was made with. */
    hotwords: string;
    /** Stops it. */
    stop: ReturnType<typeof vi.fn>;
    /** New hotwords for the running engine. */
    setHotwords: ReturnType<typeof vi.fn>;
  }
  /** A fake cloud transcription. */
  interface FakeCloud {
    /** True once stopped (or "lost" by a test). */
    stopped: boolean;
    /** Attaches a channel. */
    attach: ReturnType<typeof vi.fn>;
    /** Stops it. */
    stop: ReturnType<typeof vi.fn>;
    /** New keyterms for the running call. */
    setKeyterms: ReturnType<typeof vi.fn>;
  }
  /** A fake call capture. */
  interface FakeCapture {
    /** Stops both channels. */
    stop: ReturnType<typeof vi.fn>;
    /** Attaches the streams to another engine. */
    reattach: ReturnType<typeof vi.fn>;
  }
  return {
    engines: [] as FakeEngine[],
    clouds: [] as FakeCloud[],
    captures: [] as FakeCapture[],
  };
});

vi.mock('@/core/stt/sttEngine', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createSttEngine: vi.fn((options: { hotwords: string }) => {
    const engine = {
      ready: Promise.resolve(),
      hotwords: options.hotwords,
      stop: vi.fn(),
      setHotwords: vi.fn(async () => undefined),
      attach: vi.fn(async () => undefined),
      detach: vi.fn(),
      drain: vi.fn(async () => undefined),
      accept: vi.fn(),
      setClock: vi.fn(),
    };
    h.engines.push(engine);
    return engine;
  }),
}));

vi.mock('@/core/stt/cloudStt', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createCloudStt: vi.fn(() => {
    const cloud = {
      stopped: false,
      attach: vi.fn(async () => undefined),
      detach: vi.fn(),
      drain: vi.fn(async () => undefined),
      catchUp: vi.fn(async () => ({ waitedMs: 0, timedOut: false })),
      engineOf: () => 'deepgram',
      sound: vi.fn(),
      setKeyterms: vi.fn(),
      voiceReady: () => false,
      alive: () => !cloud.stopped,
      deadChannel: () => null,
      stop: vi.fn(() => {
        cloud.stopped = true;
      }),
    };
    h.clouds.push(cloud);
    return cloud;
  }),
}));

vi.mock('@/core/audio/capture', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CallCaptureError: class CallCaptureError extends Error {
    channel = 'them';
  },
  startCallCapture: vi.fn(
    async (options: {
      /** The engine the capture feeds. */
      engine: Attachable;
    }) => {
      const capture = {
        themSource: 'tab-audio',
        otherSideStream: () => null,
        micStream: () => null,
        levels: () => ({ you: 0, them: 0 }),
        stop: vi.fn(),
        reattach: vi.fn(async (engine: Attachable) => {
          await engine.attach('them', {});
          await engine.attach('you', {});
        }),
        changeMic: vi.fn(async () => undefined),
        changeOtherSide: vi.fn(async () => 'tab-audio'),
        pause: vi.fn(),
        resume: vi.fn(async () => undefined),
      };
      h.captures.push(capture);
      await options.engine.attach('them', {});
      await options.engine.attach('you', {});
      return capture;
    },
  ),
}));

vi.mock('@/platform', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPlatform: () => ({
    kind: 'browser',
    hasHomePanel: () => false,
    supportsLiveCalls: () => true,
    setCallActive: () => undefined,
    accurate: null,
    watchBattery: () => () => undefined,
    closeCompactView: async () => undefined,
    windowControl: async () => undefined,
  }),
}));

// Storage, locks, the server and the after-call work: nothing to do in these tests.
vi.mock('@/core/answer/instructionsPin', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  pinInstructions: async () => undefined,
}));
vi.mock('@/core/answer/warm', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  warmSession: async () => undefined,
}));
vi.mock('@/core/audio/deviceWatch', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  defaultMicKey: () => null,
  defaultOutputKey: async () => null,
  listMicrophones: async () => [],
  watchDeviceChanges: () => () => undefined,
}));
vi.mock('@/core/live/afterCall', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  announceAfterCall: () => undefined,
  handOffCall: () => undefined,
  markCallLiveHere: () => undefined,
  notesUnavailableOf: () => null,
  waitForNotes: async () => undefined,
}));
vi.mock('@/core/live/callLock', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  takeCallLock: async () => () => undefined,
}));
vi.mock('@/core/live/callStart', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  reportCallStart: () => undefined,
  reportLiveElsewhere: () => undefined,
  takeCallStart: () => false,
  watchCallStart: () => () => undefined,
}));
vi.mock('@/core/live/deviceId', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  thisDeviceId: () => 'device-1',
}));
vi.mock('@/core/live/liveLock', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  announceCallMoved: () => undefined,
  endLiveLock: () => undefined,
  keepLiveLock: () => ({ stop: () => undefined }),
  startLiveLock: async () => 'taken',
  takeTakeOver: () => false,
}));
vi.mock('@/core/live/liveSessions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  liveSessions: () => ({ refresh: async () => undefined }),
}));
vi.mock('@/core/punctuation/punctuator', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createPunctuator: () => ({
    warm: () => undefined,
    punctuate: async () => null,
    dispose: () => undefined,
  }),
  punctuateLine: async () => undefined,
}));
vi.mock('@/core/recording/handoff', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  announceRecordingSaved: () => undefined,
  takeRecordConsent: () => false,
}));
vi.mock('@/core/storage/calls', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveCall: async () => undefined,
  updateCall: async () => true,
  watchCall: () => () => undefined,
}));
vi.mock('@/core/storage/overlayPrefs', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getMicDevice: () => '',
  setMicDevice: () => undefined,
}));
vi.mock('@/core/storage/sessions', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  markSessionActive: async () => undefined,
  updateSession: async () => undefined,
}));
vi.mock('@/core/storage/speakerLabelsPrefs', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  speakerLabelsOn: () => false,
}));
vi.mock('@/core/storage/transcriptionPrefs', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  accurateWanted: () => false,
  getTranscriptionMode: () => 'off',
}));
vi.mock('@/core/storage/utterances', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  clearTranscript: async () => undefined,
  listUtterances: async () => [],
  saveUtterance: async () => undefined,
}));
vi.mock('@/core/sync/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  flushAccountSync: async () => undefined,
}));
vi.mock('@/core/transcript/afterCall', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createYouAudio: () => ({ add: () => undefined, take: () => new Map() }),
  rewriteAfterCall: async () => ({ rewritten: 0 }),
}));
vi.mock('@/core/transcript/endCall', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  endCall: async (options: {
    /** Stops the capture. */
    stopCapture: () => void;
    /** The transcript. */
    transcript: {
      /** Clears it. */
      clear: () => void;
    };
  }) => {
    options.stopCapture();
    options.transcript.clear();
  },
}));
vi.mock('@/core/transcript/refine', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refineLine: async () => false,
}));
vi.mock('@/core/transcript/saver', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startTranscriptSaver: () => ({ stop: () => undefined, storedId: (id: string) => id }),
}));
vi.mock('@/core/turn/turnDetector', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createTurnDetector: () => ({
    warm: () => undefined,
    judge: async () => null,
    stop: () => undefined,
  }),
}));
vi.mock('@/features/home/CallMovedNotice', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CALL_MOVED_TEXT: 'Moved.',
}));
vi.mock('@/features/privacy/usePrivate', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  turnPrivateOn: async () => undefined,
}));
vi.mock('@/features/shell/AccountName', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAccountName: () => null,
}));

// The page's own hooks and panels: stand-ins (the Connect card is a plain Connect button).
vi.mock('@/features/live/openOverlay', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openOverlay: async () => undefined,
  startsCallsInOverlay: () => false,
}));
vi.mock('@/features/live/useCallDictation', () => {
  const route = {
    them: () => undefined,
    partial: () => false,
    final: () => false,
    voice: () => undefined,
  };
  return { useCallDictation: () => ({ dictation: {}, route }) };
});
vi.mock('@/features/live/useCallRecording', () => {
  const recording = {
    available: false,
    compact: null,
    setConsented: () => undefined,
    finish: async () => false,
    replaceSource: () => undefined,
  };
  return { useCallRecording: () => recording };
});
vi.mock('@/features/live/useMicPreview', () => {
  const preview = {
    stop: () => undefined,
    start: () => undefined,
    state: { level: null, permission: 'granted', error: null },
  };
  return { useMicPreview: () => preview };
});
/** What the Connect card stand-in reads. */
interface ConnectProps {
  /** Connect. */
  onConnect: () => void;
  /** The speech model's state. */
  model: {
    /** 'loading', 'ready' or 'error'. */
    status: string;
  };
}

/** What the browser layout stand-in shows. */
interface LayoutProps {
  /** The call's notices. */
  notices: React.ReactNode;
  /** The answers panel. */
  answers: React.ReactNode;
}

vi.mock('@/features/live/ConnectPanel', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ConnectPanel: (props: ConnectProps) => (
    <button type="button" data-model={props.model.status} onClick={props.onConnect}>
      Connect
    </button>
  ),
}));
vi.mock('@/features/live/BrowserCallLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  BrowserCallLayout: (props: LayoutProps) => (
    <div>
      <div data-testid="notices">{props.notices}</div>
      {props.answers}
    </div>
  ),
}));
vi.mock('@/features/live/LiveCallLayout', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  LiveCallLayout: () => null,
}));
vi.mock('@/features/live/LiveAnswers', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  LiveAnswers: () => null,
}));
vi.mock('@/features/live/TranscriptStrip', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  TranscriptStrip: () => null,
}));
vi.mock('@/features/live/SavedTranscript', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SavedTranscript: () => null,
}));
vi.mock('@/features/live/AudioMeter', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  AudioMeter: () => null,
}));
vi.mock('@/features/live/RenameOffer', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  RenameOffer: () => null,
}));
vi.mock('@/features/live/TakeOver', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  TakeOverDialog: () => null,
}));
vi.mock('@/features/live/BackgroundCallStatus', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  BackgroundCallStatus: () => null,
}));
vi.mock('@/features/live/ThemSilentNotice', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SilentChannelNotice: () => null,
}));
vi.mock('@/features/live/PrivateOffWarning', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  PrivateOffWarning: () => null,
  usePrivateOffWhileRecording: () => ({ visible: false, turnOn: () => undefined, fixable: false }),
}));

const { LivePage } = await import('@/features/live/LivePage');
const { createCloudStt } = await import('@/core/stt/cloudStt');
const { createSttEngine } = await import('@/core/stt/sttEngine');
const { startCallCapture } = await import('@/core/audio/capture');
const { callTimings } = await import('@/core/live/callTimings');

/** An invented session. */
const SESSION = {
  id: 'session-1',
  type: 'interview',
  company: 'Quillstone Analytics',
  role: 'Platform engineer',
  description: 'An invented interview.',
  instructions: '',
  preferences: {
    language: 'en',
    model: 'fast',
    style: { format: 'headline+bullets', length: 'short', tone: 'simple' },
    keyTerms: 'Tidepool',
  },
  saveTranscript: false,
  autoAnswer: false,
  createdAt: 1,
  status: 'not-started',
  lastActiveAt: null,
} as unknown as Session;

/** An invented document. */
const DOCUMENT = {
  id: 'doc-1',
  sessionId: 'session-1',
  name: 'projects.txt',
  kind: 'document',
  chars: 120,
  text: 'Project Tidepool: an invented data service.',
} as unknown as StoredDocument;

/** The page's props for one render. */
interface PageProps {
  /** The session. */
  session: Session;
  /** Its documents. */
  documents: readonly StoredDocument[];
  /** Its hotwords. */
  hotwords: string;
  /** Its keyterms. */
  keyterms: readonly string[];
}

let container: HTMLDivElement;
let root: Root;

/**
 * Renders (or re-renders) the live page.
 *
 * @param props What changes between renders.
 */
async function render(props: PageProps): Promise<void> {
  await act(async () => {
    root.render(
      <LivePage
        session={props.session}
        documents={props.documents}
        lessons={[]}
        hotwords={props.hotwords}
        hotwordCount={props.hotwords ? 1 : 0}
        savedLines={[]}
        cloudStt
        keyterms={props.keyterms}
      />,
    );
  });
}

/**
 * Lets promises and React settle.
 *
 * @param ms Fake time to pass first (the page's once-a-second checks).
 */
async function settle(ms = 0): Promise<void> {
  await act(async () => {
    if (ms > 0) await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

/**
 * Presses Connect on the Connect card and waits for the call.
 */
async function connect(): Promise<void> {
  const button = [...container.querySelectorAll('button')].find(
    (item) => item.textContent === 'Connect',
  );
  expect(button?.dataset.model).toBe('ready');
  await act(async () => {
    button!.click();
  });
  await settle();
}

/**
 * The call log's trace kinds so far (codes only).
 *
 * @returns The kinds with their fields.
 */
function traced(): [string, Record<string, unknown>][] {
  return (callTimings.current()?.trace ?? []).map(([, kind, fields]) => [kind, fields]);
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  h.engines.length = 0;
  h.clouds.length = 0;
  h.captures.length = 0;
  vi.mocked(createCloudStt).mockClear();
  vi.mocked(createSttEngine).mockClear();
  vi.mocked(startCallCapture).mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  callTimings.end();
  vi.useRealTimers();
});

describe('LivePage: the call stays alive (ADR-0151, Fix 1)', () => {
  it('a new session object, keyterms, hotwords or documents mid-call never stop the capture, sockets or engine', async () => {
    await render({ session: SESSION, documents: [], hotwords: '', keyterms: ['Tidepool'] });
    await settle();
    await connect();
    expect(startCallCapture).toHaveBeenCalledTimes(1);
    expect(createCloudStt).toHaveBeenCalledTimes(1);
    expect(createSttEngine).toHaveBeenCalledTimes(1);
    const [engine] = h.engines;
    const [cloud] = h.clouds;
    const [capture] = h.captures;

    // The documents summary arrives a few seconds after Connect: LiveSession hands over a new session object.
    const withSummary = {
      ...SESSION,
      documentsSummary: { text: '## projects.txt\n- An invented summary.', createdAt: 5 },
    } as unknown as Session;
    await render({ session: withSummary, documents: [], hotwords: '', keyterms: ['Tidepool'] });
    await settle(3_000);
    // A key term edited, and a document added (new keyterms, hotwords and documents).
    await render({
      session: withSummary,
      documents: [DOCUMENT],
      hotwords: 'KESTREL API :2',
      keyterms: ['Tidepool', 'Kestrel API'],
    });
    await settle(3_000);

    expect(capture!.stop).not.toHaveBeenCalled();
    expect(cloud!.stop).not.toHaveBeenCalled();
    expect(engine!.stop).not.toHaveBeenCalled();
    expect(createSttEngine).toHaveBeenCalledTimes(1);
    expect(createCloudStt).toHaveBeenCalledTimes(1);
    expect(startCallCapture).toHaveBeenCalledTimes(1);
    // The running call gets the new terms instead.
    expect(cloud!.setKeyterms).toHaveBeenLastCalledWith(['Tidepool', 'Kestrel API']);
    expect(engine!.setHotwords).toHaveBeenCalledWith('KESTREL API :2');
    // Nothing for the safety net to do.
    expect(traced().some(([kind]) => kind === 'call-lost')).toBe(false);
    expect(container.textContent).not.toContain('Transcription stopped');

    // Closing the page still stops everything.
    await act(async () => root.unmount());
    expect(capture!.stop).toHaveBeenCalled();
    expect(cloud!.stop).toHaveBeenCalled();
    expect(engine!.stop).toHaveBeenCalled();
    root = createRoot(container);
  });
});

describe('LivePage: the safety net (ADR-0151, Fix 2)', () => {
  it('recovers a lost call once by itself; a second loss shows "Transcription stopped — Reconnect"', async () => {
    await render({ session: SESSION, documents: [], hotwords: '', keyterms: [] });
    await settle();
    await connect();
    const [capture] = h.captures;

    // The cloud transcription is lost while the screen says "connected".
    h.clouds[0]!.stopped = true;
    await settle(2_000);
    await settle();
    // Recovered by itself: a new cloud transcription with the same streams (no new share needed).
    expect(createCloudStt).toHaveBeenCalledTimes(2);
    expect(capture!.reattach).toHaveBeenCalledWith(h.clouds[1]);
    expect(h.clouds[1]!.attach).toHaveBeenCalledWith('them', expect.anything());
    expect(startCallCapture).toHaveBeenCalledTimes(1);
    expect(traced()).toContainEqual(['call-lost', { loss: 'cloud', action: 'recover' }]);
    expect(traced()).toContainEqual([
      'call-recovered',
      { loss: 'cloud', ok: true, way: 'reattach' },
    ]);
    expect(container.textContent).not.toContain('Transcription stopped');

    // Lost again within two minutes: the user is told, with Reconnect.
    h.clouds[1]!.stopped = true;
    await settle(2_000);
    expect(traced()).toContainEqual(['call-lost', { loss: 'cloud', action: 'stopped' }]);
    expect(createCloudStt).toHaveBeenCalledTimes(2);
    const notices = container.querySelector('[data-testid="notices"]');
    expect(notices?.textContent).toContain('Transcription stopped — Reconnect');

    // Reconnect connects again, and the notice goes.
    const reconnect = [...(notices?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Reconnect',
    );
    await act(async () => {
      reconnect!.click();
    });
    await settle();
    expect(startCallCapture).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain('Transcription stopped');
  });
});
