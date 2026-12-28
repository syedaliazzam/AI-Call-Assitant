/**
 * File: apps/web/src/core/live/liveChannel.ts
 * Purpose: The link between a live call's page and its overlay (the compact view; Day 5,
 *          ADR-0029): the live page publishes what the overlay shows (audio status, the latest
 *          words, the live question, the answer shown with its place in the history, whether it is
 *          answering or taking a screenshot, a notice, and when the call ended), and the overlay
 *          sends back what the user pressed. One BroadcastChannel per session, so it works between
 *          the desktop app's two windows and with a browser picture-in-picture window. v1.1.0
 *          (ADR-0041): also the transcript's bubbles, the audio levels and the stacked overlay's
 *          commands. Desktop 1.5.0 (ADR-0068): the meeting recording's state and its Rec pill's commands.
 *          ADR-0094: the answer model in use (and whether Smart is allowed), and the overlay's model switch.
 *          Mac 1.8.1 / Windows 1.7.5: a screenshot answer's small preview and screen, and "Wrong screen?".
 *          ADR-0178: an answer's edited text and "Edited" mark, Saved answers' present mode, and their commands.
 * Used by: src/features/live/LiveAnswers.tsx (publishes, takes commands),
 *          src/features/live/CompactLive.tsx (shows, sends commands)
 * Depends on: the browser's BroadcastChannel (injectable for tests)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §5 (compact view), §7.1;
 *               day-05-overlay-screenshots-notes.md Stages 3–4; ADR-0188 (CompactAnswer.checking)
 *
 * BroadcastChannel stays inside this browser profile and origin: nothing leaves the computer.
 * Messages are checked before use, and their text is never logged.
 */
import {
  ANSWER_TYPES,
  isAnswerModel,
  RECORDING_KINDS,
  type AnswerMeta,
  type AnswerType,
  type OpenLiveModel,
  type RecordingDisplay,
  type RecordingKind,
  type ScreenshotScreen,
  type TargetChoice,
} from '@kite/shared';
import {
  isCompassChatModel,
  toCompassStatus,
  type CompassChatModel,
  type CompassChatState,
} from '@kite/shared';
import {
  isCompassCommand,
  isCompassPanel,
  type CompassCommand,
  type CompassPanel,
} from '../compass/panel';
import type { CallNotice } from './callNotice';
import type { AnswerModel, AnswerStyle } from '@/core/storage/types';
import { MAX_SAVED_TEXT } from '@/core/storage/savedAnswers';

/** A few of the latest words, as one chip in the overlay's transcript bar. */
export interface CompactChip {
  /** Stable id (Clear hides the chips on screen by their ids). */
  id: string;
  /** Who said them. */
  speaker: 'you' | 'them';
  /** The words. */
  text: string;
}

/** One transcript bubble for the overlay's transcript panel (v1.1.0). */
export interface CompactGroup {
  /** Stable id (the bubble's first line). */
  id: string;
  /** Who spoke. */
  speaker: 'you' | 'them';
  /** The finished words, ready to show. */
  finalText: string;
  /** Words that may still change, or ''. */
  provisionalText: string;
  /** When it started (Unix ms). */
  tStart: number;
  /** v1.3.2: when it ended (Unix ms), so the panel can merge turns; absent from an older live page. */
  tEnd?: number;
  /** True for a "Them" bubble that holds a question. */
  question: boolean;
  /** True when this speech has been answered. */
  answered: boolean;
  /** True when its words look like noise (it collapses into "Unclear speech"; ADR-0044). */
  unclear: boolean;
  /** ADR-0138: the other side's voice that spoke it (speaker labels), when known. */
  voice?: number;
}

/** Audio levels, 0 to 1, sent on their own because they change many times a second (v1.1.0). */
export interface CompactLevels {
  /** The microphone. */
  you: number;
  /** The other side. */
  them: number;
}

/** Whether each side of the call is coming through. */
export interface CompactAudio {
  /** The microphone is connected. */
  you: boolean;
  /** The other side's audio is connected. */
  them: boolean;
}

