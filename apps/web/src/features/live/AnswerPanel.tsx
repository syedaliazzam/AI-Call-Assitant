/**
 * File: apps/web/src/features/live/AnswerPanel.tsx
 * Purpose: The call's answers as a list of cards, NEWEST AT THE TOP (v1.0.2; ADR-0030 order), in the
 *          full call window and the browser split view. The selected answer (the newest unless
 *          another is chosen) is expanded: the question in bold (Claude's cleaned question once it
 *          arrives, the raw words on hover), the answer (AnswerBody: the answer line large and bold,
 *          then the bullets, then the Tip on its own line), and a quiet footer with the type and
 *          source tags, how it was asked, the time and the time to the first word, then 👍 / 👎,
 *          Copy and Report (Cancel while it streams). The others are collapsed to the question and
 *          the answer line; clicking one selects it (v1.0.4, ADR-0040). A screenshot answer shows a
 *          small thumbnail, from memory only (Day 5); Mac 1.8.1 / Windows 1.7.5: with its screen ("Screen 2") and
 *          "Wrong screen?" (ScreenshotSource.tsx).
 *          ADR-0178: every finished card has Edit (AnswerEditor: Save adds it to Saved answers; Restore original);
 *          an edited card shows its edited text with "Edited", and a saved one its name in Saved answers.
 *          ADR-0188: while the server checks the web before the first word, the status says "Checking the latest…".
 * Used by: src/features/live/LiveAnswers.tsx
 * Depends on: src/core/answer/format.ts, src/features/answers (AnswerBody, AnswerTags),
 *             src/features/live/useLiveAnswers.ts (AnswerEntry), src/ui (Button, icons)
 * Architecture: docs/architecture/kite-architecture-v3.1.md §5 (answer panel), §6.1 step 6;
 *               day-04-answers.md Stage 6; ADR-0037
 *
 * Question and answer text is only rendered (and copied when the user asks); never logged.
 */
'use client';

import { isQuestionMoment, questionLabel, type AnswerType } from '@kite/shared';
import { useEffect, useRef, useState } from 'react';
import type { AnswerRating } from '@/core/storage/types';
// ADR-0128: the Answer key in words, from the one source (the call window's top bar subscribes to it).
import { shownKeyLabel } from '@/ui/shownKeys';
import { answerText, cardQuestion, CHECKING_TEXT, splitAnswer } from '@/core/answer/format';
import { stoppedEmpty } from '@/core/answer/history';
import { sentenceCase, type DisplayTerm } from '@/core/transcript/display';
import { AnswerBody } from '@/features/answers/AnswerBody';
import { AnswerEditor } from '@/features/answers/AnswerEditor';
import { AnswerTags } from '@/features/answers/AnswerTags';
import { Button } from '@/ui/Button';
import { CopyIcon, FlagIcon, PenIcon, ThumbDownIcon, ThumbUpIcon } from '@/ui/icons';
import { ScreenshotSource } from './ScreenshotSource';
import type { AnswerEntry } from './useLiveAnswers';

/** Props for AnswerPanel. */
export interface AnswerPanelProps {
  /** The call's answers, oldest first (shown newest first). */
  entries: readonly AnswerEntry[];
  /** The answer selected (expanded and outlined; ←/→ and clicking a card move it), or null. */
  shownId: string | null;
  /**
   * Clear hides the answers asked up to this time (Unix ms; 0: none hidden). The selected answer
   * always shows.
   */
  hiddenBefore: number;
  /** Shows the answers Clear hid. */
  onShowHidden: () => void;
  /** The session's spellings for the question's sentence-case display (displayTerms()). */
  terms?: readonly DisplayTerm[];
  /** True on macOS (for the shortcut hint). */
  mac: boolean;
  /** A notice to show above the answers (for example "nothing to answer yet"), or null. */
  notice: string | null;
  /** Stops the answer streaming. */
  onCancel: () => void;
  /** Rates an answer. */
  onRate: (id: string, rating: AnswerRating) => void;
  /** Reports an answer, with what was wrong (stays on this device). */
  onReport: (id: string, note: string) => void;
  /** Opens the in-call sign-in (after a "Signed out" failure, Day 6 Stage 4e). */
  onSignInAgain?: () => void;
  /** Puts text on the clipboard (resolves when done). */
  copy?: (text: string) => Promise<void>;
  /** The session's type, for the source tag's words. */
  sessionType?: string;
  /** Answers again in another shape (the type menu in the footer). */
  onReanswer?: (id: string, answerType: AnswerType) => void;
  /** Mac 1.8.1 / Windows 1.7.5: "Wrong screen?" on a screenshot answer (the next screen, the same card). */
  onWrongScreen?: (id: string) => void;
  /** Mac 1.8.1 / Windows 1.7.5: true while a screenshot is being taken ("Wrong screen?" waits). */
  capturing?: boolean;
  /** Selects an answer (clicking a collapsed card). */
  onShow?: (id: string) => void;
  /**
   * ADR-0178: the editor's Save (text) and Restore original (null). Absent: no Edit button.
   *
   * @param id   The answer's id.
   * @param text The text to save, or null to restore the generated text.
   */
  onEdit?: (id: string, text: string | null) => void;
  /** ADR-0178: answer id → its name in Saved answers ("Slide 2"), for the cards' "Saved" mark. */
  savedNames?: ReadonlyMap<string, string>;
}

