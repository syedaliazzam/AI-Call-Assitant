/**
 * File: apps/web/src/features/live/overlay/CompassChatPanel.tsx
 * Purpose: The manual Compass private side-chat panel (ADR-0180).
 * Used by: src/features/live/CompactView.tsx
 * Depends on: @kite/shared, React
 * Architecture: docs/decisions/ADR-0180-manual-compass-side-chat.md
 */
'use client';

import { useEffect, useRef, useState } from 'react';
import type { CompassChatState } from '@kite/shared';

/**
 * Renders the private Compass side-chat panel.
 * @param props Panel state and actions.
 * @returns The chat panel.
 * Rendered by: CompactView.tsx
 */
export function CompassChatPanel({
  state,
  onMessage,
  onClose,
}: {
  state: CompassChatState;
  onMessage: (question: string) => void;
  onClose: () => void;
}) {
  /**
   *
   */
  const [question, setQuestion] = useState('');
  /**
   *
   */
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  return (
    <section
      className="flex min-h-0 flex-1 flex-col bg-ui-surface/90"
      aria-label="Compass private coach"
    >
      <header className="flex shrink-0 items-center justify-between border-b border-ui-border px-3 py-2">
        <div>
          <strong>Compass</strong>
          <span className="ml-2 text-xs text-ui-muted">Private side chat</span>
        </div>
        <button
          type="button"
          className="rounded px-2 py-1 text-ui-muted hover:bg-ui-overlay-button"
          onClick={onClose}
          aria-label="Close Compass"
        >
          ×
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm">
        {state.messages.length === 0 && (
          <p className="text-ui-muted">
            Ask what has been covered, what remains unclear, or what to ask next.
          </p>
        )}
        {state.messages.map((message, index) => (
          <p
            key={`${index}-${message.role}`}
            className={message.role === 'user' ? 'text-ui-text' : 'text-ui-you'}
          >
            <span className="mr-2 text-xs font-semibold text-ui-muted">
              {message.role === 'user' ? 'You' : 'Compass'}
            </span>
            {message.text || (state.status === 'streaming' ? 'Thinking…' : '')}
          </p>
        ))}
        {state.status === 'error' && (
          <p className="text-ui-danger">Compass could not answer. Try again.</p>
        )}
      </div>
      <form
        className="shrink-0 border-t border-ui-border p-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (question.trim()) {
            onMessage(question);
            setQuestion('');
          }
        }}
      >
        <textarea
          ref={input}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onClose();
          }}
          rows={2}
          disabled={!state.enabled || state.status === 'streaming'}
          placeholder="Ask Compass privately…"
          className="w-full resize-none rounded border border-ui-border bg-ui-overlay-button p-2 text-sm outline-none"
        />
        <button
          type="submit"
          disabled={!question.trim() || !state.enabled || state.status === 'streaming'}
          className="mt-1 rounded bg-ui-you px-3 py-1 text-sm text-black disabled:opacity-40"
        >
          Ask
        </button>
      </form>
    </section>
  );
}