/** The answer shown, as the overlay shows it. */
export interface CompactAnswer {
  /** The answer's id. */
  id: string;
  /** The question it answers ('' when Claude was asked to answer the latest "Them" lines). */
  question: string;
  /** The question as Claude cleaned it up, once it has arrived (v1.0.2, ADR-0037). */
  cleanQuestion?: string;
  /**
   * The answer's text so far: the overlay shows it with AnswerBody, the same as the main window. ADR-0178: the
   * user's edited text when they edited it.
   */
  text: string;
  /** ADR-0178: true when `text` is the user's edited text (the card says "Edited"). Absent otherwise. */
  edited?: boolean;
  /** ADR-0178: the answer's name in Saved answers ("Slide 2"), when it is saved. Absent otherwise. */
  savedAs?: string;
  /** The answer line (first line); empty until it has arrived. */
  headline: string;
  /** Its question type, target and source, once they have arrived (ADR-0030). */
  meta?: AnswerMeta;
  /** Words the claim check could not find, to underline (ADR-0030). */
  claims: string[];
  /** ADR-0121: the reply reached its output limit, so its end is missing (the card says so). Absent otherwise. */
  cutOff?: boolean;
  /** ADR-0188: the server is checking the web before the first word ("Checking the latest…"). Absent otherwise. */
  checking?: boolean;
  /** ADR-0156: the session's answer format when it was asked ("Read it out" shows spoken paragraphs). */
  format?: AnswerStyle['format'];
  /** When it was asked (Unix ms). */
  askedAt: number;
  /** The user's rating. */
  rating: 'up' | 'down' | null;
  /** True once the user has reported it. */
  reported: boolean;
  /** True when Kite answered by itself (auto-answer). */
  auto: boolean;
  /**
   * ADR-0123: the question is the user's own words (typed, a voice question, or their own spoken question): the
   * card says "Your question:" instead of "Question:". Absent otherwise.
   */
  yours?: boolean;
  /** Streaming, finished, failed or cancelled. */
  status: 'streaming' | 'done' | 'error' | 'cancelled';
  /** How it was asked. */
  mode: 'answer' | 'chat' | 'screenshot';
  /**
   * When it failed: what to show (the "Claude is unavailable" message, or "The answer failed."
   * with the reason; core/answer/unavailable.ts). Null otherwise.
   */
  error: string | null;
  /** True when it failed because Claude is unavailable for everyone (usage limit or overload). */
  unavailable: boolean;
  /**
   * Batch C (P1-4, ADR-0076 E3 rule 2): the press gave up waiting for the other side's last words, so the
   * question may be incomplete (the overlay card says so, as the call window's does). Absent otherwise.
   */
  incomplete?: boolean;
  /**
   * Batch D (P1-G): part of the other person's audio was lost around the question (the overlay card says so,
   * as the call window's does). Absent otherwise.
   */
  audioLost?: boolean;
  /**
   * Mac 1.8.1 / Windows 1.7.5: a screenshot answer's small preview (a JPEG data URL of at most 240 px, a few
   * kilobytes). In memory only, never saved. Absent for other answers.
   */
  preview?: string;
  /**
   * Mac 1.8.1 / Windows 1.7.5: the screen a screenshot answer came from, when the desktop app says ("Screen 2 of 3").
   * With more than one screen the overlay card offers "Wrong screen?". Absent in a browser and with an older app.
   */
  screen?: Pick<ScreenshotScreen, 'number' | 'count'>;
}

/**
 * The meeting recording, as the call bars show it (desktop 1.5.0, ADR-0068). Absent from an older live
 * page, and where this app cannot record (the bars then show no Rec pill).
 */
export interface CompactRecording {
  /** Off, starting, recording, or stopping (finalising the files). */
  state: 'off' | 'starting' | 'on' | 'stopping';
  /** When the part being recorded started (Unix ms), or null. */
  startedAt: number | null;
  /** The type the next start uses (the ⋮ menu's "Recording type"). */
  kind: RecordingKind;
  /** The displays (a picker shows in the Start popover when there are several). */
  displays: RecordingDisplay[];
  /** The display picked for the next screen recording, or null for the main one. */
  displayId: string | null;
  /** True when the session saves its transcript (the stereo file is kept); false shows a warning. */
  stereo: boolean;
  /** Grows each time Ctrl+Alt+R is pressed, so the bars open the Start or Stop question. */
  promptCount: number;
  /** How many parts this call has recorded so far. */
  parts: number;
  /** A short notice (Private turned on, low disk, a stop or failure), or null. */
  notice: string | null;
  /**
   * ADR-0082: true when "Everyone on the call has agreed to be recorded" was ticked at Connect for this call:
   * the Rec pill then starts recording at once, without asking again. Absent (older pages): it asks.
   */
  consented?: boolean;
}

/**
 * ADR-0178: Saved answers, as the overlay's present mode shows them. Only the slide shown travels (not every saved
 * text), as the state is sent again on every transcript change.
 */
export interface CompactSaved {
  /** How many answers are saved. */
  count: number;
  /** True while the overlay shows the saved answers one at a time (the "Saved answers" toggle). */
  presenting: boolean;
  /** The place of the slide shown, from 0 (-1 when none are saved). */
  index: number;
  /** The slide shown while presenting, or null (not presenting, or none saved). */
  slide: {
    /** The answer it came from (the commands name it by this id). */
    answerId: string;
    /** Its name ("Slide 2" or the user's). */
    name: string;
    /** The text as saved. */
    text: string;
  } | null;
}