/** Status line under a failed, cancelled or streaming answer. */
const STATUS_TEXT: Record<Exclude<AnswerEntry['status'], 'done'>, string> = {
  streaming: 'Answering…',
  error: 'The answer failed.',
  cancelled: 'Stopped.',
};

/**
 * ADR-0188: the status text of an answer: CHECKING_TEXT while the server checks the web and no word has arrived,
 * otherwise STATUS_TEXT's (the error's own text for a failure that has one).
 *
 * @param entry The answer.
 * @returns The text.
 * Called from: the collapsed card and the card's footer below
 */
function statusText(entry: AnswerEntry): string {
  if (entry.status === 'done') return '';
  if (entry.status === 'error' && entry.error) return entry.error;
  if (entry.status === 'streaming' && entry.checking && entry.text.trim() === '') {
    return CHECKING_TEXT;
  }
  return STATUS_TEXT[entry.status];
}

/** A quiet icon button in a card's footer; the caller adds its colour. */
const FOOTER_BUTTON =
  'inline-flex h-7 w-7 items-center justify-center rounded-control hover:bg-ui-hover disabled:opacity-50 focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] pointer-coarse:min-h-11 pointer-coarse:min-w-11';

/**
 * How an answer was asked, for its footer.
 *
 * @param entry The answer.
 * @returns For example "Auto", "Answer", "Typed" or "Screenshot".
 * Called from: AnswerCard
 */
function askedHow(entry: AnswerEntry): string {
  if (entry.auto) return 'Auto';
  if (entry.mode === 'chat') return 'Typed';
  if (entry.mode === 'screenshot') return 'Screenshot';
  return 'Answer';
}

/** Props for AnswerCard. */
interface AnswerCardProps extends Omit<
  AnswerPanelProps,
  'entries' | 'shownId' | 'hiddenBefore' | 'onShowHidden' | 'notice' | 'mac'
> {
  /** The answer. */
  entry: AnswerEntry;
  /** True when it is the selected answer. */
  selected: boolean;
}

/**
 * One answer card.
 *
 * @param props See AnswerCardProps.
 * @returns The card.
 * Rendered by: AnswerPanel
 */
