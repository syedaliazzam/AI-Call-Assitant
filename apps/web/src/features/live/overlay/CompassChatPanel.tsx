/**
 * File: apps/web/src/features/live/overlay/CompassChatPanel.tsx
 * Purpose: The polished manual Compass private side-chat panel (ADR-0180). The text being typed stays in this
 *          panel and is copied to the call window after a pause or when the panel closes; each failure has its
 *          own sentence and code, with Retry only where asking again can help; every line of a reply is shown.
 *          ADR-0182 (C-20): the messages are a polite live log, the failure an alert, the box has a label and every
 *          control a visible keyboard focus ring. ADR-0187: the header shows the call status (dot, level and reason)
 *          under its title, in the same 44 px header. ADR-0196: a small icon button in the input bar
 *          (./CompassModelPicker.tsx) picks the side chat's Claude model (Opus 5.6 by default, ADR-0200), from the next
 *          question. ADR-0199: from top to bottom the header, the messages (all the room that is left), the five quick
 *          questions (buttons, and Ctrl+1 to Ctrl+5 / ⌘1 to ⌘5 while the panel has the focus) and a one-line input bar
 *          that grows to three lines. The panel is a size container, so it tightens by its own width and height.
 *          ADR-0201: in the desktop app the same keys work from any app while the panel is open and Compass is usable
 *          (./useCompassQuickKeys.ts); a press asks as the button does, and nothing while a reply streams.
 * Used by: src/features/live/CompactView.tsx
 * Depends on: @kite/shared, React, src/core/compass/callStatus.ts, src/core/compass/quickQuestions.ts,
 *             src/platform/keymap.ts (compassQuickNumber), src/ui/Tooltip.tsx, ./CompassStatusPill.tsx (useStatusNow),
 *             ./CompassModelPicker.tsx, ./parts.tsx (ownResizeObserver), ./useCompassQuickKeys.ts
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md, ADR-0187, ADR-0196, ADR-0199, ADR-0201
 */
'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  COMPASS_CHAT_DEFAULT_MODEL,
  COMPASS_LIMITS,
  hotkeyLabel,
  type CompassChatFailure,
  type CompassChatModel,
  type CompassChatMessage,
  type CompassChatState,
} from '@kite/shared';
import { callStatusLook, callStatusView } from '@/core/compass/callStatus';
import { COMPASS_QUICK_QUESTIONS } from '@/core/compass/quickQuestions';
import { compassQuickNumber } from '@/platform/keymap';
import { Tooltip } from '@/ui/Tooltip';
import { CompassModelPicker } from './CompassModelPicker';
import { useStatusNow } from './CompassStatusPill';
import { ownResizeObserver } from './parts';
import { useCompassQuickKeys } from './useCompassQuickKeys';

/**
 * How long typing must pause before the draft is copied to the call window, ms. Each keystroke stays in this
 * panel (ADR-0180 fixes, C-07): before, every keystroke went to the call window and back, and fast typing lost
 * letters. The draft is also copied at once when the panel closes or swaps with Transcript.
 */
export const DRAFT_SYNC_MS = 300;

/**
 * ADR-0201: the shortest time between two quick questions asked by key, ms. The reply's "streaming" state needs a
 * moment to come back from the call page; a held key repeats faster than that.
 */
export const QUICK_KEY_GAP_MS = 800;

/**
 * What the panel says for each failure (ADR-0180 fixes, C-05), and whether asking again can help: only a busy,
 * broken or silent reply can clear by itself. The short code is shown after the sentence.
 */
export const FAILURE_TEXT: Readonly<Record<CompassChatFailure, { text: string; retry: boolean }>> =
  {
    disabled: { text: 'Compass is off for this account or not set up.', retry: false },
    limit: { text: "Today's Compass limit is reached.", retry: false },
    unauthorized: { text: 'Sign in again to use Compass.', retry: false },
    bad_request: { text: 'Compass could not read this call. Please report it.', retry: false },
    internal: { text: 'Compass had a problem on the server.', retry: true },
    retry_later: { text: 'Compass is busy or could not answer.', retry: true },
    network: { text: 'No connection to Compass.', retry: true },
    timeout: { text: 'Compass took too long to answer.', retry: true },
    empty: { text: 'Compass gave an empty answer.', retry: true },
  };