/** Everything the overlay shows. */
export interface CompactState {
  /** Whether each side of the call is coming through. */
  audio: CompactAudio;
  /** The latest words, as chips. */
  chips: CompactChip[];
  /** The latest question from the other person, updating live (v1.0.4), or null when none. */
  liveQuestion?: string | null;
  /** The answer shown, or null only when the call has no answers yet (v1.0.4, ADR-0040). */
  answer: CompactAnswer | null;
  /** The chat box's switch: Auto, For the call or Ask Kite (ADR-0030). */
  chatTarget?: TargetChoice;
  /**
   * Grows each time the Ask Kite shortcut is pressed, so the overlay opens its chat box. ADR-0122: during a
   * call with the overlay open, Ctrl+Alt+K (and the overlay's own 'open-chat') grows it, and the overlay opens
   * its chat bar under bar 1.
   */
  askKiteCount?: number;
  /**
   * ADR-0180 (amended 8 Dec 2026): grows each time the Compass key (Ctrl+Alt+C, ⌘⌥C) reaches the live page: the
   * desktop app's global key arrives there, never in the overlay. The overlay then opens, swaps or closes Compass.
   */
  compassKeyCount?: number;
  /** The session's type, for the source tag's words. */
  sessionType?: string;
  /** The answer's place in this call's history, from 0 (-1 when none is shown). */
  index: number;
  /** How many answers the history holds. */
  total: number;
  /** True while an answer streams. */
  answering: boolean;
  /** True while a screenshot is being taken. */
  capturing: boolean;
  /** A short notice (for example "nothing to answer yet"), or null. */
  notice: string | null;
  /**
   * ADR-0148: when the notice was set (Unix ms; set again by a second press that ends the same way). A fresh one
   * comes before the warning line's lasting messages. Absent from a page before ADR-0148.
   */
  noticeAt?: number;
  /** True once the call has ended (the compact view closes). */
  ended: boolean;
  /** How answers are written now; the overlay's menu can change it during a call. */
  style?: AnswerStyle;
  /**
   * ADR-0094: the model the next answer uses ('fast' = Claude Haiku, 'smart' = Claude Sonnet); the ⋮ menu's
   * Model row and bar 1's chip can change it during a call. 'fast' when the session asks for the deeper
   * model but an admin has turned it off (the server answers with the fast one then). Absent from an older
   * live page: the overlay then shows no model choice.
   */
  model?: AnswerModel;
  /** ADR-0094: false when an admin has turned the deeper model off (Smart is shown disabled). */
  smartAllowed?: boolean;
  /**
   * ADR-0095: true when Groq may be chosen (the server has it and an admin has not turned it off). Absent or
   * false: "Fastest (Groq)" is shown disabled.
   */
  groqAllowed?: boolean;
  /**
   * ADR-0099: true for an account in the Gemini rollout: the overlay's model list shows the Gemini rows.
   * Absent or false: the list without them (ADR-0102).
   */
  moreModels?: boolean;
  /** ADR-0099: true when the Gemini models may be chosen. Absent or false: shown disabled. */
  geminiAllowed?: boolean;
  /**
   * ADR-0191, ADR-0192: true when the GPT live choices may be chosen (every account, while the server has their
   * key). Absent or false: the overlay's model list leaves them out.
   */
  gptAllowed?: boolean;
  /** ADR-0204: the open models this account may choose. Absent: the overlay's model list leaves them out. */
  openModels?: readonly OpenLiveModel[];
  /** True while the overlay is the slim script bar (v1.0.2; Ctrl+Alt+S or the ⋮ menu). */
  scriptBar?: boolean;
  /**
   * v1.3.2: Click-through is on (W, the ⋮ menu or Ctrl+Alt+X). ADR-0055 (amended 26 Nov 2026): every click
   * and key on the whole overlay, the bars included, goes to the app behind it; only the shortcut, the call
   * window's "Turn click-through off" and the call ending turn it off. The live page holds it, like the
   * script bar, and it is always false once the call ends.
   */
  clickThrough?: boolean;
  /**
   * ADR-0055 (amended 26 Nov 2026): true while another app holds the Click-through shortcut in this call, so
   * it cannot turn the mode off: the bars then keep their clicks in Click-through mode (W turns it off).
   */
  clickThroughKeyTaken?: boolean;
  /** True when spoken questions can be dictated in this call (the microphone is running). */
  dictationSupported?: boolean;
  /** True while a spoken question is being dictated. */
  dictating?: boolean;
  /**
   * ADR-0101: where the voice shortcut works, shown while a voice question listens (browser only: "keep this
   * tab in front"); absent on the desktop app.
   */
  voiceShortcutHint?: string;
  /** Why the last dictation ended without a question (v1.0.3), or null. */
  dictationNotice?: string | null;
  /**
   * ADR-0095: Voice mode (hands-free talking to the assistant): 'listening', 'paused' (the other person is
   * speaking, and 2 s after) or 'off'. ADR-0123: no longer published (Voice mode has no control); kept so the
   * status line's words for it still type-check until its engine is removed.
   */
  voiceMode?: 'off' | 'listening' | 'paused';
  /** ADR-0095: true while Voice mode's one-time tip shows. ADR-0123: no longer published. */
  voiceTip?: boolean;
  /**
   * ADR-0123: who Ctrl+Enter answers right now: the other person ('them', they spoke within the last two
   * minutes) or the user's own newest spoken question ('you'). Bar 2 shows it as a small hint. Absent from an
   * older live page: no hint.
   */
  pressTarget?: 'them' | 'you';
  /** When the call connected (Unix ms), for the overlay's call timer (v1.0.3). */
  startedAt?: number;
  /** v1.1.0: the latest transcript bubbles, oldest first. */
  groups?: CompactGroup[];
  /**
   * v1.1.0: the name on the other person's turns. ADR-0093: the call's name for them, else the session's,
   * else "Interviewer" (interviews) or "Them".
   */
  themName?: string;
  /** ADR-0138: the names given to the other side's voices in this call ("2" → "Simon"). */
  voiceNames?: Record<string, string>;
  /**
   * ADR-0093: a name the other person gave when introducing themselves, offered as "Rename Them to
   * Sarah?" (one click; never applied by itself). Absent when there is nothing to offer.
   */
  nameOffer?: string;
  /** v1.1.0: the answer language's code. */
  language?: string;
  /** v1.1.0: whether Kite answers finished questions by itself in this call. */
  autoAnswer?: boolean;
  /** v1.1.0: "Still in a call?" (ask) or listening paused (paused); ADR-0044. */
  hygiene?: 'ok' | 'ask' | 'paused';
  /** v1.1.0: true to show the one-time "Use headphones" hint (ADR-0044). */
  headphonesHint?: boolean;
  /**
   * 1.5.1 (ADR-0069): a notice about what the call hears (core/live/callNotice.ts): a silent channel, with
   * its device list's button, or the speech worker catching up; absent when there is none.
   */
  callNotice?: CallNotice;
  /**
   * ADR-0076 (G4): the Answer shortcut's label when another app holds it (the overlay then warns for the
   * whole call); absent otherwise.
   */
  answerKeyTaken?: string;
  /**
   * ADR-0149 (Mac 1.8.4): the running apps known to take global keys (ParakeetAI, Raycast…), which may take the Answer
   * key from Paramount AI; absent or empty otherwise.
   */
  keyApps?: string[];
  /** v1.1.0: the session's id, for Edit session. */
  sessionId?: string;
  /** v1.1.0: the microphone in use ('' for the system's default). */
  micDeviceId?: string;
  /** v1.1.0: where "Them" comes from, in words. */
  themSourceLabel?: string;
  /** Desktop 1.5.0 (ADR-0068): the meeting recording, where this app can record. */
  recording?: CompactRecording;
  /** ADR-0178: Saved answers and present mode. Absent from an older live page: the overlay shows no toggle. */
  saved?: CompactSaved;
}