function AnswerCard(props: AnswerCardProps) {
  const { entry } = props;
  const [copied, setCopied] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reportNote, setReportNote] = useState('');
  // ADR-0178: the editor is open (only on a finished card; a re-answer starts streaming, which closes it).
  const [editing, setEditing] = useState(false);
  // A re-answer on this card closes the editor (set while rendering, as React advises for state from props).
  if (editing && entry.status === 'streaming') setEditing(false);
  const card = useRef<HTMLElement>(null);
  const copy = props.copy ?? ((text: string) => navigator.clipboard.writeText(text));
  // ADR-0178: the user's edited text, when there is one, is what the card shows and copies.
  const shown = entry.editedText ?? entry.text;
  const edited = entry.editedText !== undefined;
  const savedName = props.savedNames?.get(entry.id);
  const canEdit = Boolean(props.onEdit) && entry.status !== 'streaming' && shown.trim() !== '';

  // The selected answer comes into view (←/→, or chosen in the overlay); never steals focus.
  useEffect(() => {
    if (props.selected) card.current?.scrollIntoView?.({ block: 'nearest' });
  }, [props.selected]);

  // A private answer is read as written; for the call, Copy leaves out the private note.
  const copyText = entry.meta?.target === 'kite' ? shown : answerText(shown, entry.format);
  const fallback = entry.mode === 'screenshot' ? 'What is on screen' : 'The latest from Them';
  const rawQuestion = entry.question ? sentenceCase(entry.question, props.terms) : '';
  // Claude's cleaned question once it arrives; the raw words stay on hover (ADR-0037).
  const question = cardQuestion(
    entry.question,
    entry.cleanQuestion,
    props.terms,
    fallback,
    entry.meta?.moment,
  );
  // ADR-0193: a protocol v2 reply to a moment that is not a question says what it responds to.
  const responding = !isQuestionMoment(entry.meta?.moment);

  /** Sends the report, with what the user wrote. */
  const sendReport = () => {
    props.onReport(entry.id, reportNote);
    setReporting(false);
    setReportNote('');
  };

  if (!props.selected) {
    // Collapsed (v1.0.4): the question and the answer line; a click selects it, which expands it.
    const line = splitAnswer(shown).headline;
    return (
      <article ref={card} aria-label="Answer" className="shrink-0">
        <button
          type="button"
          aria-expanded="false"
          title={rawQuestion || undefined}
          onClick={() => props.onShow?.(entry.id)}
          className="block w-full rounded-card border border-ui-border bg-ui-surface px-4 py-2.5 text-left shadow-card hover:bg-ui-hover focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)]"
        >
          <span className="block truncate text-[15px] font-semibold leading-snug text-ui-text">
            {question}
          </span>
          <span className="mt-0.5 block truncate text-[14px] leading-5 text-ui-muted">
            {line || (entry.status === 'done' ? STATUS_TEXT.streaming : statusText(entry))}
          </span>
        </button>
      </article>
    );
  }

  return (
    <article
      ref={card}
      aria-label="Answer"
      aria-current="true"
      className="shrink-0 rounded-card border border-ui-accent bg-ui-surface p-4 shadow-card"
    >
      {/* ADR-0181: a long question wraps inside the card (a long word or link breaks), never scrolled sideways. */}
      <p
        aria-label="Question"
        title={rawQuestion || undefined}
        className="min-w-0 max-w-full whitespace-normal text-[15px] font-semibold leading-snug text-ui-text [overflow-wrap:anywhere]"
      >
        {responding && (
          <span
            aria-hidden="true"
            className="mr-1.5 select-none text-[13px] font-medium text-ui-muted"
          >
            {questionLabel(entry.meta?.moment)}
          </span>
        )}
        {question}
      </p>
      {/* ADR-0076 (E3 rule 2): the press gave up waiting for their last words. */}
      {entry.incomplete && (
        <p className="mt-0.5 text-[13px] text-ui-muted">
          The question may be incomplete: their last words were still coming in.
        </p>
      )}
      {/* Batch D (P1-G): their audio was lost around this question; the answer still came. */}
      {entry.audioLost && (
        <p className="mt-0.5 text-[13px] text-ui-muted">Part of their audio was lost.</p>
      )}

      <div className="mt-2">
        {entry.mode === 'screenshot' && (
          // The screenshot, from memory (a data URL; never saved). Small, for context only. Mac 1.8.1 / Windows
          // 1.7.5: its screen and "Wrong screen?", once it has finished (a retake would stop it otherwise).
          <ScreenshotSource
            image={entry.preview ?? entry.thumbnail}
            screen={entry.screen}
            busy={props.capturing}
            {...(props.onWrongScreen
              ? { onWrongScreen: () => props.onWrongScreen?.(entry.id) }
              : {})}
          />
        )}
        {/* No placeholder answer line when Claude was unavailable, the answer has a problem box,
            or it was stopped before any words arrived: the message says it all. ADR-0178: the editor
            takes the answer's place while it is open. */}
        {editing && canEdit && props.onEdit ? (
          <AnswerEditor
            text={shown}
            edited={edited}
            areaClass="w-full resize-y rounded-control border border-ui-border bg-ui-input px-3 py-2 text-[15px] leading-relaxed text-ui-text focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)]"
            primaryClass="inline-flex h-8 items-center rounded-control bg-ui-primary px-3 text-[13px] font-medium text-ui-on-primary hover:bg-ui-primary-hover disabled:opacity-50 focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] pointer-coarse:min-h-11"
            buttonClass="inline-flex h-8 items-center rounded-control bg-ui-subtle px-3 text-[13px] font-medium text-ui-text hover:bg-ui-control-strong focus-visible:outline-none focus-visible:[box-shadow:var(--k-focus)] pointer-coarse:min-h-11"
            onSave={(text) => {
              props.onEdit?.(entry.id, text);
              setEditing(false);
            }}
            onRestore={() => {
              props.onEdit?.(entry.id, null);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <AnswerBody
            text={shown}
            finished={entry.status !== 'streaming'}
            size="panel"
            answerLabel
            headlineLabel="Answer line"
            claims={entry.claims ?? []}
            cutOff={entry.cutOff === true}
            {...(entry.format ? { format: entry.format } : {})}
            hideEmptyHeadline={Boolean(entry.unavailable || entry.problem || stoppedEmpty(entry))}
            {...(entry.meta?.target ? { target: entry.meta.target } : {})}
            {...(props.copy ? { copy: props.copy } : {})}
          />
        )}
        {stoppedEmpty(entry) && (
          // Fail safe (v1.0.0): a stopped answer must never look like one still on its way.
          <p className="text-[15px] text-ui-muted">
            Stopped before any words arrived. Press Answer to ask again.
          </p>
        )}
        {(entry.unavailable || entry.problem) && (
          // Claude down for everyone, the daily limit, signed out, or no connection: one box that
          // says so plainly (core/answer/unavailable.ts); the transcript keeps recording.
          <div
            role="alert"
            className="mt-2 rounded-control border border-ui-warning bg-ui-warning-bg px-3 py-2"
          >
            <p className="text-[13px] font-medium text-ui-warning">
              {entry.problem === 'signed-out'
                ? 'Signed out'
                : entry.problem === 'offline'
                  ? 'No connection'
                  : 'Claude unavailable'}
            </p>
            <p className="mt-1 text-[15px] text-ui-text">{entry.error}</p>
            {entry.problem === 'signed-out' && props.onSignInAgain && (
              <Button className="mt-2" variant="secondary" onClick={props.onSignInAgain}>
                Sign in again
              </Button>
            )}
          </div>
        )}
      </div>

      {/* The quiet footer: tags, how and when, then the actions (v1.0.2, reference layout). */}
      <div className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-ui-muted">
        <AnswerTags
          compact
          meta={entry.meta}
          {...(props.sessionType ? { sessionType: props.sessionType } : {})}
          {...(props.onReanswer && entry.status !== 'streaming'
            ? { onChangeType: (type: AnswerType) => props.onReanswer?.(entry.id, type) }
            : {})}
        />
        {entry.meta && <span aria-hidden="true">·</span>}
        <span>{askedHow(entry)}</span>
        <span aria-hidden="true">·</span>
        <span>
          {new Date(entry.askedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
        {entry.timeline && entry.text && (
          <span aria-label="Time to first word">
            · {(entry.timeline.toFirstWord / 1000).toFixed(1)} s
          </span>
        )}
        {/* ADR-0178: the card shows the user's edited text; and its name once it is in Saved answers. */}
        {edited && (
          <span>
            <span aria-hidden="true">· </span>Edited
          </span>
        )}
        {savedName && (
          <span>
            <span aria-hidden="true">· </span>Saved as {savedName}
          </span>
        )}
        {entry.status !== 'done' && !entry.unavailable && !entry.problem && (
          <span role={entry.status === 'error' ? 'alert' : 'status'}>· {statusText(entry)}</span>
        )}
        {entry.status === 'streaming' ? (
          <span className="ml-auto">
            <Button size="sm" variant="secondary" onClick={props.onCancel}>
              Cancel
            </Button>
          </span>
        ) : (
          // Together at the end, so a narrow card wraps them as one group.
          <span className="ml-auto flex items-center gap-x-1.5">
            <button
              type="button"
              className={`${FOOTER_BUTTON} ${entry.rating === 'up' ? 'text-ui-success' : ''}`}
              aria-label="Good answer"
              aria-pressed={entry.rating === 'up'}
              onClick={(event) => {
                event.stopPropagation();
                props.onRate(entry.id, entry.rating === 'up' ? null : 'up');
              }}
            >
              <ThumbUpIcon />
            </button>
            <button
              type="button"
              className={`${FOOTER_BUTTON} ${entry.rating === 'down' ? 'text-ui-danger' : ''}`}
              aria-label="Bad answer"
              aria-pressed={entry.rating === 'down'}
              onClick={(event) => {
                event.stopPropagation();
                props.onRate(entry.id, entry.rating === 'down' ? null : 'down');
              }}
            >
              <ThumbDownIcon />
            </button>
            {canEdit && (
              <button
                type="button"
                className={`${FOOTER_BUTTON} ${editing ? 'text-ui-link' : ''}`}
                aria-label="Edit the answer"
                aria-pressed={editing}
                onClick={(event) => {
                  event.stopPropagation();
                  setEditing((open) => !open);
                }}
              >
                <PenIcon />
              </button>
            )}
            {shown && (
              <button
                type="button"
                className={FOOTER_BUTTON}
                aria-label={copied ? 'Copied' : 'Copy the answer'}
                title={copied ? 'Copied' : 'Copy'}
                onClick={(event) => {
                  event.stopPropagation();
                  copy(copyText)
                    .then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1_500);
                    })
                    .catch(() => undefined);
                }}
              >
                <CopyIcon />
              </button>
            )}
            <button
              type="button"
              className={`${FOOTER_BUTTON} ${entry.reported ? 'text-ui-warning' : ''}`}
              aria-label={entry.reported ? 'Reported' : 'Report this answer'}
              aria-pressed={reporting}
              disabled={entry.reported}
              onClick={(event) => {
                event.stopPropagation();
                setReporting((open) => !open);
              }}
            >
              <FlagIcon />
            </button>
          </span>
        )}
      </div>
      {entry.note && (
        <p aria-label="Your note" className="mt-1 text-[12px] text-ui-muted">
          “{entry.note}”
        </p>
      )}
      {reporting && !entry.reported && (
        <form
          className="mt-2 flex gap-2"
          onClick={(event) => event.stopPropagation()}
          onSubmit={(event) => {
            event.preventDefault();
            sendReport();
          }}
        >
          <input
            autoFocus
            aria-label="What was wrong?"
            className="min-w-0 flex-1 border border-ui-border bg-ui-input px-3 py-1.5 text-base text-ui-text placeholder:text-ui-muted focus:border-ui-link focus:outline-none focus:[box-shadow:var(--k-focus)] pointer-coarse:min-h-11 md:text-[13px]"
            placeholder="What was wrong, or what would a better answer say? (optional)"
            value={reportNote}
            maxLength={2_000}
            onChange={(event) => setReportNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                // Closes only this box: the window's Escape goes back to the overlay.
                event.preventDefault();
                setReporting(false);
              }
            }}
          />
          <Button size="sm" type="submit">
            Report
          </Button>
        </form>
      )}
    </article>
  );
}

