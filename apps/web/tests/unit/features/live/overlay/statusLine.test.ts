/**
 * Tests for apps/web/src/features/live/overlay/statusLine.ts (ADR-0082): the overlay's one status bar shows
 * the most important message with its button, in order (listening paused, "Still in a call?", a voice
 * question listening, a channel that hears nothing with its device list, the Answer key held elsewhere,
 * Private off in a screen recording, the other call notices, the voice question's notice, the answers'
 * notice, the headphones hint), and nothing (the live words) when there is none or the call ended.
 * ADR-0085: Private off during a call without a recording is an amber line with Turn on, after the
 * call's own notices; ADR-0120: on a Mac its words say Private hides the overlay in a window or tab share only.
 */
import { describe, expect, it } from 'vitest';
import type { CompactState } from '@/core/live/liveChannel';
import {
  FRESH_NOTICE_MS,
  HEADPHONES_TEXT,
  LISTENING_TEXT,
  PRIVATE_OFF_CALL_TEXT,
  PRIVATE_OFF_CALL_TEXT_MAC,
  SILENT_TEXT,
  statusMessage,
  VOICE_MODE_TEXT,
  VOICE_PAUSED_TEXT,
} from '@/features/live/overlay/statusLine';

/** A call's overlay state with nothing to say. */
const QUIET: CompactState = {
  audio: { you: true, them: true },
  chips: [],
  answer: null,
  index: -1,
  total: 0,
  answering: false,
  capturing: false,
  notice: null,
  ended: false,
};