/** A manual Compass side-chat command from the overlay. */
export interface CompassChatCommand {
  /** Command type. */
  type: 'compass-chat';
  /**
   * The action (ADR-0187: 'status' asks for the call status only, from the stale status pill; ADR-0196: 'model'
   * picks the side chat's Claude model).
   */
  action: 'toggle' | 'message' | 'close' | 'clear' | 'retry' | 'draft' | 'status' | 'model';
  /** The user's question for message. */
  question?: string;
  /** ADR-0196: the model picked, for 'model'. */
  model?: CompassChatModel;
}

/** A command without details. */
export interface SimpleCommand {
  /**
   * 'answer': answer the latest question; 'screenshot': answer from a screenshot;
   * 'clear': stop the answer and go back to the newest one; 'prev' / 'next': move through the
   * history; 'end': end the call; 'hello': the overlay just opened, send the state;
   * 'call-window': open the full call window at the newest answer (v1.0.4, ADR-0040);
   * v1.1.0: 'stop': stop the answer streaming, keeping what arrived; 'clear-transcript': clear the
   * words on screen; 'still-here': yes, still in a call; 'resume': listen again after a pause;
   * 'headphones-seen': the hint was closed. Desktop 1.5.0 (ADR-0068): 'record-stop': stop recording
   * (after the Stop question); 'record-notice-seen': the recording notice was closed; 'record-prompt':
   * Ctrl+Alt+R pressed while the overlay had focus (the bars then ask Start or Stop). ADR-0076 (G4):
   * 'hotkey-settings': open Settings at Hotkeys (the Answer shortcut is held by another app). ADR-0082:
   * 'clear' clears the answers on screen (Ctrl+Backspace, the answer panel's Clear); 'voice-cancel': Escape
   * while a voice question listens. ADR-0093: 'dismiss-name': "Not now" on the rename offer.
   */
  type:
    | 'answer'
    | 'screenshot'
    | 'clear'
    | 'prev'
    | 'next'
    | 'end'
    | 'hello'
    | 'call-window'
    | 'stop'
    | 'clear-transcript'
    | 'still-here'
    | 'resume'
    | 'headphones-seen'
    | 'record-stop'
    | 'record-notice-seen'
    | 'record-prompt'
    | 'hotkey-settings'
    | 'voice-cancel'
    | 'dismiss-name'
    // ADR-0095: Voice mode's one-time tip was closed.
    | 'voice-tip-seen'
    // ADR-0122: Ctrl+Alt+K pressed while the overlay had focus: open its chat bar (the live page counts it in
    // askKiteCount, as it does the global key).
    | 'open-chat'
    // ADR-0123: Ctrl+Shift+Space pressed while the overlay had focus: answer the user's own last spoken question.
    | 'own-question'
    // ADR-0151: Reconnect on the "Transcription stopped" message (the call stopped being transcribed).
    | 'reconnect';
}

/** ADR-0095: turns Voice mode (hands-free talking to the assistant) on or off. */
export interface VoiceModeCommand {
  /** Command type. */
  type: 'voice-mode';
  /** True to turn it on. */
  on: boolean;
}

/**
 * ADR-0082: a voice question, from the overlay's own key handling (Ctrl+Alt+Enter, the screenshot first).
 * Pressed while one listens, it cancels. ADR-0123: Ctrl+Shift+Space sends 'own-question' instead; a 'voice'
 * command without a screenshot (an older overlay window) is taken as that too.
 */
export interface VoiceCommand {
  /** Command type. */
  type: 'voice';
  /** True to take a screenshot first and send it with the spoken question. */
  screenshot: boolean;
}

/** Answers one transcript bubble, from the overlay's transcript panel (v1.1.0). */
export interface AnswerThisCommand {
  /** Command type. */
  type: 'answer-this';
  /** The bubble's id. */
  groupId: string;
}

/** Changes the answer language, from the overlay (v1.1.0). */
export interface LanguageCommand {
  /** Command type. */
  type: 'language';
  /** The language's code. */
  code: string;
}

/**
 * ADR-0094: the model for this session's next answers, from the overlay's ⋮ menu or bar 1's chip. An answer
 * already streaming finishes on the model it started with.
 */
export interface ModelCommand {
  /** Command type. */
  type: 'model';
  /**
   * 'fast' (Claude Haiku), 'smart' (Claude Sonnet) or, ADR-0095, 'groq' (Groq); ADR-0099: or a Gemini model.
   */
  model: AnswerModel;
}

