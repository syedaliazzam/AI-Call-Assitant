/**
 * File: apps/web/src/features/live/overlay/CompassChatPanel.tsx
 * Purpose: The polished manual Compass private side-chat panel (ADR-0180).
 * Used by: src/features/live/CompactView.tsx
 * Depends on: @kite/shared, React
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md
 */
'use client';

import { useEffect, useRef, useState } from 'react';
import type { CompassChatMessage, CompassChatState } from '@kite/shared';

const CHIPS = [
  ['Goals', 'What are the goals of this call?'],
  ['Progress', 'How is the call progressing?'],
  ["What's left", 'What is still missing or unclear?'],
  ['Next question', 'What should I ask next?'],
] as const;

function Reply({ message, onMore }: { message: CompassChatMessage; onMore: () => void }) {
  const numbered = message.text.split('\n').filter((line) => /^\s*\d+[.)]\s+/.test(line));
  return numbered.length > 1 ? (
    <div className="space-y-1">
      <ol className="list-decimal space-y-1 pl-5">
        {numbered.map((line) => (
          <li key={line}>{line.replace(/^\s*\d+[.)]\s+/, '')}</li>
        ))}
      </ol>
      <button type="button" className="text-xs text-ui-muted underline" onClick={onMore}>
        More detail
      </button>
    </div>
  ) : (
    <div className="space-y-1">
      <p className="whitespace-pre-wrap">{message.text}</p>
      <button type="button" className="text-xs text-ui-muted underline" onClick={onMore}>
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
}: {
  state: CompassChatState;
  onMessage: (question: string) => void;
  onDraft: (draft: string) => void;
  onClear: () => void;
  onClose: () => void;
  onRetry: () => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const previousCount = useRef(state.messages.length);
  const [scrolledUp, setScrolledUp] = useState(false);
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    if (state.messages.length > previousCount.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
    previousCount.current = state.messages.length;
  }, [state.messages.length]);
  const send = (text: string) => {
    if (text.trim() && state.status !== 'streaming') onMessage(text);
  };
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
        <div>
          <strong>Compass</strong>
          <span className="ml-2 text-xs text-ui-muted">Private side chat</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="text-xs text-ui-muted"
            onClick={onClear}
            disabled={!state.messages.length}
          >
            Clear
          </button>
          <button
            type="button"
            className="rounded px-2 py-1 text-ui-muted hover:bg-ui-overlay-button"
            onClick={onClose}
            aria-label="Close Compass"
          >
            ×
          </button>
        </div>
      </header>
      <div
        ref={scroll}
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
        {state.status === 'error' && (
          <div className="flex items-center gap-2 text-ui-danger">
            <span>Compass could not answer.</span>
            <button type="button" className="underline" onClick={onRetry}>
              Retry
            </button>
          </div>
        )}
        {scrolledUp && (
          <button
            type="button"
            className="sticky bottom-1 left-1/2 rounded-full bg-ui-overlay-button px-2 py-1 text-xs text-ui-text shadow"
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
              className="shrink-0 rounded-full border border-ui-border px-2 py-1 text-xs text-ui-muted"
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
            send(state.draft);
          }}
        >
          <textarea
            ref={input}
            value={state.draft}
            onChange={(event) => onDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onClose();
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                send(state.draft);
              }
            }}
            rows={2}
            disabled={!state.enabled || state.status === 'streaming'}
            placeholder="Ask Compass privately…"
            className="h-14 w-full resize-none rounded border border-ui-border bg-ui-overlay-button p-2 text-sm outline-none"
          />
          <button
            type="submit"
            disabled={!state.draft.trim() || !state.enabled || state.status === 'streaming'}
            className="mt-1 rounded bg-ui-you px-3 py-1 text-sm text-black disabled:opacity-40"
          >
            Ask
          </button>
        </form>
      </div>
    </section>
  );
}