describe('statusMessage', () => {
  it('says nothing for a quiet call, before the live page answers, and after the call ended', () => {
    expect(statusMessage(QUIET, false)).toBeNull();
    expect(statusMessage(null, false)).toBeNull();
    expect(statusMessage({ ...QUIET, ended: true, notice: 'x' }, true)).toBeNull();
  });

  it('ADR-0151: "Transcription stopped — Reconnect" comes first, and its button reconnects', () => {
    const message = statusMessage(
      {
        ...QUIET,
        hygiene: 'paused',
        notice: 'Already answering…',
        noticeAt: Date.now(),
        callNotice: {
          kind: 'transcription-stopped',
          text: 'Transcription stopped — Reconnect',
          detail: 'Reconnect to continue.',
        },
      },
      true,
    );
    expect(message).toMatchObject({
      key: 'transcription-stopped',
      text: 'Transcription stopped — Reconnect',
      tone: 'alert',
      action: { kind: 'command', command: { type: 'reconnect' }, label: 'Reconnect' },
    });
  });

  it('shows "Can\'t hear the other side" with Choose audio source, and the microphone\'s own', () => {
    const them = statusMessage(
      {
        ...QUIET,
        callNotice: {
          kind: 'them-silent',
          text: "We can't hear the other side — check the audio source.",
          detail: 'Share the meeting tab.',
          action: { list: 'audio', label: 'Choose audio source' },
        },
      },
      false,
    );
    expect(them).toMatchObject({
      key: 'them-silent',
      text: SILENT_TEXT.them,
      tone: 'alert',
      detail: 'Share the meeting tab.',
      action: { kind: 'list', list: 'audio', label: 'Choose audio source' },
    });
    const you = statusMessage(
      {
        ...QUIET,
        callNotice: {
          kind: 'mic-silent',
          text: "We can't hear your microphone — check the 🎤 picker.",
          detail: '',
          action: { list: 'mic', label: 'Choose microphone' },
        },
      },
      false,
    );
    expect(you).toMatchObject({ text: SILENT_TEXT.you, action: { kind: 'list', list: 'mic' } });
  });

  it('shows the headphones hint with OK, and the voice question listening with Cancel', () => {
    expect(statusMessage({ ...QUIET, headphonesHint: true }, false)).toMatchObject({
      text: HEADPHONES_TEXT,
      action: { kind: 'command', command: { type: 'headphones-seen' }, label: 'OK' },
    });
    expect(statusMessage({ ...QUIET, dictating: true }, false)).toMatchObject({
      key: 'listening',
      text: LISTENING_TEXT,
      action: { kind: 'command', command: { type: 'voice-cancel' }, label: 'Cancel' },
    });
  });

  it('puts the most important message first', () => {
    const everything: CompactState = {
      ...QUIET,
      hygiene: 'paused',
      dictating: true,
      callNotice: {
        kind: 'them-silent',
        text: 'x',
        detail: '',
        action: { list: 'audio', label: 'Choose audio source' },
      },
      answerKeyTaken: 'Ctrl+Enter',
      dictationNotice: 'Nothing heard',
      notice: 'Nothing to answer yet',
      headphonesHint: true,
    };
    const order: string[] = [];
    let state: CompactState = everything;
    let privateOff = true;
    for (let step = 0; step < 12; step += 1) {
      const message = statusMessage(state, privateOff);
      if (!message) break;
      order.push(message.key);
      // Take that message away and look again.
      if (message.key === 'paused' || message.key === 'still-here')
        state = { ...state, hygiene: 'ok' };
      else if (message.key === 'listening') state = { ...state, dictating: false };
      else if (message.key === 'them-silent' || message.key === 'call-notice') {
        const { callNotice: _gone, ...rest } = state;
        state = rest;
      } else if (message.key === 'answer-key') {
        const { answerKeyTaken: _gone, ...rest } = state;
        state = rest;
      } else if (message.key === 'private-off') privateOff = false;
      else if (message.key === 'voice-notice') state = { ...state, dictationNotice: null };
      else if (message.key === 'notice') state = { ...state, notice: null };
      else if (message.key === 'headphones') state = { ...state, headphonesHint: false };
    }
    expect(order).toEqual([
      'paused',
      'listening',
      'them-silent',
      'answer-key',
      'private-off',
      'voice-notice',
      'notice',
      'headphones',
    ]);
  });

  it('shows a call notice without a button quietly (catching up, cloud transcription)', () => {
    expect(
      statusMessage(
        {
          ...QUIET,
          callNotice: { kind: 'catching-up', text: 'Catching up', detail: 'Close busy apps.' },
        },
        false,
      ),
    ).toEqual({
      key: 'call-notice',
      text: 'Catching up',
      tone: 'muted',
      detail: 'Close busy apps.',
    });
  });

  it('ADR-0085: Private off during a call: an amber line with Turn on, after the call notices', () => {
    expect(statusMessage(QUIET, false, true)).toEqual({
      key: 'private-off-call',
      text: PRIVATE_OFF_CALL_TEXT,
      tone: 'warning',
      action: { kind: 'private', label: 'Turn on' },
    });
    // The recording warning comes first; a call notice too.
    expect(statusMessage({ ...QUIET, recording: undefined }, true, true)?.key).toBe('private-off');
    expect(
      statusMessage(
        {
          ...QUIET,
          callNotice: { kind: 'catching-up', text: 'Catching up', detail: 'Close busy apps.' },
        },
        false,
        true,
      )?.key,
    ).toBe('call-notice');
    // Not after the call ended; not with Private on.
    expect(statusMessage({ ...QUIET, ended: true }, false, true)).toBeNull();
    expect(statusMessage(QUIET, false, false)).toBeNull();
  });

  it('ADR-0120 §4: on a Mac a screen recording says the windows are in it, amber, with no Turn on', () => {
    expect(statusMessage(QUIET, true, false, true)).toEqual({
      key: 'private-off',
      text: "On a Mac, Paramount AI's windows appear in this recording, even with Private on",
      tone: 'warning',
    });
    // Windows keeps the alert with its fix.
    expect(statusMessage(QUIET, true, false, false)).toMatchObject({
      tone: 'alert',
      action: { kind: 'private', label: 'Turn on' },
    });
  });

  it('ADR-0120: on a Mac the Private line says it hides the overlay in a window or tab share only', () => {
    expect(statusMessage(QUIET, false, true, true)).toEqual({
      key: 'private-off-call',
      text: PRIVATE_OFF_CALL_TEXT_MAC,
      tone: 'warning',
      action: { kind: 'private', label: 'Turn on' },
    });
    expect(PRIVATE_OFF_CALL_TEXT_MAC).toBe(
      'Private is off. On a Mac, Private hides the overlay when you share a window or tab, not your entire screen.',
    );
    // Windows (and a browser) keep their words.
    expect(statusMessage(QUIET, false, true, false)?.text).toBe(
      'Private is off: the overlay shows in screen shares',
    );
  });
});

describe('the rename offer (ADR-0093)', () => {
  it('offers "Rename Them to Sarah?" with Rename and Not now, after every warning', () => {
    const offer = statusMessage({ ...QUIET, themName: 'Them', nameOffer: 'Sarah' }, false);
    expect(offer).toMatchObject({
      key: 'rename-them',
      text: 'Rename Them to Sarah?',
      tone: 'offer',
      action: { kind: 'command', command: { type: 'rename-them', name: 'Sarah' }, label: 'Rename' },
      dismiss: { command: { type: 'dismiss-name' }, label: 'Not now' },
    });
    // Says the interview fallback when that is the label now.
    expect(
      statusMessage({ ...QUIET, themName: 'Interviewer', nameOffer: 'Sarah' }, false)?.text,
    ).toBe('Rename Interviewer to Sarah?');
    // A warning still comes first.
    expect(statusMessage({ ...QUIET, nameOffer: 'Sarah' }, true)?.key).toBe('private-off');
    expect(statusMessage({ ...QUIET, nameOffer: 'Sarah', ended: true }, false)).toBeNull();
  });
});