/** Turns auto-answer on or off for this call, from the overlay's menu (v1.1.0). */
export interface AutoAnswerCommand {
  /** Command type. */
  type: 'auto-answer';
  /** True to turn it on. */
  on: boolean;
}

/** Switches the microphone, from the overlay's device list (v1.1.0). */
export interface MicCommand {
  /** Command type. */
  type: 'mic';
  /** The device's id ('' for the system's default). */
  deviceId: string;
}

/** Opens or closes the script bar (v1.0.2). */
export interface ScriptBarCommand {
  /** Command type. */
  type: 'script-bar';
  /** True to show the script bar, false for the full overlay. */
  on: boolean;
}

/** Turns Click-through on or off (v1.3.2). */
export interface ClickThroughCommand {
  /** Command type. */
  type: 'click-through';
  /** True to let clicks and keys on the whole overlay go to the app behind (ADR-0055 amended 26 Nov 2026). */
  on: boolean;
}

/** ADR-0093: accepts the offered name for the other person, for the rest of this call. */
export interface RenameThemCommand {
  /** Command type. */
  type: 'rename-them';
  /** The name offered (the live page checks it is the one it offered). */
  name: string;
}

/** Starts or stops dictating a spoken question (v1.0.2, ADR-0038). */
export interface DictateCommand {
  /** Command type. */
  type: 'dictate';
  /** True to start listening, false to stop. */
  on: boolean;
}

/** A rating from the overlay. */
export interface RateCommand {
  /** Command type. */
  type: 'rate';
  /** The answer's id. */
  id: string;
  /** The rating, or null to remove it. */
  rating: 'up' | 'down' | null;
}

/** A report from the overlay. */
export interface ReportCommand {
  /** Command type. */
  type: 'report';
  /** The answer's id. */
  id: string;
  /** What was wrong ('' when the user wrote nothing). Never logged. */
  note: string;
}

/** New answer preferences from the overlay's menu. */
export interface StyleCommand {
  /** Command type. */
  type: 'style';
  /** How the next answers should be written. */
  style: AnswerStyle;
}

/** A typed question from the compact view. */
export interface ChatCommand {
  /** Command type. */
  type: 'chat';
  /** The question (1–2,000 characters). Never logged. */
  question: string;
}

/** Asks about a screenshot of the screen with a typed question (v1.2.0, spec S14). */
export interface ChatScreenshotCommand {
  /** Command type. */
  type: 'chat-screenshot';
  /** The question (1–2,000 characters). Never logged. */
  question: string;
}

/** The chat box's switch, from the overlay. */
export interface ChatTargetCommand {
  /** Command type. */
  type: 'chat-target';
  /** The new choice. */
  target: TargetChoice;
}

/** Mac 1.8.1 / Windows 1.7.5: "Wrong screen?" on a screenshot answer: take the next screen, ask again on the card. */
export interface WrongScreenCommand {
  /** Command type. */
  type: 'wrong-screen';
  /** The screenshot answer's id. */
  id: string;
}

/** Answers again in another shape, from the answer card's menu. */
export interface ReanswerCommand {
  /** Command type. */
  type: 'reanswer';
  /** The answer's id. */
  id: string;
  /** The question type chosen. */
  answerType: AnswerType;
}

/**
 * ADR-0178: Save on an answer card's editor (stores the edited text and adds the answer to Saved answers), or
 * "Restore original" (text null: the generated text comes back; the answer stays saved if it was).
 */
export interface EditAnswerCommand {
  /** Command type. */
  type: 'edit-answer';
  /** The answer's id. */
  id: string;
  /** The text to save, or null to restore the generated text. */
  text: string | null;
}

/** ADR-0178: the "Saved answers" toggle: present mode on or off. */
export interface PresentCommand {
  /** Command type. */
  type: 'present';
  /** True to show the saved answers one at a time. */
  on: boolean;
}

/** ADR-0178: rename, move earlier or later, or delete one saved answer (present mode's buttons). */
export interface SavedAnswerCommand {
  /** Command type. */
  type: 'saved-answer';
  /** What to do. */
  action: 'rename' | 'earlier' | 'later' | 'delete';
  /** The saved answer's answer id. */
  answerId: string;
  /** The new name ('rename' only). */
  name?: string;
}

/**
 * Starts recording (desktop 1.5.0, ADR-0068), after the person said everyone agreed (the Rec pill's or
 * Ctrl+Alt+R's question). The type is the ⋮ menu's.
 */
export interface RecordStartCommand {
  /** Command type. */
  type: 'record-start';
  /** The display to record (screen recordings), or null for the main one. */
  displayId: string | null;
}

/** Sets the type later recordings in this call use (the ⋮ menu; remembered on this device). */
export interface RecordKindCommand {
  /** Command type. */
  type: 'record-kind';
  /** Screen and sound, or sound only. */
  kind: RecordingKind;
}

/** What the compact view can ask the live page to do. */
export type CompactCommand =
  | SimpleCommand
  | ChatCommand
  | ChatScreenshotCommand
  | RateCommand
  | ReportCommand
  | StyleCommand
  | ChatTargetCommand
  | ReanswerCommand
  | WrongScreenCommand
  | ScriptBarCommand
  | ClickThroughCommand
  | DictateCommand
  | VoiceCommand
  | VoiceModeCommand
  | AnswerThisCommand
  | LanguageCommand
  | AutoAnswerCommand
  | ModelCommand
  | MicCommand
  | RecordStartCommand
  | RecordKindCommand
  | RenameThemCommand
  // ADR-0166: the Compass card's buttons.
  | CompassCommand
  // ADR-0178: editing answers and Saved answers.
  | EditAnswerCommand
  | PresentCommand
  | SavedAnswerCommand
  | CompassChatCommand;