/**
 * The answer list.
 *
 * @param props See AnswerPanelProps.
 * @returns The list, newest first.
 * Rendered by: LiveAnswers.tsx
 */
export function AnswerPanel(props: AnswerPanelProps) {
  const visible = props.entries.filter(
    (entry) => entry.askedAt > props.hiddenBefore || entry.id === props.shownId,
  );
  const hidden = props.entries.length - visible.length;
  const newestId = props.entries.at(-1)?.id;
  const list = useRef<HTMLDivElement>(null);
  // A new answer starts at the top, wherever the list was scrolled to.
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [newestId]);

  return (
    <section aria-label="Answers" className="flex min-h-0 flex-1 flex-col">
      <div
        ref={list}
        aria-live="polite"
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-0.5"
      >
        {props.notice && (
          <p
            role="status"
            className="rounded-control bg-ui-subtle px-3 py-2 text-[13px] text-ui-text"
          >
            {props.notice}
          </p>
        )}
        {visible.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-[15px] text-ui-muted">
            <p>No answers yet.</p>
            <p>
              Press Answer ({shownKeyLabel('answer', props.mac)}) when they ask something, or type a
              message below.
            </p>
          </div>
        ) : (
          [...visible]
            .reverse()
            .map((entry) => (
              <AnswerCard
                key={entry.id}
                entry={entry}
                selected={entry.id === props.shownId}
                onCancel={props.onCancel}
                onRate={props.onRate}
                onReport={props.onReport}
                {...(props.terms ? { terms: props.terms } : {})}
                {...(props.onSignInAgain ? { onSignInAgain: props.onSignInAgain } : {})}
                {...(props.copy ? { copy: props.copy } : {})}
                {...(props.sessionType ? { sessionType: props.sessionType } : {})}
                {...(props.onReanswer ? { onReanswer: props.onReanswer } : {})}
                {...(props.onWrongScreen ? { onWrongScreen: props.onWrongScreen } : {})}
                {...(props.capturing ? { capturing: props.capturing } : {})}
                {...(props.onShow ? { onShow: props.onShow } : {})}
                {...(props.onEdit ? { onEdit: props.onEdit } : {})}
                {...(props.savedNames ? { savedNames: props.savedNames } : {})}
              />
            ))
        )}
        {hidden > 0 && (
          <Button size="sm" variant="ghost" className="self-center" onClick={props.onShowHidden}>
            Show {hidden} cleared {hidden === 1 ? 'answer' : 'answers'}
          </Button>
        )}
      </div>
    </section>
  );
}
