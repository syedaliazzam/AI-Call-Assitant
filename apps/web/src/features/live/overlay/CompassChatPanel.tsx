/**
 * File: apps/web/src/features/live/overlay/CompassChatPanel.tsx
 * Purpose: The polished manual Compass private side-chat panel (ADR-0180). The text being typed stays in this
 *          panel and is copied to the call window after a pause or when the panel closes; each failure has its
 *          own sentence and code, with Retry only where asking again can help; every line of a reply is shown.
 *          ADR-0182 (C-20): the messages are a polite live log, the failure an alert, the box has a label and every
 *          control a visible keyboard focus ring. ADR-0187: the header shows the call status (dot, level and reason)
 *          under its title, in the same 44 px header. ADR-0196: a small selector in the input bar picks the
 *          side chat's Claude model (Opus 5.5 by default), from the next question.
 * Used by: src/features/live/CompactView.tsx
 * Depends on: @kite/shared, React, src/core/compass/callStatus.ts, ./CompassStatusPill.tsx (useStatusNow)
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md, ADR-0187, ADR-0196
 */
'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  COMPASS_CHAT_DEFAULT_MODEL,
  COMPASS_CHAT_MODEL_LABELS,
  COMPASS_CHAT_MODELS,
  COMPASS_LIMITS,
  isCompassChatModel,
  type CompassChatFailure,
  type CompassChatModel,
  type CompassChatMessage,
  type CompassChatState,
} from '@kite/shared';
import { callStatusLook, callStatusView } from '@/core/compass/callStatus';
import { useStatusNow } from './CompassStatusPill';

const CHIPS = [
  ['Goals', 'What are the goals of this call?'],
  ['Progress', 'How is the call progressing?'],
  ["What's left", 'What is still missing or unclear?'],
  ['Next question', 'What should I ask next?'],
] as const;

/**
 * How long typing must pause before the draft is copied to the call window, ms. Each keystroke stays in this
 * panel (ADR-0180 fixes, C-07): before, every keystroke went to the call window and back, and fast typing lost
 * letters. The draft is also copied at once when the panel closes or swaps with Transcript.
 */
export const DRAFT_SYNC_MS = 300;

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

/** ADR-0182 (C-20): the app's visible keyboard focus ring (as elsewhere in the call UI); no other visual change. */
const FOCUS = 'focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]';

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
 * Renders Compass with stable header/input geometry and retained draft state.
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
}: {
  state: CompassChatState;
  onMessage: (question: string) => void;
  onDraft: (draft: string) => void;
  onClear: () => void;
  onClose: () => void;
  onRetry: () => void;
  /** ADR-0196: picks the side chat's model; without it (an older call window) no selector is shown. */
  onModel?: ((model: CompassChatModel) => void) | undefined;
}) {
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
  const previousCount = useRef(state.messages.length);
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
  useEffect(() => {
    if (state.messages.length > previousCount.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
    previousCount.current = state.messages.length;
  }, [state.messages.length]);
  const send = (text: string) => {
    if (text.trim() && state.status !== 'streaming') onMessage(text);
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
    if (!scroll.current) return;
    scroll.current.scrollTop = scroll.current.scrollHeight;
    setScrolledUp(false);
  };
  return (
    <section
      className="flex min-h-0 flex-1 flex-col bg-ui-surface/95"
      aria-label="Compass private coach"
    >
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-ui-border px-3">
        <div className="flex min-w-0 flex-col justify-center leading-tight">
          <div>
            <strong>Compass</strong>
            <span className="ml-2 text-xs text-ui-muted">Private side chat</span>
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
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={`text-xs text-ui-muted ${FOCUS}`}
            onClick={() => {
              changeDraft('');
              flush();
              onClear();
            }}
            disabled={!state.messages.length}
          >
            Clear
          </button>
          <button
            type="button"
            className={`rounded px-2 py-1 text-ui-muted hover:bg-ui-overlay-button ${FOCUS}`}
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
          setScrolledUp(element.scrollTop + element.clientHeight < element.scrollHeight - 12);
        }}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm [scrollbar-gutter:stable]"
      >
        {state.noTranscript && (
          <p className="rounded bg-ui-overlay-button p-2 text-ui-muted">
            No transcript yet. Ask Compass how to open the conversation.
          </p>
        )}
        {!state.messages.length && !state.noTranscript && (
          <p className="text-ui-muted">
            Ask what has been covered, what remains unclear, or what to ask next.
          </p>
        )}
        {state.messages.map((message, index) =>
          message.role === 'assistant' ? (
            <div key={`${index}-${message.role}`} className="text-ui-you">
              <span className="mr-2 text-xs font-semibold text-ui-muted">Compass</span>
              {message.text ? (
                <Reply message={message} onMore={() => send('Go into more detail on that.')} />
              ) : state.status === 'streaming' ? (
                'Thinking…'
              ) : null}
            </div>
          ) : (
            <p key={`${index}-${message.role}`} className="whitespace-pre-wrap text-ui-text">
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
      <div className="shrink-0 border-t border-ui-border p-2">
        <div className="mb-2 flex gap-1 overflow-x-auto">
          {CHIPS.map(([label, question]) => (
            <button
              key={label}
              type="button"
              className={`shrink-0 rounded-full border border-ui-border px-2 py-1 text-xs text-ui-muted ${FOCUS}`}
              onClick={() => send(question)}
              disabled={state.status === 'streaming'}
            >
              {label}
            </button>
          ))}
        </div>
        <form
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
            rows={2}
            // The overlay channel refuses a longer question or draft (liveChannel.ts isCommand).
            maxLength={COMPASS_LIMITS.chatQuestion}
            disabled={!state.enabled || state.status === 'streaming'}
            placeholder="Ask Compass privately…"
            className="h-14 w-full resize-none rounded border border-ui-border bg-ui-overlay-button p-2 text-sm outline-none focus-visible:[box-shadow:var(--k-focus)]"
          />
          <div className="mt-1 flex items-center gap-2">
            <button
              type="submit"
              disabled={!draft.trim() || !state.enabled || state.status === 'streaming'}
              className={`rounded bg-ui-you px-3 py-1 text-sm text-black disabled:opacity-40 ${FOCUS}`}
            >
              Ask
            </button>
            {onModel && (
              // ADR-0196: the side chat's Claude model, from the next question (a reply in progress keeps its own).
              <select
                aria-label="Compass model"
                data-compass-model=""
                value={shownModel}
                disabled={!state.enabled}
                onChange={(event) => {
                  const next = event.target.value;
                  if (!isCompassChatModel(next)) return;
                  setPicked(next);
                  onModel(next);
                }}
                className={`ml-auto rounded border border-ui-border bg-ui-overlay-button px-1.5 py-1 text-xs text-ui-muted disabled:opacity-40 ${FOCUS}`}
              >
                {COMPASS_CHAT_MODELS.map((model) => (
                  <option key={model} value={model}>
                    {COMPASS_CHAT_MODEL_LABELS[model]}
                  </option>
                ))}
              </select>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