/** ADR-0199: how far from the latest reply (px) still counts as looking at it, so the panel keeps following it. */
const FOLLOW_SLACK = 12;

/** ADR-0182 (C-20): the app's visible keyboard focus ring (as elsewhere in the call UI); no other visual change. */
const FOCUS = 'focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]';

/**
 * ADR-0199: the call bars' nearly solid pill behind the header's small text and the quick buttons. Straight on the
 * see-through panel they could not be read over a window as bright (or, in light mode, as dark) as the text.
 */
const BACKED = 'bg-ui-pill text-ui-text';

/**
 * ADR-0199: the same pill behind a message, only as wide as its words, so the panel stays see-through around it. Its
 * edge is a shadow, which takes no room: no text moves.
 */
const BACKED_MESSAGE =
  'w-fit max-w-full rounded-sm bg-ui-pill [box-shadow:0_0_0_5px_var(--ui-pill)]';

/** A numbered line ("1. …" or "1) …"). */
const NUMBERED = /^\s*\d+[.)]\s+/;

/**
 * A reply: every line is shown (ADR-0180 fixes, C-13); a run of numbered lines is a list in its place.
 *
 * @param props.message The reply.
 * @param props.onMore  Asks for more detail.
 * @returns The reply.
 * Called from: CompassChatPanel
 */
function Reply({ message, onMore }: { message: CompassChatMessage; onMore: () => void }) {
  // Groups the lines in order: plain text, and lists of consecutive numbered lines.
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of message.text.split('\n')) {
    const list = NUMBERED.test(line);
    const last = blocks[blocks.length - 1];
    if (last && last.list === list) last.lines.push(list ? line.replace(NUMBERED, '') : line);
    else blocks.push({ list, lines: [list ? line.replace(NUMBERED, '') : line] });
  }
  return (
    <div className="space-y-1">
      {blocks.map((block, index) =>
        block.list ? (
          <ol key={`${index}-list`} className="list-decimal space-y-1 pl-5">
            {block.lines.map((line, at) => (
              <li key={`${at}-${line}`}>{line}</li>
            ))}
          </ol>
        ) : (
          <p key={`${index}-text`} className="whitespace-pre-wrap">
            {block.lines.join('\n')}
          </p>
        ),
      )}
      {message.cut && (
        <p className="text-xs text-ui-muted">(Answer cut short at its length limit.)</p>
      )}
      <button type="button" className={`text-xs text-ui-muted underline ${FOCUS}`} onClick={onMore}>
        More detail
      </button>
    </div>
  );
}

/**
 * ADR-0199: where the messages should be scrolled to: the end, or the top of the newest reply when that reply is
 * taller than the room, so its first line (what to say) never scrolls away while the rest streams in.
 *
 * @param box   The messages' scroll area.
 * @param reply The newest reply, or null when the last message is not a reply.
 * @returns The scroll position.
 * Called from: follow(), CompassChatPanel (whether the user has scrolled up)
 */
function latestTop(box: HTMLElement, reply: HTMLElement | null): number {
  const end = box.scrollHeight - box.clientHeight;
  if (!reply) return end;
  const top = reply.getBoundingClientRect().top - box.getBoundingClientRect().top;
  return Math.max(0, Math.min(end, box.scrollTop + top - FOLLOW_SLACK));
}

/**
 * ADR-0199: shows the latest reply. It only moves on: a reader already further down the reply is left there.
 *
 * @param box   The messages' scroll area, or null before it is drawn.
 * @param reply The newest reply, or null.
 * Called from: CompassChatPanel (new words, a changed size, "Jump to latest")
 */
function follow(box: HTMLElement | null, reply: HTMLElement | null): void {
  if (box) box.scrollTop = Math.max(box.scrollTop, latestTop(box, reply));
}