/** One message on the channel. */
type Message =
  | {
      /** A state update from the live page. */
      kind: 'state';
      /** The state. */
      state: CompactState;
    }
  | {
      /** A command from the compact view. */
      kind: 'command';
      /** The command. */
      command: CompactCommand;
    }
  | {
      /** The audio levels from the live page (v1.1.0). */
      kind: 'levels';
      /** The levels. */
      levels: CompactLevels;
    }
  | {
      /** ADR-0180: manual Compass chat state. */
      kind: 'compass-chat';
      /**
       *
       */
      state: CompassChatState;
    }
  | {
      /** ADR-0166: what the Compass card shows (null: Compass is not in the call). */
      kind: 'compass';
      /** The card. */
      panel: CompassPanel | null;
    };

/** The parts of a BroadcastChannel used here (a fake in tests). */
export interface ChannelPort {
  /** Sends a message to the other windows. */
  postMessage(message: unknown): void;
  /** Receives messages. */
  onmessage: ((event: MessageEvent) => void) | null;
  /** Closes the channel. */
  close(): void;
}

/** The link, from either side. */
export interface LiveChannel {
  /**
   * Publishes the state (live page).
   *
   * @param state What the compact view should show.
   */
  publish(state: CompactState): void;
  /**
   * Publishes the audio levels (live page; v1.1.0). Separate from the state: they change many times
   * a second and only the level bars need them.
   *
   * @param levels The levels.
   */
  publishLevels(levels: CompactLevels): void;
  /**
   * ADR-0166: publishes what the Compass card shows (live page): its own message, at most every publishEveryMs, so a
   * Compass update never re-renders the answers.
   *
   * @param panel The card, or null when Compass is not in the call.
   */
  publishCompass(panel: CompassPanel | null): void;
  /** Publishes the manual Compass side-chat state. */
  publishCompassChat(state: CompassChatState): void;
  /**
   * Sends a command (compact view).
   *
   * @param command What the user pressed.
   */
  send(command: CompactCommand): void;
  /**
   * Listens for state updates (compact view).
   *
   * @param listener Called with each state.
   */
  onState(listener: (state: CompactState) => void): void;
  /**
   * Listens for the audio levels (compact view; v1.1.0).
   *
   * @param listener Called with each update.
   */
  onLevels(listener: (levels: CompactLevels) => void): void;
  /**
   * ADR-0166: listens for the Compass card (compact view).
   *
   * @param listener Called with each update.
   */
  onCompass(listener: (panel: CompassPanel | null) => void): void;
  /** Listens for manual Compass chat state. */
  onCompassChat(listener: (state: CompassChatState) => void): void;
  /**
   * Listens for commands (live page).
   *
   * @param listener Called with each command.
   */
  onCommand(listener: (command: CompactCommand) => void): void;
  /** Stops listening. */
  close(): void;
}

/**
 * The channel name for a session.
 *
 * @param sessionId The session id.
 * @returns The BroadcastChannel name.
 * Called from: openLiveChannel(); tests
 */
export function channelName(sessionId: string): string {
  return `kite-live-${sessionId}`;
}

/**
 * Whether a value is a valid command.
 *
 * @param value A received value.
 * @returns True for a CompactCommand.
 * Called from: openLiveChannel(); tests
 */