describe('Voice mode on the status line (ADR-0095)', () => {
  it('says the user is talking to Paramount AI, with Turn off', () => {
    const message = statusMessage({ ...QUIET, voiceMode: 'listening' }, false);
    expect(message?.key).toBe('voice-mode');
    expect(message?.text).toBe(VOICE_MODE_TEXT);
    expect(VOICE_MODE_TEXT).toBe(
      "Talking to Paramount AI — your words aren't sent to the interviewer transcript",
    );
    expect(message?.action).toEqual({
      kind: 'command',
      command: { type: 'voice-mode', on: false },
      label: 'Turn off',
    });
  });

  it('says when it is paused while they speak', () => {
    const message = statusMessage({ ...QUIET, voiceMode: 'paused' }, false);
    expect(message?.text).toBe(VOICE_PAUSED_TEXT);
    expect(message?.tone).toBe('muted');
  });

  it('says nothing when off, and gives way to a silent microphone', () => {
    expect(statusMessage({ ...QUIET, voiceMode: 'off' }, false)).toBeNull();
    const silent = statusMessage(
      {
        ...QUIET,
        voiceMode: 'listening',
        callNotice: { kind: 'mic-silent', text: 'x' } as CompactState['callNotice'],
      },
      false,
    );
    expect(silent?.key).toBe('mic-silent');
  });
});

describe('ADR-0101: where the voice shortcut works', () => {
  it('adds the browser hint to "Listening…", and nothing on the desktop app', () => {
    const base = { ...QUIET, dictating: true };
    expect(statusMessage(base, false)?.text).toBe(LISTENING_TEXT);
    const hint =
      'Voice shortcut works everywhere in the desktop app; in the browser, keep this tab in front.';
    expect(statusMessage({ ...base, voiceShortcutHint: hint }, false)?.text).toBe(
      `${LISTENING_TEXT} ${hint}`,
    );
  });
});

describe('statusMessage: a fresh press notice comes first (ADR-0148)', () => {
  const silentThem = {
    kind: 'them-silent' as const,
    text: 'x',
    detail: 'y',
    action: { list: 'audio' as const, label: 'Choose audio source' },
  };

  it('shows a press notice from the last few seconds ahead of a lasting call notice', () => {
    const state: CompactState = {
      ...QUIET,
      callNotice: silentThem,
      notice: 'Nothing new to answer.',
      noticeAt: 10_000,
    };
    const fresh = statusMessage(state, false, false, false, 10_000 + FRESH_NOTICE_MS - 1);
    expect(fresh?.text).toBe('Nothing new to answer.');
    expect(fresh?.key).toBe('notice-10000');
    // Once it is no longer fresh, the lasting message is back on top.
    expect(statusMessage(state, false, false, false, 10_000 + FRESH_NOTICE_MS)?.key).toBe(
      'them-silent',
    );
  });

  it('gives a second press that ends the same way a new line (a new key), and still yields to a paused call', () => {
    const first = statusMessage(
      { ...QUIET, notice: 'Already answering.', noticeAt: 1_000 },
      false,
      false,
      false,
      1_500,
    );
    const second = statusMessage(
      { ...QUIET, notice: 'Already answering.', noticeAt: 3_000 },
      false,
      false,
      false,
      3_100,
    );
    expect(first?.key).not.toBe(second?.key);
    const paused = statusMessage(
      { ...QUIET, hygiene: 'paused', notice: 'Already answering.', noticeAt: 3_000 },
      false,
      false,
      false,
      3_100,
    );
    expect(paused?.key).toBe('paused');
  });
});

describe('statusMessage: key apps on a Mac (ADR-0149)', () => {
  it('names the apps that may take the Answer key, after a key another app holds', () => {
    const one = statusMessage({ ...QUIET, keyApps: ['ParakeetAI'] }, false, false, true, 0);
    expect(one?.key).toBe('key-apps');
    expect(one?.text).toMatch(/^ParakeetAI is open and may take /);
    const two = statusMessage(
      { ...QUIET, keyApps: ['ParakeetAI', 'Raycast'] },
      false,
      false,
      true,
      0,
    );
    expect(two?.text).toMatch(/^ParakeetAI and Raycast are open and may take /);
    const taken = statusMessage(
      { ...QUIET, keyApps: ['Raycast'], answerKeyTaken: '⌘ ↵' },
      false,
      false,
      true,
      0,
    );
    expect(taken?.key).toBe('answer-key');
  });
});