/**
 * Renders Compass: the header, the messages, the quick questions and the input bar, with a retained draft.
 *
 * @param props.state     The chat as the call window holds it.
 * @param props.onMessage Sends a question.
 * @param props.onDraft   Copies the unsent text to the call window.
 * @param props.onClear   Empties the chat.
 * @param props.onClose   Closes the panel.
 * @param props.onRetry   Asks the failed question again.
 * @param props.onModel   Picks the model.
 * @param props.mac       True on macOS.
 * @returns The Compass side-chat panel.
 * Called from: CompactView
 */
export function CompassChatPanel({
  state,
  onMessage,
  onDraft,
  onClear,
  onClose,
  onRetry,
  onModel,
  mac = false,
}: {
  state: CompassChatState;
  onMessage: (question: string) => void;
  onDraft: (draft: string) => void;
  onClear: () => void;
  onClose: () => void;
  onRetry: () => void;
  /** ADR-0196: picks the side chat's model; without it (an older call window) no selector is shown. */
  onModel?: ((model: CompassChatModel) => void) | undefined;
  /** ADR-0199: True on macOS: the quick questions' keys are ⌘1 to ⌘5 there (Ctrl+1 to Ctrl+5 elsewhere). */
  mac?: boolean;
}) {
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  // ADR-0196: the model shown at once when picked; the call window's state confirms it a moment later.
  const [picked, setPicked] = useState<CompassChatModel | null>(null);
  const [seenModel, setSeenModel] = useState(state.model);
  if (state.model !== seenModel) {
    // The call window has caught up (or another window changed it): follow its state again (set while rendering,
    // as React advises for state that follows a prop).
    setSeenModel(state.model);
    setPicked(null);
  }
  const shownModel = picked ?? state.model ?? COMPASS_CHAT_DEFAULT_MODEL;
  const scroll = useRef<HTMLDivElement>(null);
  const newestReply = useRef<HTMLDivElement>(null);
  const previousCount = useRef(state.messages.length);
  // ADR-0199: the messages follow the latest reply until the user scrolls up to read an earlier one.
  const following = useRef(true);
  const [scrolledUp, setScrolledUp] = useState(false);
  // The text being typed lives here; the call window gets a copy (see DRAFT_SYNC_MS).
  const [draft, setLocalDraft] = useState(state.draft);
  const synced = useRef(state.draft);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ draft, onDraft });
  useEffect(() => {
    latest.current = { draft, onDraft };
  });
  /** Copies the draft to the call window now, when it changed. */
  const flush = () => {
    clearTimeout(pending.current);
    pending.current = undefined;
    const { draft: text, onDraft: copy } = latest.current;
    if (text !== synced.current) {
      synced.current = text;
      copy(text);
    }
  };
  /**
   * Keeps a new draft here and copies it after a pause.
   *
   * @param text The whole text in the box.
   */
  const changeDraft = (text: string) => {
    setLocalDraft(text);
    latest.current = { ...latest.current, draft: text };
    clearTimeout(pending.current);
    pending.current = setTimeout(flush, DRAFT_SYNC_MS);
  };
  useEffect(() => {
    input.current?.focus();
    // Swapping with Transcript unmounts the panel: the draft is copied first, so it is there on the way back.
    return () => flush();
  }, []);
  // Before the browser draws, so a streaming reply never flickers below the edge.
  useLayoutEffect(() => {
    // A new question always brings the panel back to the latest reply.
    if (state.messages.length > previousCount.current) following.current = true;
    previousCount.current = state.messages.length;
    if (following.current) follow(scroll.current, newestReply.current);
  }, [state.messages, state.status]);
  useEffect(() => {
    // The room changes too: the panel is resized, the buttons wrap, or the input bar grows.
    const box = scroll.current;
    const Observer = box ? ownResizeObserver(box) : undefined;
    if (!box || !Observer) return;
    const observer = new Observer(() => {
      if (following.current) follow(box, newestReply.current);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const send = (text: string) => {
    if (text.trim() && state.status !== 'streaming') onMessage(text);
  };
  // ADR-0201: when a quick question was last asked by key (performance.now()). The reply's "streaming" state comes
  // back from the call page a moment later, so a second press (a held key, or the same press heard twice) in that
  // moment is dropped here.
  const lastQuickAt = useRef(-Infinity);
  /**
   * ADR-0201: whether a quick-question key comes too soon after the last one; records it when it does not.
   *
   * @returns True to drop this press.
   */
  const quickTooSoon = () => {
    const now = performance.now();
    if (now - lastQuickAt.current < QUICK_KEY_GAP_MS) return true;
    lastQuickAt.current = now;
    return false;
  };
  /** Sends what is typed and empties the box and the call window's copy. */
  const sendDraft = () => {
    if (!draft.trim() || state.status === 'streaming' || !state.enabled) return;
    const text = draft;
    changeDraft('');
    flush();
    send(text);
  };
  // An unknown code (a call window on another version) reads as the general, retryable failure.
  const failure =
    state.status === 'error'
      ? (FAILURE_TEXT[state.error ?? 'retry_later'] ?? FAILURE_TEXT.retry_later)
      : null;
  // ADR-0187: the call status line in the header (nothing before the first status, or when Compass is off).
  const now = useStatusNow(state.callStatus?.updatedAt);
  const statusView = callStatusView(state, now);
  const statusLook =
    statusView.kind === 'hidden' || statusView.kind === 'ask' ? null : callStatusLook(statusView);
  const statusText = statusLook
    ? [statusLook.word, statusView.kind === 'level' ? statusView.reason : '', statusLook.age]
        .filter(Boolean)
        .join(' · ')
    : '';
  const jumpToLatest = () => {
    following.current = true;
    follow(scroll.current, newestReply.current);
    setScrolledUp(false);
  };
  /**
   * ADR-0199: the quick questions' keys. React calls this only for presses inside the panel, so the keys do nothing
   * while the focus is anywhere else.
   *
   * @param event The key press.
   */
  const onQuickKey = (event: KeyboardEvent<HTMLElement>) => {
    const number = compassQuickNumber(event.nativeEvent, mac);
    const quick = number === null ? undefined : COMPASS_QUICK_QUESTIONS[number - 1];
    if (!quick) return;
    // Also for a held key or a busy panel: a browser would change tabs on it.
    event.preventDefault();
    if (event.repeat || quickTooSoon()) return;
    // A focused quick button is about to be disabled, which would drop the focus and, with it, these keys.
    input.current?.focus();
    send(quick.question);
  };
  /**
   * ADR-0201: a quick-question key held by the desktop app from any app (the meeting keeps the keyboard). It asks the
   * same question the button does, through the same send(); nothing while a reply streams or Compass is not usable.
   * The focus is left where it is: the meeting keeps the keyboard.
   *
   * @param number The question's number, 1 to 5.
   */
  const onGlobalQuick = (number: number) => {
    const quick = COMPASS_QUICK_QUESTIONS[number - 1];
    if (!quick || !state.enabled || state.status === 'streaming' || quickTooSoon()) return;
    send(quick.question);
  };
  useCompassQuickKeys(state.enabled, onGlobalQuick);
  return (
    <section
      ref={panel}
      // Focusable by a click (not by Tab), so a click anywhere in the panel is enough for the quick questions' keys.
      tabIndex={-1}
      onKeyDown={onQuickKey}
      // A size container ("compass"): its parts below tighten by the panel's own width and height, never the window's.
      className="flex min-h-0 flex-1 flex-col bg-ui-surface/95 outline-none [container:compass/size]"
      aria-label="Compass private coach"
    >
      {/* ADR-0199: on a short panel (260 px or less) the status sits beside the title in a 32 px header. */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-ui-border px-3 [@container_compass_(max-height:260px)]:h-8">
        <div className="flex min-w-0 flex-col justify-center leading-tight [@container_compass_(max-height:260px)]:flex-row [@container_compass_(max-height:260px)]:items-center [@container_compass_(max-height:260px)]:gap-2">
          <div className="shrink-0">
            <strong>Compass</strong>
            <span
              className={`ml-2 rounded-full px-1.5 py-px text-xs [@container_compass_(max-height:260px)]:hidden ${BACKED}`}
            >
              Private side chat
            </span>
          </div>
          {statusLook && (
            <p
              className={`flex min-w-0 items-center gap-1.5 text-[11px] ${statusLook.text}`}
              data-compass-status-line=""
              data-tip={statusText}
            >
              <span
                aria-hidden="true"
                className={`size-2 shrink-0 rounded-full ${statusLook.dot}`}
              />
              {/* The words carry the meaning; screen readers hear them with a short lead-in. */}
              <span className="truncate">
                <span className="sr-only">Call status: </span>
                {statusText}
              </span>
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className={`rounded-full px-2 py-0.5 text-xs hover:bg-ui-pill-hover ${BACKED} ${FOCUS}`}
            onClick={() => {
              changeDraft('');
              flush();
              setScrolledUp(false);
              onClear();
            }}
            disabled={!state.messages.length}
          >
            Clear
          </button>
          <button
            type="button"
            className={`rounded px-2 py-0.5 hover:bg-ui-pill-hover ${BACKED} ${FOCUS}`}
            onClick={() => {
              flush();
              onClose();
            }}
            aria-label="Close Compass"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      </header>
      <div
        ref={scroll}
        // ADR-0182 (C-20): new messages are read out politely; while a reply streams it is read once complete.
        role="log"
        aria-live="polite"
        aria-label="Compass messages"
        aria-busy={state.status === 'streaming'}
        onScroll={(event) => {
          const element = event.currentTarget;
          following.current =
            element.scrollTop >= latestTop(element, newestReply.current) - FOLLOW_SLACK;
          setScrolledUp(!following.current);
        }}
        // ADR-0199: all the room the header and the input bar leave, and never under 64 px (three lines).
        className="min-h-16 flex-1 space-y-3 overflow-y-auto p-3 text-sm [scrollbar-gutter:stable] [@container_compass_(max-height:260px)]:py-1.5"
      >
        {state.noTranscript && (
          <p className="rounded bg-ui-pill p-2 text-ui-muted">
            No transcript yet. Ask Compass how to open the conversation.
          </p>
        )}
        {!state.messages.length && !state.noTranscript && (
          <p className={`text-ui-muted ${BACKED_MESSAGE}`}>
            Ask what has been covered, what remains unclear, or what to ask next.
          </p>
        )}
        {state.messages.map((message, index) =>
          message.role === 'assistant' ? (
            <div
              key={`${index}-${message.role}`}
              ref={index === state.messages.length - 1 ? newestReply : undefined}
              className={`text-ui-you ${BACKED_MESSAGE}`}
            >
              <span className="mr-2 text-xs font-semibold text-ui-muted">Compass</span>
              {message.text ? (
                <Reply message={message} onMore={() => send('Go into more detail on that.')} />
              ) : state.status === 'streaming' ? (
                'Thinking…'
              ) : null}
            </div>
          ) : (
            <p
              key={`${index}-${message.role}`}
              className={`whitespace-pre-wrap text-ui-text ${BACKED_MESSAGE}`}
            >
              <span className="mr-2 text-xs font-semibold text-ui-muted">You</span>
              {message.text}
            </p>
          ),
        )}
        {failure && (
          <div className="flex items-center gap-2 text-ui-danger" data-compass-error="">
            <span role="alert">
              {failure.text}{' '}
              <span className="text-xs opacity-70">({state.error ?? 'retry_later'})</span>
            </span>
            {failure.retry && (
              <button type="button" className={`underline ${FOCUS}`} onClick={onRetry}>
                Retry
              </button>
            )}
          </div>
        )}
        {scrolledUp && (
          <button
            type="button"
            className={`sticky bottom-1 left-1/2 rounded-full bg-ui-overlay-button px-2 py-1 text-xs text-ui-text shadow ${FOCUS}`}
            onClick={jumpToLatest}
          >
            Jump to latest
          </button>
        )}
      </div>
      {/* ADR-0199: the quick questions, then the input bar, always whole at the bottom. */}
      <div className="flex shrink-0 flex-col gap-2 border-t border-ui-border p-2 [@container_compass_(max-height:260px)]:gap-1 [@container_compass_(max-height:260px)]:p-1">
        <div
          role="group"
          aria-label="Quick questions"
          data-compass-quick=""
          className="flex flex-wrap gap-1"
        >
          {COMPASS_QUICK_QUESTIONS.map(({ id, label, question, accelerator }) => {
            const keys = hotkeyLabel(accelerator, mac);
            return (
              <Tooltip key={id} content={`${label} (${keys})`}>
                <button
                  type="button"
                  aria-label={`${label} (${keys})`}
                  aria-keyshortcuts={accelerator.replace(
                    'CommandOrControl',
                    mac ? 'Meta' : 'Control',
                  )}
                  data-quick={id}
                  className={`inline-flex h-6.5 items-center gap-1 rounded-full border border-ui-border px-2 text-xs whitespace-nowrap hover:bg-ui-pill-hover @max-[360px]/compass:px-1.5 [@container_compass_(max-height:260px)]:h-5.5 ${BACKED} ${FOCUS}`}
                  onClick={(event) => {
                    // The button is disabled while the reply streams, which would drop the focus. A keyboard press
                    // (detail 0) goes on in the question box; a click leaves it on the panel, and the overlay then
                    // gives the keyboard back to the meeting as after any click (CompactView.tsx).
                    if (event.detail === 0) input.current?.focus();
                    else panel.current?.focus({ preventScroll: true });
                    send(question);
                  }}
                  disabled={state.status === 'streaming'}
                >
                  {label}
                  {/* The key, where all five fit in one row with it; the tooltip always has it. */}
                  <span
                    aria-hidden="true"
                    className="hidden text-[10px] opacity-70 @min-[500px]/compass:inline"
                  >
                    {keys}
                  </span>
                </button>
              </Tooltip>
            );
          })}
        </div>
        <form
          // Inset on both sides: the panel's two bottom resize grips are drawn over its last 24 px. Positioned: the
          // model menu opens above it, inside the panel.
          className="relative flex items-end gap-1.5 px-5 [@container_compass_(max-height:260px)]:px-6"
          onSubmit={(event) => {
            event.preventDefault();
            sendDraft();
          }}
        >
          {/* ADR-0182 (C-20): a real label for screen readers; the placeholder stays the visible hint. */}
          <label htmlFor={inputId} className="sr-only">
            Ask Compass privately
          </label>
          <textarea
            id={inputId}
            ref={input}
            value={draft}
            onChange={(event) => changeDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                flush();
                onClose();
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                sendDraft();
              }
            }}
            rows={1}
            // The overlay channel refuses a longer question or draft (liveChannel.ts isCommand).
            maxLength={COMPASS_LIMITS.chatQuestion}
            disabled={!state.enabled}
            // ADR-0199: read-only, not disabled, while a reply streams: a disabled box loses the focus, and the quick
            // questions' keys and the next question would need a click first.
            readOnly={state.status === 'streaming'}
            placeholder="Ask Compass privately…"
            // One line, growing with its text to three (less on a short panel), then it scrolls. Empty, it keeps one
            // line whatever the placeholder's length.
            className={`max-h-[min(4.5rem,calc(100cqh-10rem))] min-h-8 min-w-0 flex-1 resize-none rounded border border-ui-border bg-ui-field px-2 py-[5px] text-sm leading-5 text-ui-text outline-none placeholder:overflow-hidden placeholder:text-ui-muted placeholder:text-ellipsis placeholder:whitespace-nowrap focus-visible:[box-shadow:var(--k-focus)] ${draft ? '[field-sizing:content]' : 'overflow-hidden'}`}
          />
          {onModel && (
            // ADR-0196: the side chat's Claude model, from the next question (a reply in progress keeps its own).
            <CompassModelPicker
              model={shownModel}
              disabled={!state.enabled}
              onSelect={(next) => {
                setPicked(next);
                onModel(next);
              }}
              onPicked={() => input.current?.focus()}
            />
          )}
          <button
            type="submit"
            disabled={!draft.trim() || !state.enabled || state.status === 'streaming'}
            className={`h-8 shrink-0 rounded bg-ui-you px-3 text-sm text-black disabled:opacity-40 ${FOCUS}`}
          >
            Ask
          </button>
        </form>
      </div>
    </section>
  );
}