export function isCommand(value: unknown): value is CompactCommand {
  const command = value as Partial<{
    type: string;
    question: unknown;
    id: unknown;
    rating: unknown;
    note: unknown;
  }> | null;
  if (!command || typeof command.type !== 'string') return false;
  if (command.type === 'compass-chat') {
    const action = (value as { action?: unknown }).action;
    if (
      action === 'toggle' ||
      action === 'close' ||
      action === 'clear' ||
      action === 'retry' ||
      action === 'status'
    )
      return true;
    if (action === 'draft')
      return typeof command.question === 'string' && command.question.length <= 2_000;
    // ADR-0196: only a known model choice.
    if (action === 'model') return isCompassChatModel((value as { model?: unknown }).model);
    return (
      action === 'message' &&
      typeof command.question === 'string' &&
      command.question.trim() !== '' &&
      command.question.length <= 2_000
    );
  }
  // ADR-0166: the Compass card's buttons.
  if (command.type === 'compass') return isCompassCommand(value);
  if (command.type === 'rate') {
    return (
      typeof command.id === 'string' &&
      (command.rating === 'up' || command.rating === 'down' || command.rating === null)
    );
  }
  if (command.type === 'report') {
    return (
      typeof command.id === 'string' &&
      typeof command.note === 'string' &&
      command.note.length <= 2_000
    );
  }
  if (command.type === 'style') {
    const style = (value as { style?: Partial<AnswerStyle> | null }).style;
    return (
      !!style &&
      ['headline+bullets', 'bullets', 'paragraph'].includes(String(style.format)) &&
      ['short', 'medium', 'detailed'].includes(String(style.length)) &&
      ['simple', 'professional', 'technical'].includes(String(style.tone))
    );
  }
  if (command.type === 'chat-target') {
    return ['auto', 'call', 'kite'].includes(String((value as { target?: unknown }).target));
  }
  if (command.type === 'wrong-screen') {
    return typeof command.id === 'string' && command.id.length <= 64;
  }
  if (command.type === 'edit-answer') {
    // ADR-0178: null restores the generated text; a saved text is never empty and never past the stored limit.
    const text = (value as { text?: unknown }).text;
    return (
      typeof command.id === 'string' &&
      command.id.length <= 64 &&
      (text === null ||
        (typeof text === 'string' && text.trim().length > 0 && text.length <= MAX_SAVED_TEXT))
    );
  }
  if (command.type === 'saved-answer') {
    const { action, answerId, name } = value as {
      action?: unknown;
      answerId?: unknown;
      name?: unknown;
    };
    if (typeof answerId !== 'string' || answerId.length > 64) return false;
    if (action === 'rename') {
      return typeof name === 'string' && name.trim().length > 0 && name.length <= 200;
    }
    return action === 'earlier' || action === 'later' || action === 'delete';
  }
  if (command.type === 'reanswer') {
    return (
      typeof command.id === 'string' &&
      (ANSWER_TYPES as readonly string[]).includes(
        String((value as { answerType?: unknown }).answerType),
      )
    );
  }
  if (command.type === 'chat' || command.type === 'chat-screenshot') {
    return (
      typeof command.question === 'string' &&
      command.question.trim().length > 0 &&
      command.question.length <= 2_000
    );
  }
  if (
    command.type === 'script-bar' ||
    command.type === 'click-through' ||
    command.type === 'dictate' ||
    command.type === 'auto-answer' ||
    command.type === 'voice-mode' ||
    // ADR-0178: the "Saved answers" toggle.
    command.type === 'present'
  ) {
    return typeof (value as { on?: unknown }).on === 'boolean';
  }
  if (command.type === 'voice') {
    return typeof (value as { screenshot?: unknown }).screenshot === 'boolean';
  }
  if (command.type === 'answer-this') {
    return typeof (value as { groupId?: unknown }).groupId === 'string';
  }
  if (command.type === 'language') {
    const code = (value as { code?: unknown }).code;
    return typeof code === 'string' && code.length > 0 && code.length <= 16;
  }
  if (command.type === 'model') {
    // ADR-0099: any known answer model (the live page checks the account may use it).
    return isAnswerModel((value as { model?: unknown }).model);
  }
  if (command.type === 'mic') {
    const deviceId = (value as { deviceId?: unknown }).deviceId;
    return typeof deviceId === 'string' && deviceId.length <= 256;
  }
  if (command.type === 'record-start') {
    const displayId = (value as { displayId?: unknown }).displayId;
    return displayId === null || (typeof displayId === 'string' && displayId.length <= 64);
  }
  if (command.type === 'rename-them') {
    const name = (value as { name?: unknown }).name;
    return typeof name === 'string' && name.length > 0 && name.length <= 200;
  }
  if (command.type === 'record-kind') {
    return (RECORDING_KINDS as readonly unknown[]).includes((value as { kind?: unknown }).kind);
  }
  return [
    'answer',
    'screenshot',
    'clear',
    'prev',
    'next',
    'end',
    'hello',
    'call-window',
    'stop',
    'clear-transcript',
    'still-here',
    'resume',
    'headphones-seen',
    'record-stop',
    'record-notice-seen',
    'record-prompt',
    'hotkey-settings',
    'voice-cancel',
    // ADR-0093: "Not now" on the rename offer.
    'dismiss-name',
    'voice-tip-seen',
    // ADR-0122.
    'open-chat',
    // ADR-0123.
    'own-question',
    // ADR-0151 (accepted since ADR-0173): Reconnect on "Transcription stopped".
    'reconnect',
  ].includes(command.type);
}

/**
 * Whether a value looks like a state update (the fields the compact view reads).
 *
 * @param value A received value.
 * @returns True for a CompactState.
 * Called from: openLiveChannel(); tests
 */
export function isState(value: unknown): value is CompactState {
  const state = value as Partial<CompactState> | null;
  return (
    !!state &&
    typeof state.answering === 'boolean' &&
    typeof state.capturing === 'boolean' &&
    typeof state.ended === 'boolean' &&
    Array.isArray(state.chips) &&
    (state.answer === null || typeof state.answer?.headline === 'string')
  );
}

/**
 * Validates the small manual Compass state crossing the BroadcastChannel. ADR-0187: a call status, when present,
 * must be a valid one with its time.
 * @param value Candidate state.
 * @returns Whether the value is a valid manual Compass state.
 * Called from: openLiveChannel(); tests
 */
export function isCompassChatState(value: unknown): value is CompassChatState {
  const state = value as Partial<CompassChatState> | null;
  return (
    !!state &&
    typeof state.enabled === 'boolean' &&
    typeof state.draft === 'string' &&
    (state.status === 'idle' || state.status === 'streaming' || state.status === 'error') &&
    Array.isArray(state.messages) &&
    state.messages.every(
      (message) =>
        !!message &&
        (message.role === 'user' || message.role === 'assistant') &&
        typeof message.text === 'string',
    ) &&
    (state.callStatus === undefined ||
      (toCompassStatus(state.callStatus) !== null &&
        Number.isFinite(state.callStatus.updatedAt))) &&
    // ADR-0196: the side chat's model, when the call window says it.
    (state.model === undefined || isCompassChatModel(state.model))
  );
}

/**
 * 1.5.1 (ADR-0069): the overlay gets the call's state at most this often, ms. Before 1.5.1 every grey word
 * and every streamed piece of an answer was sent at once, and the overlay re-rendered for each: it used
 * 0.6–0.9 of a CPU core on the test laptop (0.09 in v1.3.2), taken from the live speech engine. The
 * latest state is always delivered, at most this much later.
 */
export const PUBLISH_EVERY_MS = 200;

/**
 * Batch C (P1-2): whether a state carries the first words of the answer it shows (the last state sent had
 * none for that answer).
 *
 * @param state The state to send.
 * @param sent  The answer in the last state sent (its id, whether it had words), or null.
 * @returns True for the first words.
 * Called from: openLiveChannel() (publish); tests
 */
export function firstWords(
  state: CompactState,
  sent: { id: string; hasText: boolean } | null,
): boolean {
  const answer = state.answer;
  if (!answer || answer.text.trim() === '') return false;
  return sent === null || sent.id !== answer.id || !sent.hasText;
}

/**
 * Opens the link for a session.
 *
 * @param sessionId       The session id.
 * @param open            Creates the channel (default: a BroadcastChannel).
 * @param publishEveryMs  The shortest time between two state messages, ms (default PUBLISH_EVERY_MS;
 *                        0 sends every one at once).
 * @returns The link.
 * Called from: LiveAnswers.tsx, CompactLive.tsx; tests
 */
export function openLiveChannel(
  sessionId: string,
  open: (name: string) => ChannelPort = (name) => new BroadcastChannel(name),
  publishEveryMs = PUBLISH_EVERY_MS,
): LiveChannel {
  const port = open(channelName(sessionId));
  const stateListeners: ((state: CompactState) => void)[] = [];
  const commandListeners: ((command: CompactCommand) => void)[] = [];
  const levelListeners: ((levels: CompactLevels) => void)[] = [];
  const compassListeners: ((panel: CompassPanel | null) => void)[] = [];
  const compassChatListeners: ((state: CompassChatState) => void)[] = [];
  port.onmessage = (event: MessageEvent) => {
    const message = event.data as Partial<Message> | null;
    if (message?.kind === 'state' && isState(message.state)) {
      for (const listener of stateListeners) listener(message.state);
    } else if (message?.kind === 'command' && isCommand(message.command)) {
      for (const listener of commandListeners) listener(message.command);
    } else if (
      message?.kind === 'levels' &&
      typeof message.levels?.you === 'number' &&
      typeof message.levels?.them === 'number'
    ) {
      for (const listener of levelListeners) listener(message.levels);
    } else if (message?.kind === 'compass-chat' && isCompassChatState(message.state)) {
      for (const listener of compassChatListeners) listener(message.state);
    } else if (message?.kind === 'compass' && isCompassPanel(message.panel)) {
      for (const listener of compassListeners) listener(message.panel);
    }
  };
  // ADR-0166: the Compass card waiting to be sent (undefined: none).
  let pendingCompass: CompassPanel | null | undefined;
  let compassSentAt = -Infinity;
  let compassTimer: ReturnType<typeof setTimeout> | null = null;
  const flushCompass = () => {
    if (compassTimer) clearTimeout(compassTimer);
    compassTimer = null;
    if (pendingCompass === undefined) return;
    const panel = pendingCompass;
    pendingCompass = undefined;
    compassSentAt = Date.now();
    port.postMessage({ kind: 'compass', panel } satisfies Message);
  };
  // The state waiting to be sent, when the last one went out less than publishEveryMs ago.
  let pending: CompactState | null = null;
  let lastSentAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Batch C (P1-2): the answer last sent, and whether it had words yet (its first words go at once).
  let sentAnswer: { id: string; hasText: boolean } | null = null;
  const sendState = (state: CompactState) => {
    lastSentAt = Date.now();
    sentAnswer = state.answer
      ? { id: state.answer.id, hasText: state.answer.text.trim() !== '' }
      : null;
    port.postMessage({ kind: 'state', state } satisfies Message);
  };
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (pending) {
      const state = pending;
      pending = null;
      sendState(state);
    }
  };
  return {
    publish: (state) => {
      const wait = lastSentAt + publishEveryMs - Date.now();
      // The end of a call is never held back; nor (Batch C, P1-2) an answer's first words, the moment the
      // user is waiting for (later pieces still go at most every publishEveryMs).
      if (wait <= 0 || state.ended || firstWords(state, sentAnswer)) {
        pending = null;
        if (timer) clearTimeout(timer);
        timer = null;
        sendState(state);
        return;
      }
      pending = state;
      timer ??= setTimeout(flush, wait);
    },
    publishLevels: (levels) => port.postMessage({ kind: 'levels', levels } satisfies Message),
    publishCompassChat: (state) =>
      port.postMessage({ kind: 'compass-chat', state } satisfies Message),
    publishCompass: (panel) => {
      pendingCompass = panel;
      const wait = compassSentAt + publishEveryMs - Date.now();
      if (wait <= 0 || panel === null) flushCompass();
      else compassTimer ??= setTimeout(flushCompass, wait);
    },
    send: (command) => port.postMessage({ kind: 'command', command } satisfies Message),
    onState: (listener) => stateListeners.push(listener),
    onLevels: (listener) => levelListeners.push(listener),
    onCompassChat: (listener) => compassChatListeners.push(listener),
    onCompass: (listener) => compassListeners.push(listener),
    onCommand: (listener) => commandListeners.push(listener),
    close: () => {
      flush();
      flushCompass();
      port.onmessage = null;
      port.close();
    },
  };
}
